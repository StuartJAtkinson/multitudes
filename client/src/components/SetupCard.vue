<script setup lang="ts">
import { ref, computed } from 'vue';
import { useSetup, iconForSource } from '../composables/useSetup';
import { useToast } from '../composables/useToast';
import { importPocketWallabagOpml, importBinaryUpload, type SetupSource } from '../api';

const props = defineProps<{ source: SetupSource }>();
const emit = defineEmits<{ (e: 'changed'): void }>();

const setup = useSetup();
const toast = useToast();

// Token sources: what input to render. Bluesky needs 2 fields (handle +
// password), Mastodon needs 2 (instance + token), others need 1 (token / file).
type Field = { key: string; label: string; type: 'text' | 'password' | 'file'; placeholder?: string };

const tokenFields = computed<Field[]>(() => {
  switch (props.source.id) {
    case 'github':
      return [{ key: 'token', label: 'Personal access token', type: 'password', placeholder: 'ghp_…' }];
    case 'bluesky':
      return [
        { key: 'handle', label: 'Handle', type: 'text', placeholder: 'you.bsky.social' },
        { key: 'appPassword', label: 'App password', type: 'password' },
      ];
    case 'mastodon':
      return [
        { key: 'instance', label: 'Instance URL', type: 'text', placeholder: 'https://mastodon.social' },
        { key: 'accessToken', label: 'Access token', type: 'password' },
      ];
    default:
      return [{ key: 'token', label: 'Token', type: 'password' }];
  }
});

const fieldValues = ref<Record<string, string>>({});
const testing = ref(false);
const lastTestResult = ref<string | null>(null);

// OAuth cards: show the fallback token input under a toggle, and surface
// diagnosis when Connect fails.
const showTokenFallback = ref(false);
const fallbackTokenValue = ref('');
const diagnoseHint = ref<string | null>(null);
const configuredRedirectUri = ref<string | null>(null);

const configured = computed(() => setup.isConfigured(props.source.id));
const hasTokenFallback = computed(() => !!props.source.tokenFallback);
// 'upload' kind sources (Chrome, Pocket, Wallabag, OPML) don't have a
// credential to save — the card reads the file as text and POSTs straight to
// /api/import/:source. No token-fields, no OAuth dance.
const isUpload = computed(() => props.source.kind === 'upload');
const uploadInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);

async function pickUpload() { uploadInput.value?.click(); }

async function onUploadChosen(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  uploading.value = true;
  try {
    // Binary sources (a ZIP export) are POSTed as raw bytes — base64 in a
    // JSON body would inflate a possibly huge file by a third.
    if (props.source.upload?.binary) {
      const res = await importBinaryUpload(props.source.id, file);
      if (res.error) {
        toast.showToast(`${props.source.label}: ${res.error}`, 'error');
      } else if (res.data) {
        const r = res.data as { imported: number; message?: string };
        toast.showToast(r.message ?? `Imported ${r.imported} ${props.source.label} items`, 'success');
        window.dispatchEvent(new Event('multitudes:data-changed'));
      }
      return;
    }
    const content = await file.text();
    // Upload-kind source ids are exactly 'pocket' | 'wallabag' | 'opml'.
    const sid = props.source.id as 'pocket' | 'wallabag' | 'opml';
    const res = await importPocketWallabagOpml(sid, content);
    if (res.error) {
      toast.showToast(`${props.source.label}: ${res.error}`, 'error');
    } else if (res.data) {
      const r = res.data as { imported: number; message?: string };
      toast.showToast(r.message ?? `Imported ${r.imported} ${props.source.label} items`, 'success');
      window.dispatchEvent(new Event('multitudes:data-changed'));
    }
  } finally {
    uploading.value = false;
    if (uploadInput.value) uploadInput.value.value = '';
  }
}

const tokenFieldKey = computed(() => props.source.tokenFallback?.bodyKey ?? 'token');
const tokenFieldLabel = computed(() => {
  if (!props.source.tokenFallback) return 'Token';
  // Reflect the body's actual key when the source expects a specific field.
  return tokenFieldKey.value === 'accessToken' ? 'Access token' : 'Token';
});

async function save() {
  // Upload-kind sources (Chrome, Pocket, Wallabag, OPML): the "Save" button
  // becomes "Upload & import" — it opens the file picker, the file is read
  // inline and POSTed to the import route. No credential store is touched.
  if (isUpload.value) { pickUpload(); return; }
  // OAuth-source token-fallback path: a single field that's either `token`
  // or `accessToken` depending on the source. Stores it under the same
  // key the POST route will pickle into oauth_tokens.
  if (props.source.kind === 'oauth' && hasTokenFallback.value && showTokenFallback.value) {
    if (!fallbackTokenValue.value) {
      toast.showToast('Paste a token first', 'error');
      return;
    }
    const ok = await setup.save(props.source.id, { [tokenFieldKey.value]: fallbackTokenValue.value });
    if (ok) {
      fallbackTokenValue.value = '';
      showTokenFallback.value = false;
      toast.showToast(`${props.source.label} token saved`, 'success');
      emit('changed');
    } else {
      toast.showToast(`Save failed: ${props.source.label}`, 'error');
    }
    return;
  }
  const missing = tokenFields.value.filter((f) => !fieldValues.value[f.key]);
  if (missing.length) {
    toast.showToast(`Missing: ${missing.map((f) => f.label).join(', ')}`, 'error');
    return;
  }
  const ok = await setup.save(props.source.id, { ...fieldValues.value });
  if (ok) {
    fieldValues.value = {};
    toast.showToast(`${props.source.label} credentials saved`, 'success');
    emit('changed');
  } else {
    toast.showToast(`Save failed: ${props.source.label}`, 'error');
  }
}

async function clear() {
  if (!confirm(`Forget ${props.source.label} credentials?`)) return;
  const ok = await setup.clear(props.source.id);
  if (ok) {
    toast.showToast(`${props.source.label} cleared`, 'success');
    emit('changed');
  } else {
    toast.showToast(`Clear failed: ${props.source.label}`, 'error');
  }
}

async function test() {
  testing.value = true;
  lastTestResult.value = null;
  try {
    const msg = await setup.test(props.source.id);
    lastTestResult.value = msg;
    toast.showToast(msg.startsWith('OK') || msg === 'Configured' ? `${props.source.label}: OK` : `${props.source.label}: ${msg}`, msg.startsWith('OK') || msg === 'Configured' ? 'success' : 'error');
  } finally {
    testing.value = false;
  }
}

async function connect() {
  diagnoseHint.value = null;
  configuredRedirectUri.value = null;
  try {
    await setup.connectOAuth(props.source.id);
  } catch (e) {
    // Fetch the diagnosis so the user knows exactly what to fix at their
    // developer console. Async fire-and-show — don't block the toast.
    const d = await setup.diagnose(props.source.id);
    if (d.ok) {
      diagnoseHint.value = d.hint ?? 'No additional info.';
      if (d.configuredRedirectUri) configuredRedirectUri.value = d.configuredRedirectUri;
    } else {
      diagnoseHint.value = d.error ?? null;
    }
    toast.showToast((e as Error).message, 'error');
  }
}

function lastImportLabel(): string | null {
  // Map source.id -> first source_type the connector writes (the dominant one).
  const map: Record<string, string> = {
    github: 'github_star',
    bluesky: 'bluesky_follow',
    youtube: 'youtube_subscription',
    youtube_watchlater: 'youtube_watchlater',
    facebook: 'facebook_page',
    mastodon: 'mastodon_follow',
    reddit: 'reddit_subreddit',
    x: 'x_follow',
    spotify: 'spotify_artist',
    chrome: 'chrome_bookmark',
    pocket: 'pocket_save',
    wallabag: 'wallabag_entry',
    opml: 'opml_subscription',
  };
  const last = setup.status.value?.last_import?.[map[props.source.id] ?? ''];
  if (!last) return null;
  const d = new Date(last);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days === 0) return 'imported today';
  if (days === 1) return 'imported 1d ago';
  return `imported ${days}d ago`;
}
</script>

<template>
  <div class="setup-card">
    <header class="setup-card-header">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
        <path :d="iconForSource(source)" />
      </svg>
      <h3>{{ source.label }}</h3>
      <span class="status-pill" :class="{ ok: configured, none: !configured }">
        {{ configured ? 'configured' : 'not configured' }}
      </span>
    </header>

    <p class="help">
      {{ source.help }}
      <a v-if="source.helpUrl" :href="source.helpUrl" target="_blank" rel="noreferrer">more info</a>
    </p>

    <!-- Token-kind source: save fields or connect -->
    <template v-if="source.kind === 'token' && source.id !== 'chrome'">
      <div class="fields">
        <label v-for="field in tokenFields" :key="field.key">
          <span>{{ field.label }}</span>
          <input
            v-model="fieldValues[field.key]"
            :type="field.type"
            :placeholder="field.placeholder ?? ''"
          />
        </label>
      </div>
      <div class="actions">
        <button class="btn-primary" @click="save">Save</button>
        <button v-if="configured" class="btn-secondary" @click="test" :disabled="testing">{{ testing ? 'Testing…' : 'Test' }}</button>
        <button v-if="configured" class="btn-secondary btn-danger" @click="clear">Forget</button>
      </div>
    </template>

    <!-- Upload-kind: file picker → POST /api/import/:source. -->
    <template v-else-if="isUpload">
      <div class="actions">
        <button class="btn-primary" :disabled="uploading" @click="pickUpload">
          {{ uploading ? 'Importing…' : 'Upload & import' }}
        </button>
      </div>
      <input
        ref="uploadInput"
        type="file"
        class="hidden-file-input"
        :accept="source.upload?.accept ?? ''"
        @change="onUploadChosen"
      />
    </template>

    <!-- OAuth-kind source -->
    <template v-else>
      <div class="actions">
        <button v-if="!configured" class="btn-primary" @click="connect">Connect</button>
        <template v-else>
          <button class="btn-secondary" @click="test" :disabled="testing">{{ testing ? 'Testing…' : 'Test' }}</button>
          <button class="btn-secondary btn-danger" @click="clear">Forget</button>
        </template>
        <button v-if="hasTokenFallback && !configured" class="btn-secondary btn-tiny" @click="showTokenFallback = !showTokenFallback">
          {{ showTokenFallback ? 'Hide token input' : 'Or paste a token' }}
        </button>
      </div>

      <!-- Inline diagnose panel — set when Connect fails -->
      <div v-if="diagnoseHint" class="notice diagnose-panel">
        <strong>Diagnose</strong>
        <p v-if="configuredRedirectUri">
          Server sends redirect_uri = <code>{{ configuredRedirectUri }}</code>
        </p>
        <p>{{ diagnoseHint }}</p>
      </div>

      <!-- Token-fallback form -->
      <div v-if="hasTokenFallback && showTokenFallback" class="token-fallback">
        <p class="help">
          {{ source.tokenFallback!.help }}
          <a v-if="source.tokenFallback!.helpUrl" :href="source.tokenFallback!.helpUrl" target="_blank" rel="noreferrer">where to get it</a>
        </p>
        <label>
          <span>{{ tokenFieldLabel }}</span>
          <input
            v-model="fallbackTokenValue"
            type="password"
            :placeholder="source.tokenFallback!.noRefresh ? 'ya29.… (single-use, ~1 hour)' : 'access token'"
          />
        </label>
        <p v-if="source.tokenFallback!.noRefresh" class="settings-hint">
          Single-use access token; re-run when it expires (Google Playground tokens last ~1 hour).
        </p>
        <button class="btn-primary" :disabled="!fallbackTokenValue" @click="save">Save token</button>
      </div>
    </template>

    <footer v-if="lastImportLabel()" class="last-import">{{ lastImportLabel() }}</footer>
    <footer v-else-if="lastTestResult" class="last-import">{{ lastTestResult }}</footer>
  </div>
</template>

<style scoped>
.setup-card {
  background: var(--color-surface-raised);
  border: 1px solid var(--color-rule);
  border-radius: 12px;
  padding: 20px 22px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.setup-card-header {
  display: flex;
  align-items: center;
  gap: 10px;
}
.setup-card-header h3 {
  font-family: 'Georgia', serif;
  font-weight: 400;
  font-size: 1.05rem;
  margin: 0;
  flex: 1;
}
.status-pill {
  font-size: 0.7rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  padding: 4px 10px;
  border-radius: 999px;
}
.status-pill.ok {
  background: var(--color-success-bg);
  color: var(--color-success);
}
.status-pill.none {
  background: var(--color-surface);
  color: var(--color-faint);
}
.help {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-muted);
}
.help a {
  margin-left: 6px;
  color: var(--color-accent);
}
.fields {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fields label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.8125rem;
  color: var(--color-muted);
}
.fields input {
  padding: 8px 10px;
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  font: inherit;
  font-size: 0.875rem;
}
.actions {
  display: flex;
  gap: 6px;
  align-items: center;
}
/* Disabled treatment for the actions row: .btn-primary has its own :disabled
   rule (grey bg + not-allowed) but no opacity; .btn-secondary has no :disabled
   rule. Keep just this row-scoped rule so every button in .actions shares one
   disabled look. */
.actions button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.last-import {
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-faint);
}

.btn-tiny { font-size: 0.7rem !important; padding: 4px 10px !important; }
.settings-hint { font-size: 0.7rem; color: var(--color-faint); margin: 0; }

.diagnose-panel {
  /* Visual surface + radius + padding + text colour come from the global
     `.notice` class in style.css. Keep only the diagnose-specific layout
     + typography. */
  font-size: 0.8125rem;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.diagnose-panel strong {
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.diagnose-panel p { margin: 0; line-height: 1.4; }
.diagnose-panel code {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.8125rem;
  word-break: break-all;
  background: var(--color-surface-raised);
  padding: 1px 4px;
  border-radius: 3px;
  border: 1px solid var(--color-notice-border);
}

.token-fallback {
  background: var(--color-surface);
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.token-fallback .help { margin: 0; }
.token-fallback label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.8125rem;
  color: var(--color-muted);
}
.token-fallback input {
  padding: 8px 10px;
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  font: inherit;
  font-size: 0.875rem;
}

.hidden-file-input {
  display: none;
}
</style>
