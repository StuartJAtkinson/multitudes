<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import FacetsView from './components/FacetsView.vue';
import ScraperView from './components/ScraperView.vue';
import SetupView from './components/SetupView.vue';
import DriftBanner from './components/DriftBanner.vue';
import { useToast } from './composables/useToast';
import { exportJson, exportHtml, clearItems } from './api';

const { toastMessage, toastType, showToast } = useToast();

const isInitializing = ref(true);
const initError = ref<string | null>(null);
const showSetup = ref(false);
const view = ref<'facets' | 'scraper'>('facets');

// After a Setup OAuth flow the server redirects to `${UI_ORIGIN}/?<source>=connected`
// (or `?error=…`). No tokens on the URL anymore; we just toast and refresh.
function handleSetupReturn() {
  const params = new URLSearchParams(window.location.search);
  if ([...params.keys()].length === 0) return;
  const connected = ['youtube', 'youtube_watchlater', 'facebook', 'reddit', 'x', 'spotify'].find((s) => params.get(s) === 'connected');
  const errFlag = params.get('error');
  if (connected) showToast(`${connected} connected`, 'success');
  if (errFlag) showToast(`Auth failed: ${errFlag}`, 'error');
  if (connected || errFlag) {
    window.history.replaceState({}, '', window.location.pathname);
    window.dispatchEvent(new Event('multitudes:data-changed'));
  }
}

onMounted(async () => {
  try {
    handleSetupReturn();
  } catch (err) {
    initError.value = err instanceof Error ? err.message : 'Failed to initialize';
  } finally {
    isInitializing.value = false;
  }
});

async function handleExportJson() {
  try { await exportJson(); } catch (err) { console.error('[App] JSON export failed:', err); }
}
async function handleExportHtml() {
  try { await exportHtml(); } catch (err) { console.error('[App] HTML export failed:', err); }
}

async function handleClearItems() {
  if (!window.confirm('Delete every imported item? Categories, entities, and facets stay. You can re-import to repopulate.')) return;
  const result = await clearItems();
  if (result.error) {
    showToast(`Clear failed: ${result.error}`, 'error');
  } else if (result.data) {
    showToast(`Cleared ${result.data.deleted} items`, 'success');
    window.dispatchEvent(new Event('multitudes:data-changed'));
  }
}

// Re-run the OAuth-return check when Setup opens (catches the case where the
// user returns from an OAuth dance via the back button after the modal closed).
watch(showSetup, (v) => { if (v) handleSetupReturn(); });

function handleRetry() {
  window.location.reload();
}
</script>

<template>
  <div class="app">
    <Transition name="toast">
      <div v-if="toastMessage" class="toast" :class="toastType">{{ toastMessage }}</div>
    </Transition>

    <div v-if="isInitializing" class="init-overlay">
      <div class="init-content">
        <h1>Multitudes</h1>
        <p v-if="initError" class="init-error">Error: {{ initError }}</p>
        <p v-else>Loading…</p>
        <button v-if="initError" @click="handleRetry">Retry</button>
      </div>
    </div>

    <header v-else class="app-header">
      <h1>Multitudes</h1>
      <div class="header-buttons">
        <div class="view-tabs">
          <button class="view-tab" :class="{ active: view === 'facets' }" @click="view = 'facets'">Facets</button>
          <button class="view-tab" :class="{ active: view === 'scraper' }" @click="view = 'scraper'">Scraper</button>
        </div>
        <button class="setup-btn" @click="showSetup = true" title="Setup">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span>Setup</span>
        </button>
        <span class="header-divider" />
        <button class="export-btn" @click="handleExportJson" title="Export as JSON">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
          JSON
        </button>
        <button class="export-btn" @click="handleExportHtml" title="Export as HTML Bookmark">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <path d="M12 18v-6" />
            <path d="M9 15l3 3 3-3" />
          </svg>
          HTML
        </button>
        <span class="header-divider" />
        <button class="import-btn danger" @click="handleClearItems" title="Delete every imported item">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            <path d="M10 11v6M14 11v6" />
            <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
          </svg>
          Clear
        </button>
      </div>
    </header>

    <FacetsView v-if="!isInitializing && view === 'facets'" />
    <ScraperView v-if="!isInitializing && view === 'scraper'" />

    <DriftBanner v-if="!isInitializing" />

    <SetupView :open="showSetup" @close="showSetup = false" />
  </div>
</template>

<style scoped>
.app {
  min-height: 100vh;
}
.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 1rem 1.5rem;
  background: var(--color-surface-raised);
  border-bottom: 1px solid var(--color-rule);
  gap: 16px;
}
.app-header h1 {
  font-family: 'Georgia', serif;
  font-size: 1.5rem;
  font-weight: 400;
  margin: 0;
}
.header-buttons {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.header-divider {
  width: 1px;
  height: 20px;
  background: var(--color-rule);
  margin: 0 4px;
}
.view-tabs {
  display: inline-flex;
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  overflow: hidden;
  margin-right: 8px;
}
.view-tab {
  padding: 4px 12px;
  border: 0;
  background: var(--color-surface-raised);
  color: var(--color-faint);
  font-size: 0.875rem;
  cursor: pointer;
}
.view-tab:hover { background: var(--color-surface); }
.view-tab.active {
  background: var(--color-ink);
  color: var(--color-surface-raised);
}
.export-btn,
.import-btn,
.setup-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  background: var(--color-surface-raised);
  color: var(--color-ink);
  cursor: pointer;
  font-size: 0.875rem;
}
.export-btn:hover,
.import-btn:hover,
.setup-btn:hover {
  background: var(--color-surface-hover);
}
.setup-btn svg {
  flex-shrink: 0;
}
.import-btn.danger {
  color: var(--color-danger);
  border-color: var(--color-danger);
}
.import-btn.danger:hover {
  background: var(--color-danger-bg);
}

.init-overlay {
  position: fixed;
  inset: 0;
  background: var(--color-surface);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 2000;
}
.init-content {
  text-align: center;
}
.init-content h1 {
  font-family: 'Georgia', serif;
  font-size: 2rem;
  font-weight: 400;
  margin: 0 0 12px;
}
.init-error {
  color: var(--color-danger);
  margin-bottom: 12px;
}
.init-content button {
  padding: 6px 12px;
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  background: var(--color-surface-raised);
  cursor: pointer;
}

.toast {
  position: fixed;
  bottom: 24px;
  right: 24px;
  padding: 12px 20px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  z-index: 1500;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
}
.toast.success {
  background: var(--color-success);
  color: var(--color-surface-raised);
}
.toast.error {
  background: var(--color-danger);
  color: var(--color-surface-raised);
}
.toast-enter-active,
.toast-leave-active {
  transition: all 0.3s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(20px);
}
</style>
