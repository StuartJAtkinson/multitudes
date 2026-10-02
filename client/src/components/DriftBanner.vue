<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { getDriftRecent, getDrift, type DriftSourceSummary, type DriftRecord } from '../api';
import { SOURCE_META } from '../sourceMeta';
import type { SourceType } from '../types';

function sourceLabel(sourceType: string): string {
  return SOURCE_META[sourceType as SourceType]?.label ?? sourceType;
}

interface SourceState extends DriftSourceSummary {
  expanded: boolean;
  removedList: DriftRecord[] | null;
  loading: boolean;
  error: string | null;
}

const sources = ref<SourceState[]>([]);
const loading = ref(false);

async function load() {
  loading.value = true;
  const r = await getDriftRecent();
  loading.value = false;
  if (r.error || !r.data) return;
  sources.value = r.data.sources.map((s) => ({ ...s, expanded: false, removedList: null, loading: false, error: null }));
}

async function toggle(s: SourceState) {
  s.expanded = !s.expanded;
  if (!s.expanded || s.removedList || s.loading) return;
  s.loading = true;
  const r = await getDrift(s.source_type);
  s.loading = false;
  if (r.error || !r.data) {
    s.error = r.error ?? 'Failed to load';
    return;
  }
  s.removedList = r.data.removed;
}

function onDataChanged() { void load(); }

onMounted(() => {
  void load();
  window.addEventListener('multitudes:data-changed', onDataChanged);
});
onUnmounted(() => window.removeEventListener('multitudes:data-changed', onDataChanged));
</script>

<template>
  <div v-if="loading && sources.length === 0" class="notice drift-banner muted">Loading drift…</div>
  <div v-else-if="loading" class="notice drift-banner muted">Refreshing drift…</div>
  <div
    v-for="s in sources.filter((x) => x.removed > 0)"
    v-else-if="sources.length > 0"
    :key="s.source_type"
    class="notice drift-banner"
  >
    <div class="drift-summary">
      <strong>{{ sourceLabel(s.source_type) }}</strong>:
      {{ s.removed }} {{ s.removed === 1 ? 'item' : 'items' }} no longer upstream
      <button class="link" @click="toggle(s)">{{ s.expanded ? 'Hide' : 'Show' }}</button>
    </div>
    <ul v-if="s.expanded" class="drift-list">
      <li v-if="s.loading">Loading…</li>
      <li v-else-if="s.error">{{ s.error }}</li>
      <li v-else-if="!s.removedList || s.removedList.length === 0">No removed items recorded.</li>
      <li v-for="r in s.removedList" v-else :key="r.id">
        <a :href="r.url" target="_blank" rel="noopener noreferrer">{{ r.title || r.url }}</a>
        <span class="drift-meta">(last seen {{ r.updated_at.slice(0, 10) }})</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.drift-banner {
  /* Visual surface + radius + padding + text colour come from the global
     `.notice` class in style.css. Keep only the drift-banner-specific
     overrides below. */
  margin: 0 1.5rem 1rem;
  font-size: 0.875rem;
}
.drift-banner.muted {
  background: var(--color-surface);
  color: var(--color-faint);
  border-color: var(--color-rule);
  font-style: italic;
}
.drift-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.drift-summary .link {
  background: none;
  border: none;
  color: var(--color-accent);
  cursor: pointer;
  font-size: inherit;
  padding: 0;
  text-decoration: underline;
}
.drift-list {
  margin: 8px 0 0 0;
  padding: 0 0 0 18px;
  max-height: 240px;
  overflow: auto;
}
.drift-list li {
  margin: 2px 0;
}
.drift-meta {
  margin-left: 6px;
  font-size: 0.8125rem;
}
</style>
