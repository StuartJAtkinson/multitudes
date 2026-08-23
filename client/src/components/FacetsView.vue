<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useFacets } from '../composables/useFacets';
import { exportFacetJson, exportFacetHtml, getFacetOverlap, type FacetOverlap } from '../api';
import type { Facet, Entity, UnassignedEntity } from '../types';
import ItemsTable from './ItemsTable.vue';

const {
  facets,
  unassigned,
  facetEntities,
  loading,
  error,
  suggestions,
  suggesting,
  toastMessage,
  toastType,
  fetchFacetEntities,
  refreshAll,
  createFacet,
  renameFacet,
  setFacetChannels,
  setFacetApps,
  deleteFacet,
  assignOne,
  unassignOne,
  renameEntity,
  suggest,
  acceptSuggestion,
  dismissSuggestion,
  acceptMerge,
  dismissMerge,
  showToast,
} = useFacets();

// selection: 'unassigned' | 'all-items' | 'overlap' | facet id
const selected = ref<string>('unassigned');
const showNewFacetForm = ref(false);
const newFacetName = ref('');
const newFacetEntityIds = ref<Set<string>>(new Set());

const overlap = ref<FacetOverlap | null>(null);
const overlapLoading = ref(false);

async function refreshOverlap(): Promise<void> {
  overlapLoading.value = true;
  try {
    const r = await getFacetOverlap();
    overlap.value = r.data ?? null;
  } finally {
    overlapLoading.value = false;
  }
}

const maxOverlap = computed(() => {
  if (!overlap.value) return 0;
  let m = 0;
  for (const row of overlap.value.matrix) for (const v of row) if (v > m) m = v;
  return m;
});

function overlapIntensity(value: number, max: number): number {
  if (max <= 0 || value === 0) return 0;
  // Sqrt scale so small overlaps (1-2) are still visible against large ones.
  return Math.sqrt(value / max);
}

onMounted(refreshAll);

// App.vue dispatches this after an import or clear so the view re-pulls.
const onDataChanged = () => {
  refreshAll();
  // Invalidate cached facet entity lists so re-opens re-fetch.
  facetEntities.value = {};
};
onMounted(() => window.addEventListener('multitudes:data-changed', onDataChanged));
onUnmounted(() => window.removeEventListener('multitudes:data-changed', onDataChanged));

// Lazy-load a facet's entity list when the user opens it. The badge count
// comes from the facet row (entityCount) so we don't need to load every
// facet's full list up front.
watch(selected, (id) => {
  if (id === 'overlap') refreshOverlap();
  else if (id !== 'unassigned' && id !== 'all-items' && !facetEntities.value[id]) {
    fetchFacetEntities(id);
  }
});

const selectedIsFacet = computed(() => selected.value !== 'unassigned' && selected.value !== 'all-items' && selected.value !== 'overlap');
const selectedIsAllItems = computed(() => selected.value === 'all-items');
const selectedIsOverlap = computed(() => selected.value === 'overlap');
const selectedFacet = computed<Facet | null>(() => {
  if (selected.value === 'unassigned' || selected.value === 'all-items') return null;
  return facets.value.find(f => f.id === selected.value) ?? null;
});
const selectedEntities = computed<Array<Entity | UnassignedEntity>>(() => {
  if (selected.value === 'unassigned') return unassigned.value;
  if (selected.value === 'all-items') return [];
  return facetEntities.value[selected.value] ?? [];
});

// Suggest is only useful when at least one facet is an "anchor" (has a
// bound entity). Without anchors the server returns an empty proposal — see
// the suggest handler. Disable the button and surface the reason inline.
const hasAnchors = computed(() => facets.value.some(f => f.entityCount > 0));
const suggestTitle = computed(() => {
  if (suggesting.value) return 'Working…';
  if (unassigned.value.length === 0) return 'Nothing unassigned to cluster';
  if (!hasAnchors.value) return 'Name a facet and assign at least one entity to it first';
  return 'Propose facets for the unassigned entities';
});

// "Assign to" dropdown state per unassigned entity row
const assignTarget = ref<Record<string, string>>({});

async function handleCreateFacet() {
  const name = newFacetName.value.trim();
  if (!name) return;
  const ids = [...newFacetEntityIds.value];
  const facet = await createFacet(name, ids);
  if (facet) {
    newFacetName.value = '';
    newFacetEntityIds.value = new Set();
    showNewFacetForm.value = false;
    selected.value = facet.id;
  }
}

function toggleNewFacetEntity(id: string) {
  const s = new Set(newFacetEntityIds.value);
  if (s.has(id)) s.delete(id);
  else s.add(id);
  newFacetEntityIds.value = s;
}

async function handleAssignOne(entityId: string) {
  const facetId = assignTarget.value[entityId];
  if (!facetId) {
    showToast('Pick a facet to assign to first', 'error');
    return;
  }
  await assignOne(facetId, entityId);
  assignTarget.value = { ...assignTarget.value, [entityId]: '' };
}

async function handleUnassignOne(entityId: string) {
  if (!selectedFacet.value) return;
  await unassignOne(selectedFacet.value.id, entityId);
}

async function handleRenameEntity(entity: Entity | UnassignedEntity) {
  const next = window.prompt('Rename entity to:', entity.name);
  if (!next || next === entity.name) return;
  await renameEntity(entity.id, next);
}

async function handleRenameFacet(facet: Facet) {
  const next = window.prompt('Rename facet to:', facet.name);
  if (!next || next === facet.name) return;
  await renameFacet(facet.id, next);
}

async function handleDeleteFacet(facet: Facet) {
  if (!window.confirm(`Delete facet "${facet.name}"? Bound entities return to the unassigned pool.`)) return;
  await deleteFacet(facet.id);
  selected.value = 'unassigned';
}

// Per-facet settings panel. Mirrors the server-side schema
// (facets.channels: { "<platform>": "needed"|"unnecessary" }, facets.apps: string[]).
// ponytail: we don't ask the server for knownChannels() on first render — the
// list is small and stable, so inline it in the component.

// Channel click cycles needed → unnecessary → unset.
function cycleChannel(channel: string) {
  if (!selectedFacet.value) return;
  const id = selectedFacet.value.id;
  const cur = selectedFacet.value.channels ?? {};
  const next = { ...cur };
  const v = cur[channel];
  if (v === 'needed') { delete next[channel]; }
  else if (v === 'unnecessary') { next[channel] = 'needed'; }
  else { next[channel] = 'unnecessary'; }
  void setFacetChannels(id, next);
}

function channelClass(channel: string): string {
  const v = selectedFacet.value?.channels?.[channel];
  if (v === 'needed') return 'pill needed';
  if (v === 'unnecessary') return 'pill unnecessary';
  return 'pill off';
}

// Apps editor — single text input; comma + space separated. Local buffer per
// facet so the user can type before pressing Save. Saves a normalised set
// (trim + dedupe + drop empty).
const appsDraft = ref('');
watch(selectedFacet, (f) => {
  if (!f) return;
  appsDraft.value = (f.apps ?? []).join(', ');
}, { immediate: true });

async function saveApps() {
  if (!selectedFacet.value) return;
  const id = selectedFacet.value.id;
  const apps = appsDraft.value.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  const set = [...new Set(apps)];
  await setFacetApps(id, set);
}

async function handleExportFacetJson() {
  if (!selectedFacet.value) return;
  try {
    await exportFacetJson(selectedFacet.value.id);
    showToast('Facet dossier downloaded (JSON)', 'success');
  } catch (e) {
    showToast(`Export failed: ${(e as Error).message}`, 'error');
  }
}

async function handleExportFacetHtml() {
  if (!selectedFacet.value) return;
  try {
    await exportFacetHtml(selectedFacet.value.id);
    showToast('Facet dossier downloaded (HTML)', 'success');
  } catch (e) {
    showToast(`Export failed: ${(e as Error).message}`, 'error');
  }
}

// Kept in sync with server/src/ai/cluster.ts KNOWN_CHANNELS.
// ponytail: small, stable list — copy instead of an extra GET.
const KNOWN_CHANNELS = [
  'instagram', 'linkedin', 'researchgate', 'twitter', 'bluesky',
  'youtube', 'github', 'facebook', 'mastodon', 'tiktok', 'reddit',
];

const unassignedPreview = computed(() => unassigned.value.slice(0, 50));

// Name lookup for the dedupe review panel. Hits the unassigned list (which
// is the population the dedupe pass runs on) and falls back to the short id
// when an entity isn't in our local cache.
function entityName(id: string): string {
  return unassigned.value.find(e => e.id === id)?.name ?? id.slice(0, 8);
}
</script>

<template>
  <div class="facets-view">
    <Transition name="toast">
      <div v-if="toastMessage" class="toast" :class="toastType">{{ toastMessage }}</div>
    </Transition>

    <aside class="facets-sidebar">
      <div class="sidebar-header">
        <h2>Facets</h2>
        <button class="icon-btn" @click="showNewFacetForm = !showNewFacetForm" title="New facet">+</button>
      </div>

      <div v-if="showNewFacetForm" class="new-facet-form">
        <input
          v-model="newFacetName"
          placeholder="Facet name (e.g. Personal)"
          @keyup.enter="handleCreateFacet"
          autofocus
        />
        <div v-if="unassigned.length > 0" class="seed-hint">
          Seed with entities:
          <div class="seed-list">
            <label v-for="e in unassignedPreview" :key="e.id" class="seed-row">
              <input
                type="checkbox"
                :checked="newFacetEntityIds.has(e.id)"
                @change="toggleNewFacetEntity(e.id)"
              />
              <span>{{ e.name }}</span>
            </label>
            <p v-if="unassigned.length > unassignedPreview.length" class="seed-overflow">
              + {{ unassigned.length - unassignedPreview.length }} more — assign those after creating
            </p>
          </div>
        </div>
        <div class="new-facet-actions">
          <button class="btn-secondary" @click="showNewFacetForm = false">Cancel</button>
          <button class="btn-primary" :disabled="!newFacetName.trim()" @click="handleCreateFacet">Create</button>
        </div>
      </div>

      <ul class="facet-list">
        <li
          v-for="f in facets"
          :key="f.id"
          :class="{ selected: selected === f.id }"
          @click="selected = f.id"
        >
          <span class="facet-name">{{ f.name }}</span>
          <span class="facet-count">{{ f.entityCount }}</span>
          <button class="row-action" @click.stop="handleRenameFacet(f)" title="Rename">✎</button>
          <button class="row-action danger" @click.stop="handleDeleteFacet(f)" title="Delete">×</button>
        </li>
        <li v-if="facets.length === 0" class="empty">No facets yet — create one above</li>
      </ul>

      <div class="sidebar-divider" />

      <ul class="facet-list">
        <li
          :class="{ selected: selected === 'unassigned' }"
          @click="selected = 'unassigned'"
        >
          <span class="facet-name">Unassigned</span>
          <span class="facet-count">{{ unassigned.length }}</span>
        </li>
        <li
          :class="{ selected: selected === 'all-items' }"
          @click="selected = 'all-items'"
        >
          <span class="facet-name">All items</span>
        </li>
        <li
          :class="{ selected: selected === 'overlap' }"
          @click="selected = 'overlap'"
        >
          <span class="facet-name">Overlaps</span>
        </li>
      </ul>

      <div class="sidebar-actions">
        <button
          class="btn-suggest"
          :disabled="suggesting || unassigned.length === 0 || !hasAnchors"
          :title="suggestTitle"
          @click="suggest"
        >
          {{ suggesting ? 'Suggesting…' : '✨ Suggest' }}
        </button>
        <p v-if="!hasAnchors && unassigned.length > 0" class="suggest-hint">
          Name a facet and assign an entity to enable suggestions.
        </p>
        <p v-else-if="hasAnchors" class="suggest-hint subtle">
          Suggestions come from the LLM. Set <code>ANTHROPIC_API_KEY</code> in
          <code>server/.env</code> to enable.
        </p>
      </div>
    </aside>

    <main class="facets-main">
      <header class="main-header">
        <h1>
          <template v-if="selectedFacet">{{ selectedFacet.name }}</template>
          <template v-else-if="selectedIsAllItems">All items</template>
          <template v-else-if="selectedIsOverlap">Facet overlaps</template>
          <template v-else>Unassigned</template>
        </h1>
        <span v-if="!selectedIsAllItems && !selectedIsOverlap" class="entity-count">{{ selectedEntities.length }} entities</span>
      </header>

      <section v-if="selectedIsOverlap" class="overlap-panel">
        <p class="muted">
          Shared primaryHost values between two facets' entities. A non-zero
          cell means both facets touch the same online territory — usually a
          hint one of them should be merged into the other.
        </p>
        <div v-if="overlapLoading" class="overlap-status">Loading…</div>
        <div v-else-if="!overlap || overlap.facets.length === 0" class="overlap-status">
          No facets yet.
        </div>
        <div v-else-if="overlap.facets.length < 2" class="overlap-status">
          Need at least two facets to compare.
        </div>
        <div v-else class="overlap-grid-wrap">
          <table class="overlap-grid">
            <thead>
              <tr>
                <th></th>
                <th v-for="f in overlap.facets" :key="f.id" :title="`${f.name} (${f.entityCount} entities)`">
                  {{ f.name }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in overlap.matrix" :key="i">
                <th :title="`${overlap.facets[i]!.name} (${overlap.facets[i]!.entityCount} entities)`">
                  {{ overlap.facets[i]!.name }}
                </th>
                <td
                  v-for="(v, j) in row"
                  :key="j"
                  :class="['overlap-cell', i === j ? 'diag' : '']"
                  :style="i === j ? undefined : { backgroundColor: v === 0 ? 'transparent' : `rgba(220, 38, 38, ${0.15 + 0.85 * overlapIntensity(v, maxOverlap)})` }"
                  :title="`${overlap.facets[i]!.name} × ${overlap.facets[j]!.name}: ${v} shared host${v === 1 ? '' : 's'}`"
                >{{ v > 0 ? v : '' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div v-if="!selectedIsAllItems && suggestions && suggestions.facets.length === 0 && suggestions.dedupe.length === 0" class="suggestions-panel empty-suggestions">
        <header class="suggestions-header">
          <h3>No suggestions</h3>
          <span class="suggestions-meta">LLM unavailable</span>
        </header>
        <p class="empty-suggestions-msg">
          Set <code>ANTHROPIC_API_KEY</code> in <code>server/.env</code> to enable
          LLM-driven suggestions. Without it, you'll need to cluster entities
          into facets by hand.
        </p>
      </div>

      <div v-if="!selectedIsAllItems && suggestions && suggestions.facets.length > 0" class="notice suggestions-panel">
        <header class="suggestions-header">
          <h3>Suggested facets</h3>
          <span class="suggestions-meta">{{ suggestions.source }} · {{ suggestions.facets.length }} groups</span>
        </header>
        <ul class="suggestion-list">
          <li v-for="(s, i) in suggestions.facets" :key="i" class="suggestion-item">
            <div class="suggestion-name">{{ s.name }} <span class="suggestion-count">({{ s.entityIds.length }})</span></div>
            <div v-if="s.rationale" class="suggestion-rationale">{{ s.rationale }}</div>
            <div class="suggestion-entities">
              <span v-for="eid in s.entityIds.slice(0, 5)" :key="eid" class="entity-chip">
                {{ unassigned.find(e => e.id === eid)?.name ?? eid.slice(0, 8) }}
              </span>
              <span v-if="s.entityIds.length > 5" class="entity-chip more">+{{ s.entityIds.length - 5 }} more</span>
            </div>
            <div class="suggestion-actions">
              <button class="btn-secondary" @click="dismissSuggestion(s)">Dismiss</button>
              <button class="btn-primary" @click="acceptSuggestion(s)">Accept</button>
            </div>
          </li>
        </ul>
      </div>

      <div v-if="!selectedIsAllItems && suggestions && suggestions.dedupe.length > 0" class="dedupe-panel">
        <header class="suggestions-header">
          <h3>Duplicates</h3>
          <span class="suggestions-meta">{{ suggestions.dedupe.length }} proposed merge{{ suggestions.dedupe.length === 1 ? '' : 's' }}</span>
        </header>
        <p class="dedupe-explainer">
          Same external thing appearing on different platforms. Accepting
          re-points all items on the absorbed entities to the kept one.
        </p>
        <ul class="dedupe-list">
          <li v-for="(m, i) in suggestions.dedupe" :key="i" class="dedupe-item">
            <div class="dedupe-header">
              <span class="dedupe-keep">{{ entityName(m.keepId) }}</span>
              <span class="dedupe-confidence" :class="`confidence-${m.confidence}`">{{ m.confidence }}</span>
            </div>
            <div class="dedupe-rationale" v-if="m.rationale">{{ m.rationale }}</div>
            <div class="dedupe-mergees">
              <span class="dedupe-arrow">←</span>
              <span v-for="mid in m.mergeIds" :key="mid" class="dedupe-mergee">
                {{ entityName(mid) }}
              </span>
            </div>
            <div class="suggestion-actions">
              <button class="btn-secondary" @click="dismissMerge(m)">Dismiss</button>
              <button class="btn-primary" @click="acceptMerge(m)">Accept merge</button>
            </div>
          </li>
        </ul>
      </div>

      <section v-if="selectedIsFacet && selectedFacet" class="facet-settings">
        <header class="settings-header">
          <h2>Identity settings</h2>
          <div class="settings-header-right">
            <span class="settings-meta">Email + platforms per facet — drive the de-platforming plan</span>
            <button class="btn-secondary btn-small" @click="handleExportFacetJson" title="Download provisioning dossier as JSON">
              Export JSON
            </button>
            <button class="btn-secondary btn-small" @click="handleExportFacetHtml" title="Download printable provisioning checklist">
              Export HTML
            </button>
          </div>
        </header>

        <div class="settings-row">
          <label>Email</label>
          <code class="email-value">{{ selectedFacet.email ?? '— not set —' }}</code>
        </div>

        <div class="settings-row">
          <label>Platforms</label>
          <div class="channel-grid">
            <button
              v-for="ch in KNOWN_CHANNELS"
              :key="ch"
              type="button"
              :class="channelClass(ch)"
              :title="`${ch}: ${selectedFacet.channels?.[ch] ?? 'unset'}`"
              @click="cycleChannel(ch)"
            >{{ ch }}</button>
          </div>
          <p class="settings-hint">
            Click cycles <code>needed</code> → <code>unnecessary</code> → unset. Server-side as
            <code>facets.channels</code> (JSONB).
          </p>
        </div>

        <div class="settings-row">
          <label>Apps</label>
          <textarea
            v-model="appsDraft"
            rows="2"
            placeholder="mastodon, github, … (comma or newline separated)"
            @blur="saveApps"
          />
          <p class="settings-hint">Saved as <code>facets.apps</code> (JSONB string[]). Saves on blur.</p>
        </div>
      </section>

      <div v-if="loading" class="loading">Loading…</div>
      <div v-else-if="error" class="error">Failed to load: {{ error }}</div>
      <div v-else-if="selectedIsAllItems">
        <ItemsTable />
      </div>
      <div v-else-if="selectedEntities.length === 0" class="empty-panel">
        <template v-if="selectedIsFacet">No entities in this facet yet.</template>
        <template v-else>Nothing to cluster — all entities are assigned. 🎉</template>
      </div>
      <table v-else class="entity-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Kind</th>
            <th v-if="!selectedIsFacet">Host</th>
            <th v-if="!selectedIsFacet" style="width: 220px;">Assign to</th>
            <th>Wikidata</th>
            <th style="width: 100px;">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="e in selectedEntities" :key="e.id">
            <td>{{ e.name }}</td>
            <td><span class="kind-pill" :class="e.kind">{{ e.kind }}</span></td>
            <td v-if="!selectedIsFacet">{{ (e as UnassignedEntity).primaryHost ?? '—' }}</td>
            <td v-if="!selectedIsFacet">
              <select v-model="assignTarget[e.id]" @change="handleAssignOne(e.id)">
                <option value="">— pick facet —</option>
                <option v-for="f in facets" :key="f.id" :value="f.id">{{ f.name }}</option>
              </select>
            </td>
            <td>
              <a
                v-if="e.wikidataQid"
                :href="`https://www.wikidata.org/wiki/${e.wikidataQid}`"
                target="_blank"
                rel="noreferrer"
                class="wikidata-qid"
                :title="`Wikidata ${e.wikidataQid}`"
              >{{ e.wikidataQid }} ↗</a>
              <span v-else class="wikidata-empty">—</span>
            </td>
            <td class="row-actions">
              <button class="row-action" @click="handleRenameEntity(e)" title="Rename">✎</button>
              <button v-if="selectedIsFacet" class="row-action danger" @click="handleUnassignOne(e.id)" title="Unassign">↩</button>
            </td>
          </tr>
        </tbody>
      </table>
    </main>
  </div>
</template>

<style scoped>
.facets-view {
  display: flex;
  flex: 1;
  min-height: 0;
}

.toast {
  position: fixed;
  bottom: 24px;
  right: 24px;
  padding: 12px 20px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  z-index: 1000;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
}
/* Both variants: solid semantic background, raised-surface text. Success
   used to take its text from --color-success-bg (the pale tint), which is a
   different colour source for the same control. */
.toast.success { background: var(--color-success); color: var(--color-surface-raised); }
.toast.error { background: var(--color-danger); color: var(--color-surface-raised); }
.toast-enter-active, .toast-leave-active { transition: all 0.3s ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(20px); }

.facets-sidebar {
  width: 280px;
  padding: 16px;
  background: var(--color-surface);
  border-right: 1px solid var(--color-rule);
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}

.sidebar-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.sidebar-header h2 { margin: 0; font-family: 'Georgia', serif; font-weight: 400; color: var(--color-ink); }

.icon-btn {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 1px solid var(--color-rule);
  background: var(--color-surface-raised);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.icon-btn:hover { background: var(--color-rule); }

.new-facet-form {
  background: var(--color-surface-raised);
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.new-facet-form input[type="text"] {
  width: 100%;
  padding: 8px;
  border: 1px solid var(--color-rule);
  border-radius: 4px;
  font-size: 0.875rem;
  box-sizing: border-box;
}
.seed-hint { font-size: 0.75rem; color: var(--color-faint); }
.seed-list {
  max-height: 160px;
  overflow-y: auto;
  border: 1px solid var(--color-rule);
  border-radius: 4px;
  padding: 4px;
  margin-top: 4px;
  background: var(--color-surface);
}
.seed-row { display: flex; align-items: center; gap: 6px; padding: 2px 4px; font-size: 0.8125rem; }
.seed-row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.seed-overflow { color: var(--color-faint); font-size: 0.75rem; padding: 4px; margin: 0; }
.new-facet-actions { display: flex; gap: 6px; justify-content: flex-end; }

.facet-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.facet-list li {
  padding: 8px 10px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.875rem;
}
.facet-list li:hover { background: var(--color-rule); }
.facet-list li.selected { background: var(--color-rule); font-weight: 600; }
.facet-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.facet-count { font-size: 0.75rem; color: var(--color-faint); }
.row-action {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--color-faint);
  padding: 2px 4px;
  font-size: 14px;
  border-radius: 3px;
}
.row-action:hover { background: rgba(0, 0, 0, 0.05); color: var(--color-ink); }
.row-action.danger:hover { background: var(--color-danger); color: var(--color-surface-raised); }
.empty { color: var(--color-faint); font-style: italic; padding: 8px; }

.sidebar-divider {
  height: 1px;
  background: var(--color-rule);
  margin: 4px 0;
}

.sidebar-actions { margin-top: auto; padding-top: 12px; }
.btn-suggest {
  width: 100%;
  padding: 10px 12px;
  background: var(--color-ink);
  color: var(--color-surface-raised);
  border: none;
  border-radius: 6px;
  font-size: 0.875rem;
  cursor: pointer;
  transition: background 0.2s;
}
.btn-suggest:hover:not(:disabled) { background: #333; }
.btn-suggest:disabled { background: #adb5bd; cursor: not-allowed; }
.suggest-hint {
  font-size: 0.75rem;
  color: var(--color-faint);
  margin: 8px 0 0;
  line-height: 1.3;
}
.suggest-hint.subtle { color: #adb5bd; }
.suggest-hint code {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.7rem;
  background: #f1f3f5;
  padding: 0 4px;
  border-radius: 3px;
}

.facets-main {
  flex: 1;
  padding: 24px 32px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.main-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--color-rule);
}
.main-header h1 {
  font-family: 'Georgia', serif;
  font-size: 1.75rem;
  font-weight: 400;
  margin: 0;
  letter-spacing: -0.01em;
}
.entity-count { color: var(--color-faint); font-size: 0.875rem; }

.suggestions-panel {
  /* Visual surface + border + radius + padding now come from the global
     `.notice` class in style.css (was previously a distinct yellow
     palette; consolidated to the canonical orange one). Keep only the
     panel-specific inner-element styles below. */
}
.suggestions-header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; }
.suggestions-header h3 { margin: 0; font-size: 1rem; }
.suggestions-meta { font-size: 0.75rem; color: #975a16; }
.suggestion-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.suggestion-item {
  background: var(--color-surface-raised);
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  padding: 10px 12px;
}
.suggestion-name { font-weight: 600; font-size: 0.9375rem; }
.suggestion-count { font-weight: 400; color: var(--color-faint); }
.suggestion-rationale { font-size: 0.75rem; color: var(--color-faint); margin-top: 2px; }
.suggestion-entities { margin-top: 6px; display: flex; flex-wrap: wrap; gap: 4px; }
.entity-chip {
  font-size: 0.75rem;
  padding: 2px 8px;
  background: var(--color-rule);
  border-radius: 12px;
  color: var(--color-muted);
}
.entity-chip.more { background: transparent; color: var(--color-faint); }
.suggestion-actions { margin-top: 8px; display: flex; gap: 6px; }
.suggestions-panel.empty-suggestions { background: #f1f3f5; border-color: #dee2e6; }
.empty-suggestions-msg { font-size: 0.8125rem; color: var(--color-muted); margin: 4px 0 0; line-height: 1.4; }
.empty-suggestions-msg code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.75rem; background: var(--color-rule); padding: 0 4px; border-radius: 3px; }

.dedupe-panel {
  background: #f0f9ff;
  border: 1px solid #bae6fd;
  border-radius: 8px;
  padding: 12px 16px;
}
.dedupe-explainer { font-size: 0.75rem; color: #475569; margin: 0 0 8px; }
.dedupe-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.dedupe-item {
  background: var(--color-surface-raised);
  border: 1px solid #e0f2fe;
  border-radius: 6px;
  padding: 10px 12px;
}
.dedupe-header { display: flex; align-items: center; gap: 8px; }
.dedupe-keep { font-weight: 600; font-size: 0.9375rem; }
/* Renamed from .dedupe-conf to make the palette duplication with
   .kind-pill deliberate + named. The hex pairs are identical by design
   (per CONSIDERATIONS Q3 decision split-dedupe-rename). */
.dedupe-confidence {
  font-size: 0.6875rem;
  padding: 1px 6px;
  border-radius: 8px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.dedupe-confidence.confidence-high     { background: var(--color-success-bg); color: var(--color-success); }
.dedupe-confidence.confidence-medium   { background: var(--color-warning-bg); color: var(--color-warning); }
.dedupe-confidence.confidence-wikidata { background: #ede9fe; color: #5b21b6; }
.dedupe-rationale { font-size: 0.75rem; color: #475569; margin-top: 2px; }
.dedupe-mergees { margin-top: 6px; display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.dedupe-arrow { color: #94a3b8; font-size: 0.875rem; }
.dedupe-mergee {
  font-size: 0.75rem;
  padding: 2px 8px;
  background: #f1f5f9;
  border-radius: 12px;
  color: #475569;
}

.entity-table {
  width: 100%;
  border-collapse: collapse;
  background: var(--color-surface-raised);
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid var(--color-rule);
}
.entity-table th, .entity-table td {
  text-align: left;
  padding: 8px 12px;
  border-bottom: 1px solid #f1f3f5;
  font-size: 0.875rem;
}
.entity-table th {
  background: var(--color-surface);
  font-weight: 600;
  color: var(--color-muted);
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.entity-table tr:last-child td { border-bottom: none; }

.kind-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 0.75rem;
  background: var(--color-rule);
  color: var(--color-muted);
}
.kind-pill.person { background: var(--color-info-bg); color: var(--color-info); }
.kind-pill.business { background: var(--color-warning-bg); color: var(--color-warning); }
.kind-pill.product { background: var(--color-success-bg); color: var(--color-success); }
.kind-pill.media { background: #fce7f3; color: #9d174d; }

/* Wikidata QID column — monospaced badge linking out to wikidata.org.
   Visible noise per the locked UX decision: the user picks the trade-off
   (transparency over quietness) in the P4 review. */
.wikidata-qid {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.75rem;
  color: var(--color-accent);
  text-decoration: none;
}
.wikidata-qid:hover {
  text-decoration: underline;
}
.wikidata-empty {
  color: var(--color-faint);
  font-size: 0.75rem;
}

.entity-table select {
  width: 100%;
  padding: 4px 6px;
  border: 1px solid var(--color-rule);
  border-radius: 4px;
  font-size: 0.8125rem;
  background: var(--color-surface-raised);
}

.row-actions { display: flex; gap: 4px; }

/* ── Per-facet settings panel (channels + apps) ─────────────────────────── */
.facet-settings {
  background: var(--color-surface-raised);
  border: 1px solid var(--color-rule);
  border-radius: 8px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.settings-header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.settings-header h2 {
  font-family: 'Georgia', serif;
  font-size: 1.05rem;
  font-weight: 400;
  margin: 0;
}
.settings-header-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.settings-meta { font-size: 0.75rem; color: var(--color-faint); }
.btn-small { font-size: 0.75rem; padding: 4px 10px !important; }
.settings-row { display: flex; flex-direction: column; gap: 6px; }
.settings-row > label {
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-faint);
}
.email-value {
  align-self: flex-start;
  padding: 4px 8px;
  background: #f1f3f5;
  border-radius: 4px;
  font-size: 0.8125rem;
  color: var(--color-muted);
}
.channel-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pill {
  font-size: 0.75rem;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--color-rule);
  background: var(--color-surface-raised);
  color: var(--color-muted);
  cursor: pointer;
  font-family: inherit;
  transition: background 0.1s;
}
.pill:hover { background: var(--color-rule); }
.pill.needed { background: var(--color-success-bg); color: var(--color-success); border-color: #bbf7d0; }
.pill.unnecessary { background: #f1f3f5; color: #94a3b8; border-color: #e2e8f0; text-decoration: line-through; }
.settings-hint {
  margin: 4px 0 0;
  font-size: 0.7rem;
  color: #94a3b8;
  line-height: 1.4;
}
.settings-hint code {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.6875rem;
  background: #f1f3f5;
  padding: 1px 4px;
  border-radius: 3px;
}
.settings-row textarea {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--color-rule);
  border-radius: 4px;
  font: inherit;
  font-size: 0.875rem;
  box-sizing: border-box;
  resize: vertical;
}

.loading, .error, .empty-panel {
  text-align: center;
  padding: 48px;
  color: var(--color-faint);
}
.error { color: var(--color-danger); }

.btn-primary {
  padding: 6px 12px;
  background: var(--color-ink);
  color: var(--color-surface-raised);
  border: none;
  border-radius: 4px;
  font-size: 0.8125rem;
  cursor: pointer;
}
.btn-primary:hover:not(:disabled) { background: #333; }
.btn-primary:disabled { background: #adb5bd; cursor: not-allowed; }
.btn-secondary {
  padding: 6px 12px;
  background: var(--color-surface-raised);
  border: 1px solid var(--color-rule);
  border-radius: 4px;
  font-size: 0.8125rem;
  cursor: pointer;
}
.btn-secondary:hover { background: #f1f3f5; }

.overlap-panel { padding: 16px 24px; }
.overlap-panel .muted { color: var(--color-faint); margin: 0 0 16px; max-width: 720px; }
.overlap-status {
  padding: 32px;
  text-align: center;
  color: var(--color-faint);
  background: var(--color-surface);
  border: 1px dashed var(--color-rule);
  border-radius: 8px;
}
.overlap-grid-wrap { overflow-x: auto; }
.overlap-grid {
  border-collapse: collapse;
  font-size: 0.8125rem;
}
.overlap-grid th, .overlap-grid td.overlap-cell {
  padding: 6px 10px;
  border: 1px solid var(--color-rule);
  text-align: center;
  min-width: 56px;
  font-weight: 500;
  background: var(--color-surface-raised);
}
.overlap-grid th {
  background: var(--color-surface);
  color: var(--color-faint);
  text-align: left;
  white-space: nowrap;
  font-weight: 500;
  position: sticky;
  top: 0;
}
.overlap-grid thead th:first-child { left: 0; z-index: 1; }
.overlap-grid tbody th {
  position: sticky;
  left: 0;
  z-index: 1;
}
.overlap-cell.diag { color: var(--color-faint); background: var(--color-surface) !important; }
.overlap-cell:not(.diag) { color: #7f1d1d; }
</style>
