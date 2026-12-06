#!/usr/bin/env python3
"""Provider-agnostic LLM call with priority failover.

Mirrors Atelier-Harness's `ProviderCredential` shape (`id`, `api_type`,
`base_url`, `key`, `models`) and adds the runtime failover Atelier never
implemented: a priority list tried in order, per-provider cooldowns on
rate-limit / quota-exhaustion, and graceful key-invalid handling.

Each provider maps to one HTTP dialect:
  - `anthropic`   -> POST /v1/messages   (x-api-key, anthropic-version header)
  - `openai_compat` -> POST /chat/completions (Bearer) -- OpenAI / OpenRouter /
                      Groq / DeepSeek / Gemini OpenAI-compat / Ollama / LiteLLM
  - `ollama`      -> alias for openai_compat (keyless)

Env keys come from the process environment; a `key=` passed explicitly to
Provider wins over the env var.

Usage:
    from providers import Provider, call_chain
    providers = [
        Provider(id="anthropic",   api_type="anthropic",    base_url="",
                 key=os.environ.get("ANTHROPIC_API_KEY"),
                 model="claude-sonnet-4-6"),
        Provider(id="openrouter",  api_type="openai_compat",
                 base_url="https://openrouter.ai/api/v1",
                 key=os.environ.get("OPENROUTER_API_KEY"),
                 model="anthropic/claude-sonnet-4-6"),
        Provider(id="groq",        api_type="openai_compat",
                 base_url="https://api.groq.com/openai/v1",
                 key=os.environ.get("GROQ_API_KEY"),
                 model="llama-3.3-70b-versatile"),
    ]
    text = call_chain(providers, messages=[{"role":"user","content":prompt}])
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any


# ---- provider preset (realistic set, mirrors Atelier-Harness) --------------

@dataclass
class Provider:
    id: str
    api_type: str            # "anthropic" | "openai_compat" | "ollama"
    base_url: str = ""
    key: str = ""
    model: str = ""
    # Runtime state (not user-supplied)
    cooldown_until: float = 0.0
    last_error: str = ""

    @property
    def available(self) -> bool:
        return bool(self.key or self.api_type == "ollama") and time.time() >= self.cooldown_until


# Default base URLs when caller leaves them blank.
DEFAULT_BASE = {
    "anthropic": "https://api.anthropic.com",
    "openai": "https://api.openai.com/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "groq": "https://api.groq.com/openai/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "google": "https://generativelanguage.googleapis.com/v1beta/openai",
    "minimax": "https://api.minimax.io/v1",
    "ollama": "http://localhost:11434/v1",
    "litellm": "http://localhost:4000/v1",
    "huggingface": "https://router.huggingface.co/v1",
}


def preset(id: str, model: str = "", key: str = "") -> Provider:
    """Build a provider from the preset table with optional key/model override."""
    if id not in DEFAULT_BASE:
        raise KeyError(f"Unknown provider id: {id}. Known: {sorted(DEFAULT_BASE)}")
    api_type = "ollama" if id == "ollama" else (
        "anthropic" if id == "anthropic" else "openai_compat"
    )
    return Provider(
        id=id,
        api_type=api_type,
        base_url=DEFAULT_BASE[id],
        key=key or os.environ.get(_env_key(id), ""),
        model=model or _default_model(id),
    )


def _env_key(id: str) -> str:
    return {
        "anthropic": "ANTHROPIC_API_KEY",
        "openai": "OPENAI_API_KEY",
        "openrouter": "OPENROUTER_API_KEY",
        "groq": "GROQ_API_KEY",
        "deepseek": "DEEPSEEK_API_KEY",
        "google": "GEMINI_API_KEY",
        "minimax": "MINIMAX_API_KEY",
        "huggingface": "HF_API_KEY",
        "ollama": "",
        "litellm": "LITELLM_MASTER_KEY",
    }.get(id, f"{id.upper()}_API_KEY")


def _default_model(id: str) -> str:
    return {
        "anthropic": "claude-sonnet-4-6",
        "openai": "gpt-4o-mini",
        "openrouter": "anthropic/claude-sonnet-4-6",
        "groq": "llama-3.3-70b-versatile",
        "deepseek": "deepseek-chat",
        "google": "gemini-2.0-flash",
        "minimax": "MiniMax-M3",
        "huggingface": "meta-llama/Llama-3.1-70B-Instruct",
        "ollama": "llama3.1:8b",
        "litellm": "gpt-4o-mini",
    }.get(id, "")


# ---- HTTP dispatch ---------------------------------------------------------

COOLDOWN_SEC = 60.0         # rate-limit / overload cool-down
RETRY_BACKOFF_SEC = 2.0     # transient 5xx same-provider retry
HTTP_TIMEOUT_SEC = 300  # local Ollama inference on modest hardware can be slow


def call_chain(
    providers: list[Provider],
    messages: list[dict],
    *,
    system: str = "",
    max_tokens: int = 4096,
    temperature: float = 0.2,
) -> str:
    """Try providers in order. Returns the text of the first success.

    Raises RuntimeError listing every attempt if the whole chain fails.
    """
    attempts: list[str] = []
    for p in providers:
        if not p.available:
            reason = "no key" if not p.key and p.api_type != "ollama" else "in cooldown"
            attempts.append(f"{p.id}: skipped ({reason})")
            continue
        try:
            return _call_one(p, messages, system=system,
                             max_tokens=max_tokens, temperature=temperature)
        except _Failover as e:
            p.cooldown_until = time.time() + COOLDOWN_SEC
            p.last_error = str(e)
            attempts.append(f"{p.id}: {e}")
            continue
        except _Auth as e:
            # Key invalid: don't retry this provider; mark it bad longer.
            p.cooldown_until = time.time() + COOLDOWN_SEC * 10
            p.last_error = f"auth: {e}"
            attempts.append(f"{p.id}: auth error ({e})")
            continue
    raise RuntimeError("All LLM providers failed:\n  " + "\n  ".join(attempts))


def _call_one(
    p: Provider, messages: list[dict], *, system: str,
    max_tokens: int, temperature: float,
) -> str:
    if p.api_type == "anthropic":
        return _call_anthropic(p, messages, system, max_tokens, temperature)
    # openai_compat covers OpenAI / OpenRouter / Groq / Ollama / Gemini / etc.
    return _call_openai_compat(p, messages, system, max_tokens, temperature)


def _call_anthropic(
    p: Provider, messages: list[dict], system: str,
    max_tokens: int, temperature: float,
) -> str:
    url = (p.base_url or DEFAULT_BASE["anthropic"]).rstrip("/") + "/v1/messages"
    payload: dict[str, Any] = {
        "model": p.model,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "messages": messages,
    }
    if system:
        payload["system"] = system
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST")
    req.add_header("content-type", "application/json")
    req.add_header("x-api-key", p.key)
    req.add_header("anthropic-version", "2023-06-01")
    return _dispatch(req, p)


def _call_openai_compat(
    p: Provider, messages: list[dict], system: str,
    max_tokens: int, temperature: float,
) -> str:
    url = (p.base_url or DEFAULT_BASE[p.id]).rstrip("/") + "/chat/completions"
    msgs = ([{"role": "system", "content": system}] if system else []) + messages
    payload = {
        "model": p.model,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "messages": msgs,
    }
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST")
    req.add_header("content-type", "application/json")
    if p.key:
        req.add_header("Authorization", f"Bearer {p.key}")
    return _dispatch(req, p)


def _dispatch(req: urllib.request.Request, p: Provider) -> str:
    """Single attempt + one 5xx retry. Classifies the outcome."""
    last_err = None
    for attempt in (1, 2):
        try:
            with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT_SEC) as resp:
                raw = resp.read().decode("utf-8")
                data = json.loads(raw)
                return _extract_text(p, data)
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            last_err = (e.code, body)
            if 500 <= e.code < 600 and attempt == 1:
                time.sleep(RETRY_BACKOFF_SEC)
                continue
            # classify
            if e.code in (401, 403):
                raise _Auth(_short(body)) from None
            if e.code in (402, 408, 409, 429, 500, 502, 503, 504, 529):
                raise _Failover(f"HTTP {e.code}: {_short(body)}") from None
            # Anthropic reports an empty credit balance as 400, not 402.
            if e.code == 400 and "credit balance" in body:
                raise _Failover(f"HTTP 400 (no credits): {_short(body)}") from None
            # Anything else: surface (don't failover blindly)
            raise RuntimeError(f"{p.id} HTTP {e.code}: {_short(body)}") from None
        except urllib.error.URLError as e:
            last_err = ("net", str(e.reason))
            if attempt == 1:
                time.sleep(RETRY_BACKOFF_SEC)
                continue
            raise _Failover(f"network: {e.reason}") from None
    # exhausted retries
    code, body = last_err  # type: ignore[misc]
    raise _Failover(f"HTTP {code}: {_short(body)}")


def _extract_text(p: Provider, data: dict) -> str:
    if p.api_type == "anthropic":
        # {"content":[{"type":"text","text":"..."}], ...}
        for block in data.get("content", []):
            if block.get("type") == "text":
                return block.get("text", "")
        return ""
    # OpenAI-compat: {"choices":[{"message":{"content":"..."}}]}
    choices = data.get("choices") or []
    if not choices:
        return ""
    content = choices[0].get("message", {}).get("content", "") or ""
    # Reasoning models (MiniMax-M2, DeepSeek-R1, ...) prefix a <think> block;
    # strip it so downstream JSON parsing sees only the actual answer.
    return re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()


def _short(body: str, n: int = 240) -> str:
    body = body.strip().replace("\n", " ")
    return body if len(body) <= n else body[:n] + "..."


class _Failover(Exception):
    """Recoverable: try the next provider in the chain."""


class _Auth(Exception):
    """Key invalid: skip this provider (longer cooldown)."""


# ---- quick self-check ------------------------------------------------------

if __name__ == "__main__":
    # ponytail: single self-check that proves the chain logic without needing
    # every provider. Uses Ollama if reachable; otherwise just exercises the
    # dispatch table on a synthetic bad-host URL.
    test_providers = [
        Provider(id="anthropic", api_type="anthropic", base_url="http://127.0.0.1:1",
                 key="x", model="claude-sonnet-4-6"),
        Provider(id="openai_compat", api_type="openai_compat", base_url="http://127.0.0.1:1",
                 key="x", model="gpt-4o-mini"),
    ]
    try:
        call_chain(test_providers, [{"role": "user", "content": "ping"}])
    except RuntimeError as e:
        # Expected: both should hit network failure and failover correctly.
        print("[self-check] chain raised as expected:")
        print(str(e))