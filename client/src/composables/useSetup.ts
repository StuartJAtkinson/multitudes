import { ref } from 'vue';
import type { Ref } from 'vue';
import {
  getSetupStatus,
  saveSetupCredentials,
  clearSetupCredentials,
  testSetupSource,
  startSetupOAuth,
  diagnoseSetupSource,
  type SetupSource,
  type SetupStatus,
  type SetupDiagnoseResult,
} from '../api';

interface SetupState {
  status: Ref<SetupStatus | null>;
  loading: Ref<boolean>;
  refresh: () => Promise<void>;
  save: (source: string, payload: Record<string, unknown>) => Promise<boolean>;
  clear: (source: string) => Promise<boolean>;
  test: (source: string) => Promise<string>;
  connectOAuth: (source: string) => Promise<void>;
  diagnose: (source: string) => Promise<SetupDiagnoseResult>;
  isConfigured: (source: string) => boolean;
}

// Module-scoped singleton so SetupView can be opened/closed without losing state.
const status = ref<SetupStatus | null>(null);
const loading = ref(false);

async function refresh(): Promise<void> {
  loading.value = true;
  try {
    const r = await getSetupStatus();
    if (r.data) status.value = r.data;
  } finally {
    loading.value = false;
  }
}

async function save(source: string, payload: Record<string, unknown>): Promise<boolean> {
  const r = await saveSetupCredentials(source, payload);
  if (r.error) return false;
  await refresh();
  return r.data?.ok === true;
}

async function clear(source: string): Promise<boolean> {
  const r = await clearSetupCredentials(source);
  if (r.error) return false;
  await refresh();
  return r.data?.ok === true;
}

async function test(source: string): Promise<string> {
  const r = await testSetupSource(source);
  if (r.data?.error) return r.data.error;
  const ok = r.data?.ok;
  if (ok === true) return 'OK';
  return typeof ok === 'string' ? ok : 'Check failed';
}

async function connectOAuth(source: string): Promise<void> {
  const r = await startSetupOAuth(source);
  if (r.data?.authUrl) {
    window.location.href = r.data.authUrl;
  } else {
    throw new Error(r.error ?? 'Failed to start OAuth');
  }
}

async function diagnose(source: string): Promise<SetupDiagnoseResult> {
  const r = await diagnoseSetupSource(source);
  if (r.data) return r.data;
  return { ok: false, error: r.error ?? 'diagnose failed' };
}

function isConfigured(source: string): boolean {
  return status.value?.configured.includes(source) ?? false;
}

export function useSetup(): SetupState {
  return { status, loading, refresh, save, clear, test, connectOAuth, diagnose, isConfigured };
}

// ponytail: icon hint used by SetupCard to render the right glyph (kept inline
// to avoid a separate icon registry file).
export function iconForSource(source: SetupSource): string {
  const map: Record<string, string> = {
    github: 'M12 .5C5.6.5.5 5.6.5 12c0 5 3.3 9.3 7.9 10.8.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.4-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.2-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.3 1.2 1-.3 2-.4 3-.4s2 .1 3 .4c2.3-1.5 3.3-1.2 3.3-1.2.6 1.6.2 2.8.1 3.1.7.8 1.2 1.9 1.2 3.2 0 4.5-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6 4.6-1.5 7.9-5.8 7.9-10.8C23.5 5.6 18.4.5 12 .5z',
    chrome: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z',
    bluesky: 'M13.9 3.8c21.2-3.5 5.5 7.6 0 7.6 0 0-2.6 0-2.6 2.6 0 0 0 2.6 2.6 2.6 5.5 0 21.2 11.1 0 7.6',
    youtube: 'M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2C0 8.1 0 12 0 12s0 3.9.5 5.8a3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1c.5-1.9.5-5.8.5-5.8s0-3.9-.5-5.8zM9.5 15.6V8.4L15.8 12l-6.3 3.6z',
    facebook: 'M24 12.1C24 5.4 18.6 0 12 0S0 5.4 0 12.1c0 6 4.4 11 10.1 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3H15.8c-1.5 0-2 .9-2 1.9V12h3.3l-.5 3.5H13.9v8.4C19.6 23 24 18 24 12.1z',
    mastodon: 'M21.6 8c0-4.6-3-6-3-6C17.1 1.4 14.7 1 12.1 1h-.2C9.3 1 6.9 1.4 5.4 2c0 0-3 1.4-3 6 0 1.1 0 2.4.2 3.8.4 4.7 1.6 9.3 8.7 10.4 1.6.3 3.2.4 4.8.3 2.3-.1 3.7-.7 3.7-.7l-.1-1.6s-1.7.5-3.6.5c-1.9-.1-4-.2-4.3-2.5 0-.2-.1-.4-.1-.7 4 1.2 7.3.4 8.2.2 2.6-.4 4.9-1.5 5.2-2.7.5-1.8.5-4.4.5-5.2z',
    reddit: 'M22 12c0-1.4-1.1-2.5-2.5-2.5-.7 0-1.3.3-1.7.7-1.7-1.2-3.9-2-6.5-2.1l1.1-5.2 3.5.8c0 1 .8 1.7 1.7 1.7s1.7-.8 1.7-1.7-.8-1.7-1.7-1.7c-.7 0-1.2.4-1.5.9l-3.9-.9c-.2 0-.5.1-.5.3l-1.2 5.8c-2.6.1-4.9.9-6.6 2.1-.4-.4-1-.7-1.7-.7C3.1 9.5 2 10.6 2 12c0 1 .6 1.9 1.5 2.3 0 .3-.1.5-.1.8 0 4 4.6 7.3 10.2 7.3s10.2-3.3 10.2-7.3c0-.3 0-.5-.1-.8.9-.4 1.3-1.3 1.3-2.3z',
    x: 'M22 5.9c-.7.3-1.5.5-2.4.6.9-.5 1.5-1.3 1.8-2.3-.8.5-1.7.8-2.6 1-.7-.8-1.8-1.3-3-1.3-2.3 0-4.1 1.8-4.1 4.1 0 .3 0 .6.1.9-3.4-.2-6.4-1.8-8.4-4.3-.4.6-.6 1.3-.6 2 0 1.4.7 2.7 1.8 3.4-.7 0-1.3-.2-1.8-.5 0 2 1.4 3.7 3.3 4.1-.3.1-.7.1-1.1.1-.3 0-.5 0-.8-.1.5 1.7 2.1 2.9 3.9 2.9-1.4 1.1-3.2 1.8-5.2 1.8H2c1.8 1.2 4 1.9 6.3 1.9 7.5 0 11.6-6.2 11.6-11.6v-.5c.8-.6 1.5-1.4 2.1-2.2z',
    spotify: 'M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.6 0 12 0zm5.5 17.3c-.2.4-.7.5-1 .3-2.9-1.8-6.5-2.2-10.8-1.2-.4.1-.8-.1-.9-.5-.1-.4.1-.8.5-.9 4.6-1 8.5-.6 11.7 1.3.4.2.5.6.3 1zm1.5-3.3c-.3.4-.7.6-1.2.3-3.3-2-8.3-2.6-12.2-1.4-.5.1-1-.1-1.1-.6-.1-.5.1-1 .6-1.1 4.4-1.3 9.9-.7 13.6 1.6.5.3.6.8.3 1.2zm.1-3.5c-3.9-2.3-10.4-2.6-14.1-1.4-.6.2-1.2-.2-1.4-.7s.2-1.2.7-1.4c4.3-1.3 11.4-1 15.9 1.7.5.3.7 1 .4 1.5-.3.4-1 .6-1.5.3z',
  };
  return map[source.id] ?? '';
}
