<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import type { Item, SourceType } from '../types';
import { getItems } from '../api';

// One row per source-type. Tiny inline SVGs so we don't have to keep them in sync with App.vue's import buttons.
const SOURCE_META: Record<SourceType, { label: string; bg: string; fg: string }> = {
  chrome_bookmark:       { label: 'Chrome',     bg: '#f1f5f9', fg: '#0f172a' },
  github_star:           { label: 'GitHub',     bg: '#0f172a', fg: '#ffffff' },
  bluesky_follow:        { label: 'Bluesky',    bg: '#1185fe', fg: '#ffffff' },
  youtube_subscription:  { label: 'YouTube',    bg: '#fee2e2', fg: '#dc2626' },
  youtube_watchlater:    { label: 'YT Saved',   bg: '#fef3c7', fg: '#b45309' },
  facebook_like:         { label: 'FB Like',    bg: '#dbeafe', fg: '#1d4ed8' },
  facebook_page:         { label: 'Facebook',   bg: '#dbeafe', fg: '#1d4ed8' },
  mastodon_follow:       { label: 'Mastodon',   bg: '#e9d5ff', fg: '#6b21a8' },
  reddit_subreddit:      { label: 'Reddit',     bg: '#fee2e2', fg: '#b91c1c' },
  x_follow:              { label: 'X',          bg: '#0f172a', fg: '#ffffff' },
  spotify_artist:        { label: 'Spotify',    bg: '#dcfce7', fg: '#15803d' },
  pocket_save:           { label: 'Pocket',     bg: '#fee2e2', fg: '#d63a2e' },
  wallabag_entry:        { label: 'Wallabag',   bg: '#dcfce7', fg: '#2c7a3f' },
  wallabag_star:         { label: 'Wallabag ★', bg: '#fef3c7', fg: '#b45309' },
  opml_subscription:     { label: 'RSS/OPML',   bg: '#fed7aa', fg: '#9a3412' },
  manual:                { label: 'Manual',     bg: '#f3f4f6', fg: '#374151' },
};

const items = ref<Item[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const dedup = ref(false);

onMounted(async () => {
  loading.value = true;
  const r = await getItems({ limit: 100000 });
  if (r.error) error.value = r.error;
  else if (r.data) items.value = r.data;
  loading.value = false;
});

const onDataChanged = async () => {
  loading.value = true;
  const r = await getItems({ limit: 100000 });
  if (r.error) error.value = r.error;
  else if (r.data) items.value = r.data;
  loading.value = false;
};
onMounted(() => window.addEventListener('multitudes:data-changed', onDataChanged));
onUnmounted(() => window.removeEventListener('multitudes:data-changed', onDataChanged));

// Dedup: group by lowercased title. A single group is one "thing" that may
// exist across multiple platforms (github + bluesky + chrome bookmark for the
// same person, etc). The LLM pass for fuzzy match is a future job — this is
// the conservative exact-name version the user asked for now.
interface Group {
  key: string;
  displayTitle: string;
  items: Item[];
  sourceTypes: SourceType[];
  anyDescription: string | null;
  primaryUrl: string | null;
}

const groups = computed<Group[]>(() => {
  if (!dedup.value) return [];
  const map = new Map<string, Group>();
  for (const it of items.value) {
    const key = it.title.trim().toLowerCase();
    if (!key) continue;
    let g = map.get(key);
    if (!g) {
      g = { key, displayTitle: it.title, items: [], sourceTypes: [], anyDescription: null, primaryUrl: null };
      map.set(key, g);
    }
    g.items.push(it);
    if (!g.sourceTypes.includes(it.sourceType)) g.sourceTypes.push(it.sourceType);
    if (!g.anyDescription && it.description) g.anyDescription = it.description;
    if (!g.primaryUrl && it.url) g.primaryUrl = it.url;
  }
  return [...map.values()].sort((a, b) => a.displayTitle.localeCompare(b.displayTitle));
});

// Single-item view, also sorted title ASC.
const flatRows = computed(() => {
  return [...items.value].sort((a, b) => a.title.localeCompare(b.title));
});

const collapsedCount = computed(() => {
  if (!dedup.value) return 0;
  return items.value.length - groups.value.length;
});

function fmtDate(d: Date | string) {
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toISOString().slice(0, 10);
}
</script>

<template>
  <div class="items-table-wrap">
    <div class="items-toolbar">
      <label class="dedup-toggle">
        <input type="checkbox" v-model="dedup" />
        <span>Dedupe by name</span>
        <span v-if="dedup && collapsedCount > 0" class="collapsed-hint">
          ({{ collapsedCount }} {{ collapsedCount === 1 ? 'row' : 'rows' }} collapsed)
        </span>
      </label>
      <span class="row-count">
        {{ dedup ? groups.length : flatRows.length }} {{ (dedup ? groups.length : flatRows.length) === 1 ? 'item' : 'items' }}
      </span>
    </div>

    <div v-if="loading" class="loading">Loading items…</div>
    <div v-else-if="error" class="error">Failed to load: {{ error }}</div>
    <div v-else-if="items.length === 0" class="empty">
      No items yet. Use the import buttons above to pull data from a source.
    </div>

    <!-- Dedup OFF: one row per item -->
    <table v-else-if="!dedup" class="items-table">
      <thead>
        <tr>
          <th style="width: 110px;">Source</th>
          <th>Title</th>
          <th>Description</th>
          <th style="width: 100px;">Added</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="it in flatRows" :key="it.id">
          <td>
            <span class="src-pill" :style="{ background: SOURCE_META[it.sourceType].bg, color: SOURCE_META[it.sourceType].fg }">
              {{ SOURCE_META[it.sourceType].label }}
            </span>
          </td>
          <td>
            <a :href="it.url" target="_blank" rel="noopener noreferrer" class="item-link">{{ it.title }}</a>
          </td>
          <td class="desc-cell">{{ it.description || '—' }}</td>
          <td class="date-cell">{{ fmtDate(it.created_at) }}</td>
        </tr>
      </tbody>
    </table>

    <!-- Dedup ON: one row per canonical name -->
    <table v-else class="items-table">
      <thead>
        <tr>
          <th style="width: 200px;">Sources</th>
          <th>Title</th>
          <th>Description</th>
          <th style="width: 80px;">Count</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="g in groups" :key="g.key">
          <td>
            <span v-for="st in g.sourceTypes" :key="st" class="src-pill" :style="{ background: SOURCE_META[st].bg, color: SOURCE_META[st].fg }">
              {{ SOURCE_META[st].label }}
            </span>
          </td>
          <td>
            <a v-if="g.primaryUrl" :href="g.primaryUrl" target="_blank" rel="noopener noreferrer" class="item-link">{{ g.displayTitle }}</a>
            <span v-else>{{ g.displayTitle }}</span>
          </td>
          <td class="desc-cell">{{ g.anyDescription || '—' }}</td>
          <td class="count-cell">{{ g.items.length }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.items-table-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
  min-height: 0;
}

.items-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 0;
}

.dedup-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.875rem;
  cursor: pointer;
  user-select: none;
}
.collapsed-hint { color: var(--color-faint); font-size: 0.8125rem; }
.row-count { font-size: 0.8125rem; color: var(--color-faint); }

.items-table {
  width: 100%;
  border-collapse: collapse;
  background: var(--color-surface-raised);
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid var(--color-rule);
  font-size: 0.875rem;
}
.items-table th, .items-table td {
  text-align: left;
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-rule);
}
.items-table th {
  background: var(--color-surface);
  font-weight: 600;
  color: var(--color-muted);
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.items-table tr:last-child td { border-bottom: none; }
.items-table tr:hover td { background: #fafbfc; }

.src-pill {
  display: inline-block;
  padding: 2px 8px;
  margin-right: 4px;
  margin-bottom: 2px;
  border-radius: 10px;
  font-size: 0.75rem;
  font-weight: 500;
  white-space: nowrap;
}

.item-link {
  color: var(--color-accent);
  text-decoration: none;
  border-bottom: 1px dotted transparent;
}
.item-link:hover {
  border-bottom-color: var(--color-accent);
}

.desc-cell {
  max-width: 360px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-faint);
  font-size: 0.8125rem;
}
.date-cell, .count-cell { color: var(--color-faint); font-variant-numeric: tabular-nums; }

.loading, .error, .empty {
  text-align: center;
  padding: 48px;
  color: var(--color-faint);
}
.error { color: var(--color-danger); }
</style>
