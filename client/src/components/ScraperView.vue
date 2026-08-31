<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import {
  addScraperSites,
  getScraperSites,
  getScraperSitePages,
  signalScraperLogin,
  deleteScraperSite,
  retryScraperSite,
  patchScraperSite,
  getScraperObservations,
  scraperPageScreenshotUrl,
} from '../api';
import type { ScraperSite, ScraperPage } from '../types';
import type { IdentityObservation } from '../api';

const urlText = ref('');
const hintColumn = ref(false);
const addDepth = ref(3);
const sites = ref<ScraperSite[]>([]);
const expandedId = ref<string | null>(null);
const pages = ref<Record<string, ScraperPage[]>>({});
const observations = ref<Record<string, IdentityObservation[]>>({});
const busy = ref(false);

const lineCount = computed(() =>
  urlText.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).length
);

async function refresh(): Promise<void> {
  const r = await getScraperSites();
  if (r.data) sites.value = r.data;
}

async function addUrls(): Promise<void> {
  if (!urlText.value.trim() || busy.value) return;
  busy.value = true;
  try {
    const lines = urlText.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const sites_input = hintColumn.value
      ? lines.map((l) => {
          const [url, hint] = l.split('|').map((s) => s.trim());
          return { url, hint: hint || undefined };
        })
      : lines.map((url) => ({ url }));
    const r = await addScraperSites(sites_input.map((s) => ({ ...s, depth: addDepth.value })));
    if (r.data) {
      urlText.value = '';
      await refresh();
    }
  } finally {
    busy.value = false;
  }
}

async function toggleExpand(id: string): Promise<void> {
  if (expandedId.value === id) { expandedId.value = null; return; }
  expandedId.value = id;
  const [rp, ro] = await Promise.all([
    getScraperSitePages(id),
    getScraperObservations(id),
  ]);
  if (rp.data) pages.value[id] = rp.data;
  if (ro.data) observations.value[id] = ro.data;
}

async function retrySite(id: string): Promise<void> {
  const r = await retryScraperSite(id);
  if (!r.error) await refresh();
}

async function loginComplete(id: string): Promise<void> {
  await signalScraperLogin(id);
  await refresh();
}

async function removeSite(id: string): Promise<void> {
  if (!window.confirm('Remove this site from the queue? Already-crawled pages are kept.')) return;
  await deleteScraperSite(id);
  await refresh();
}

async function changeDepth(id: string, ev: Event): Promise<void> {
  const depth = Number((ev.target as HTMLSelectElement).value);
  const r = await patchScraperSite(id, { depth });
  if (r.error) await refresh(); // server rejected (e.g. already crawling) — pull fresh state
  else if (r.data) {
    const idx = sites.value.findIndex((s) => s.id === id);
    if (idx >= 0) sites.value[idx] = { ...sites.value[idx], depth: r.data.depth };
  }
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

onMounted(refresh);
</script>

<template>
  <div class="scraper-view">
    <section class="card add-card">
      <h2>Add sites to scrape</h2>
      <p class="muted">
        Paste one URL per line. Toggle <em>hint column</em> to tag each with
        a category in <code>url | hint</code> form. The worker opens each in
        a persistent browser, waits for you to log in, then crawls to the
        chosen depth.
      </p>
      <textarea
        v-model="urlText"
        rows="8"
        spellcheck="false"
        placeholder="https://open.spotify.com&#10;https://www.goodreads.com | books"
      />
      <div class="add-actions">
        <label class="hint-toggle">
          <input type="checkbox" v-model="hintColumn" /> Hint column after URL
        </label>
        <label class="depth-toggle">
          Depth
          <select v-model.number="addDepth" class="depth-select">
            <option :value="1">d1</option>
            <option :value="2">d2</option>
            <option :value="3">d3</option>
          </select>
        </label>
        <button
          class="btn-primary"
          :disabled="!urlText.trim() || busy"
          @click="addUrls"
        >
          Add {{ lineCount || 0 }} site{{ lineCount === 1 ? '' : 's' }}
        </button>
      </div>
    </section>

    <section v-if="sites.length" class="card queue">
      <h2>Queue</h2>
      <ul class="site-list">
        <li v-for="s in sites" :key="s.id" class="site-item">
          <div class="site-row" @click="toggleExpand(s.id)">
            <span class="site-status" :class="s.status">{{ s.status }}</span>
            <span class="site-url">{{ s.url }}</span>
            <span v-if="s.hint" class="site-hint">{{ s.hint }}</span>
            <span class="site-depth">
              <select
                v-if="s.status === 'queued'"
                class="depth-select"
                :value="s.depth"
                @click.stop
                @change="changeDepth(s.id, $event)"
              >
                <option :value="1">d1</option>
                <option :value="2">d2</option>
                <option :value="3">d3</option>
              </select>
              <span v-else>d{{ s.depth }}</span>
            </span>
            <span class="site-pages">{{ s.page_count }} page{{ s.page_count === 1 ? '' : 's' }}</span>
            <button
              class="btn-icon"
              title="Remove from queue"
              @click.stop="removeSite(s.id)"
            >×</button>
          </div>

          <div v-if="s.status === 'needs_login'" class="notice site-action">
            <span>
              Log in to <code>{{ hostOf(s.url) }}</code> in the browser
              window that just opened, then click ready.
            </span>
            <button class="btn-primary" @click.stop="loginComplete(s.id)">Ready</button>
          </div>

          <div v-if="s.status === 'failed' && s.error_message" class="notice error">
            <span>{{ s.error_message }}</span>
            <button class="btn-primary" @click.stop="retrySite(s.id)">Retry</button>
          </div>

          <div v-if="s.status === 'crawled'" class="site-action">
            <button class="btn-secondary" @click.stop="retrySite(s.id)">Re-crawl</button>
          </div>

          <ul v-if="expandedId === s.id && pages[s.id]" class="page-list">
            <li v-for="p in pages[s.id]" :key="p.id" class="page-item">
              <a
                v-if="p.screenshot_path"
                :href="scraperPageScreenshotUrl(p.id)"
                target="_blank"
                rel="noreferrer"
                class="page-thumb"
              >
                <img :src="scraperPageScreenshotUrl(p.id)" :alt="p.title ?? p.url" loading="lazy" />
              </a>
              <span class="page-meta">
                <span class="page-title">{{ p.title ?? p.url }}</span>
                <span class="page-depth">d{{ p.depth }}</span>
              </span>
            </li>
            <li v-if="pages[s.id].length === 0" class="page-empty">No pages yet.</li>
          </ul>

          <div
            v-if="expandedId === s.id && observations[s.id] && observations[s.id].length"
            class="observations"
          >
            <h3>Identity observations ({{ observations[s.id].length }})</h3>
            <ul class="obs-list">
              <li v-for="o in observations[s.id].slice(0, 50)" :key="o.id" class="obs-item">
                <span class="obs-kind" :class="o.kind">{{ o.kind }}</span>
                <a
                  v-if="o.target_url"
                  :href="o.target_url"
                  target="_blank"
                  rel="noreferrer"
                  class="obs-label"
                >{{ o.target_name ?? o.label }}</a>
                <span v-else class="obs-label">{{ o.target_name ?? o.label }}</span>
              </li>
              <li v-if="observations[s.id].length > 50" class="obs-more">
                …and {{ observations[s.id].length - 50 }} more
              </li>
            </ul>
          </div>
        </li>
      </ul>
    </section>

    <section v-else class="card empty-card">
      <p class="muted">No sites in the queue yet. Paste a URL above to start.</p>
    </section>
  </div>
</template>

<style scoped>
.scraper-view { padding: 1rem 1.5rem; max-width: 960px; }
.card {
  background: var(--color-surface-raised);
  border: 1px solid var(--color-rule);
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 16px;
}
h2 { margin: 0 0 8px; font-size: 1.125rem; font-weight: 600; }
.muted { color: var(--color-faint); font-size: 0.875rem; margin: 0 0 12px; }
textarea {
  width: 100%;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.875rem;
  padding: 8px;
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  resize: vertical;
  background: var(--color-surface);
  color: var(--color-ink);
}
.add-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 10px;
}
.hint-toggle { font-size: 0.875rem; color: var(--color-faint); }
.depth-toggle { font-size: 0.875rem; color: var(--color-faint); display: flex; align-items: center; gap: 6px; }
.btn-primary {
  background: var(--color-ink);
  color: var(--color-surface-raised);
  border: 0;
  border-radius: 6px;
  padding: 6px 14px;
  font-size: 0.875rem;
  cursor: pointer;
}
.btn-primary:disabled { background: var(--color-faint); cursor: not-allowed; }

.site-list, .page-list { list-style: none; padding: 0; margin: 0; }
.site-item { padding: 8px 0; border-bottom: 1px solid var(--color-rule); }
.site-item:last-child { border-bottom: 0; }
.site-row {
  display: flex;
  gap: 12px;
  align-items: center;
  cursor: pointer;
  flex-wrap: wrap;
}
.site-status {
  font-size: 0.6875rem;
  padding: 2px 8px;
  border-radius: 4px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  background: var(--color-surface);
  color: var(--color-faint);
  white-space: nowrap;
}
.site-status.queued { background: var(--color-surface); color: var(--color-faint); }
.site-status.needs_login { background: var(--color-warning-bg); color: var(--color-warning); }
.site-status.crawling { background: var(--color-info-bg); color: var(--color-info); }
.site-status.crawled { background: var(--color-success-bg); color: var(--color-success); }
.site-status.failed { background: var(--color-danger-bg); color: var(--color-danger-strong); }
.site-url { font-weight: 500; flex: 1; min-width: 200px; word-break: break-all; }
.site-hint { color: var(--color-faint); font-size: 0.875rem; }
.site-depth, .site-pages { color: var(--color-faint); font-size: 0.75rem; white-space: nowrap; }
.depth-select {
  font-size: 0.75rem;
  padding: 1px 4px;
  border: 1px solid var(--color-rule);
  border-radius: 4px;
  background: var(--color-surface);
  color: var(--color-ink);
  cursor: pointer;
}
.btn-icon {
  background: transparent;
  border: 1px solid var(--color-rule);
  border-radius: 4px;
  width: 24px;
  height: 24px;
  font-size: 0.875rem;
  cursor: pointer;
  color: var(--color-faint);
}
.btn-icon:hover { background: var(--color-surface); }

.site-action {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-top: 8px;
  justify-content: space-between;
}
.notice.error {
  border-color: #fecaca;
  background: var(--color-danger-bg);
  color: var(--color-danger-strong);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.btn-secondary {
  background: transparent;
  border: 1px solid var(--color-rule);
  color: var(--color-ink);
  border-radius: 6px;
  padding: 4px 12px;
  font-size: 0.8125rem;
  cursor: pointer;
}
.btn-secondary:hover { background: var(--color-surface); }

.observations {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed var(--color-rule);
}
.observations h3 {
  margin: 0 0 8px;
  font-size: 0.8125rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--color-faint);
}
.obs-list { list-style: none; padding: 0; margin: 0; }
.obs-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 0;
}
.obs-kind {
  font-size: 0.625rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--color-surface);
  color: var(--color-faint);
  white-space: nowrap;
}
.obs-kind.follow      { background: var(--color-info-bg); color: var(--color-info); }
.obs-kind.like        { background: var(--color-danger-bg); color: var(--color-danger-strong); }
.obs-kind.saved       { background: var(--color-warning-bg); color: var(--color-warning); }
.obs-kind.profile_meta{ background: #ede9fe; color: #5b21b6; }
.obs-label {
  font-size: 0.875rem;
  color: var(--color-ink);
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.obs-label:hover { text-decoration: underline; }
.obs-more {
  color: var(--color-faint);
  font-size: 0.75rem;
  padding-top: 4px;
}

.page-list { margin: 8px 0 0 16px; }
.page-item {
  display: flex;
  gap: 12px;
  padding: 6px 0;
  border-bottom: 1px solid var(--color-rule);
  align-items: center;
}
.page-item:last-child { border-bottom: 0; }
.page-thumb img {
  width: 120px;
  height: 80px;
  object-fit: cover;
  border-radius: 4px;
  border: 1px solid var(--color-rule);
  display: block;
}
.page-meta { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.page-title { font-size: 0.875rem; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.page-depth { color: var(--color-faint); font-size: 0.75rem; }
.page-empty { color: var(--color-faint); font-size: 0.875rem; padding: 8px 0; }

.empty-card { text-align: center; }
</style>
