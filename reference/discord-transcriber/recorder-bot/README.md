# Recorder Bot (self-hosted, minimal)

A tiny self-hosted Discord bot that records a voice channel as **one continuous
track per player**, silence-padded so every track shares a common `t=0`. That
alignment is the whole point: it lets the WhisperX step transcribe each track
independently and then merge by timestamp into a single speaker-attributed
master transcript.

This replaces Craig with ~200 lines you control. It does **not** have Craig's web
dashboard, OAuth, or hosted downloads — by design. Tracks just land in a folder.

```
Discord voice  ──(this bot, same Windows PC)──>  per-player FLAC tracks
                                                          │
                                                          ▼
                                  WhisperX per track ──> merge ──> master transcript
```

## What it produces

Per session, a folder `OUTPUT_DIR/<timestamp>/` containing:

```
01-sean-123456789012345678.flac      # full session length, silence where they weren't talking
02-tom-234567890123456789.flac
03-dm_you-345678901234567890.flac    # your track: narration + all NPC voices (resolved later)
```

All tracks are the same length and aligned, so WhisperX timestamps are directly
comparable across players.

## Prerequisites

- **Node 20+** (uses modern ES syntax and built-in fetch).
- **ffmpeg on PATH.** Used at `/stop` to transcode raw PCM to FLAC. On Windows:
  `winget install Gyan.FFmpeg`.
- A Discord bot (one-time setup, below).

## One-time setup

### 1. Create the Discord application + bot
1. https://discord.com/developers/applications → **New Application**.
2. **Bot** tab → **Add Bot** → **Reset Token** → copy it → this is `DISCORD_TOKEN`.
3. **General Information** tab → copy **Application ID** → this is `DISCORD_CLIENT_ID`.
4. No privileged gateway intents are required (we use Guilds + GuildVoiceStates only).
5. **OAuth2 → URL Generator**: scopes `bot` + `applications.commands`; bot
   permissions **View Channel**, **Connect**, **Speak**. Open the generated URL
   and invite the bot to your server. (That's all it needs — no admin.)

### 2. Configure
```bash
cp .env.example .env
# edit .env: paste DISCORD_TOKEN, DISCORD_CLIENT_ID, and your DISCORD_GUILD_ID
# (right-click the server icon in Discord → Copy Server ID; Developer Mode on)
```
`OUTPUT_DIR` (default `./recordings`) and `END_SILENCE_MS` (default 1000) are
optional.

### 3. Install
```bash
cd recorder-bot
npm install
```
This pulls `@discordjs/voice` 0.19.2 (which transitively brings in
`@snazzah/davey` 0.1.12 — the DAVE E2E encryption binding that Discord now
mandates on every voice channel since 2026-03-02). Earlier 0.18.x was broken on
DAVE channels; the 0.19.2 padding-strip fix (PR #11449) is what made this work.

### 4. Run
```bash
node index.js
```
First run also registers the `/join`, `/ask`, `/stop`, `/status` and `/consent` slash
commands. With `DISCORD_GUILD_ID` set they appear instantly; without it,
global registration takes up to ~1h.

## Per-session use

1. Join your session voice channel in Discord.
2. `/join` — the bot joins and starts recording **only you** by default. Nobody
   else in the channel is subscribed until you bring them in.
3. (Optional) `/ask user:@someone` to DM one person a ✅/❌ consent prompt,
   or `/ask` (no argument) to ask everyone in the channel. Reacts are
   60-second timeouts = decline; cross-session decisions are remembered so a
   return visit doesn't re-prompt. Use `/consent status` (anywhere) to see
   your saved decision; `/consent accept` or `/consent deny` as a slash
   fallback when DMs are off.
4. Play the session.
5. `/stop` — the bot finalizes the tracks and tells you the folder name.
   The FLAC tracks are in `OUTPUT_DIR/<timestamp>/`. Hand that folder to the
   WhisperX step (same PC — see the top-level `transcribe/` folder).

## Limitations (honest)

- **Single session per server at a time.** Fine for one table.
- **Reconnect resilience is basic** — it relies on `@discordjs/voice`'s own
  handling. A long, flaky voice connection is exactly what the full Craig spent
  years hardening; if you hit dropouts on 4-hour sessions, that's the signal to
  reconsider full Craig. A `SIGTERM`/`SIGINT` (Ctrl-C) does a best-effort
  finalize so a clean stop mid-session won't lose captured audio.
- **Two known DAVE-related upstream issues are "not planned":** 34% silent packet
  loss during DAVE MLS key transitions (#11441), DecryptionFailed
  UnencryptedWhenPassthroughDisabled (#11445). May bite long sessions.
- **Your DM track carries narration + every NPC voice + OOC.** That's expected;
  the in-character/NPC attribution happens later in analysis against the
  workbook's entity registry, not here.
- Bots in the channel are ignored (no bot tracks).

## Why these formats / numbers

- 48 kHz / stereo / 16-bit PCM is what Discord delivers after Opus decode.
- We write raw `.pcm` during the session (cheap appends) then convert to FLAC
  (lossless, WhisperX-friendly) once on `/stop`.
- `END_SILENCE_MS=1000` ends a speech burst after 1s of quiet; alignment is
  preserved across bursts by silence-padding to each burst's absolute offset.
