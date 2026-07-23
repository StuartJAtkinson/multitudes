import { ref, computed } from 'vue';
import * as api from '../api';
import type {
  Facet,
  Entity,
  UnassignedEntity,
  ProposedFacet,
  ProposedMerge,
  SuggestResponse,
} from '../types';
import { useToast } from './useToast';

const { toastMessage, toastType, showToast } = useToast();

export function useFacets() {
  const facets = ref<Facet[]>([]);
  const unassigned = ref<UnassignedEntity[]>([]);
  const facetEntities = ref<Record<string, Entity[]>>({});
  const loading = ref(false);
  const error = ref<string | null>(null);

  // Last suggest response — drives the "review suggestions" panel
  const suggestions = ref<SuggestResponse | null>(null);
  const suggesting = ref(false);

  const facetById = computed(() => {
    const m = new Map<string, Facet>();
    for (const f of facets.value) m.set(f.id, f);
    return m;
  });

  async function fetchFacets() {
    loading.value = true;
    error.value = null;
    const r = await api.getFacets();
    if (r.error) {
      error.value = r.error;
      console.error('[useFacets] getFacets failed:', r.error);
    } else if (r.data) {
      facets.value = r.data;
    }
    loading.value = false;
  }

  async function fetchUnassigned() {
    const r = await api.listEntities({ unassigned: true });
    if (r.error) {
      console.error('[useFacets] listEntities(unassigned) failed:', r.error);
    } else if (r.data) {
      unassigned.value = r.data as UnassignedEntity[];
    }
  }

  async function fetchFacetEntities(facetId: string) {
    const r = await api.listEntities({ facetId });
    if (r.error) {
      console.error('[useFacets] listEntities(facetId) failed:', r.error);
    } else if (r.data) {
      facetEntities.value = { ...facetEntities.value, [facetId]: r.data as Entity[] };
    }
  }

  async function refreshAll() {
    await Promise.all([fetchFacets(), fetchUnassigned()]);
  }

  async function createFacet(name: string, entityIds: string[] = []): Promise<Facet | null> {
    const r = await api.createFacet({ name, entityIds });
    if (r.error || !r.data) {
      showToast(`Create failed: ${r.error ?? 'unknown'}`, 'error');
      return null;
    }
    facets.value = [...facets.value, r.data].sort((a, b) => a.name.localeCompare(b.name));
    if (entityIds.length > 0) {
      // Drop those entities from unassigned; eagerly warm the facet's entity list.
      const idSet = new Set(entityIds);
      unassigned.value = unassigned.value.filter(e => !idSet.has(e.id));
      await fetchFacetEntities(r.data.id);
    }
    showToast(`Created facet "${r.data.name}"`, 'success');
    return r.data;
  }

  async function renameFacet(id: string, name: string) {
    const r = await api.updateFacet(id, { name });
    if (r.error || !r.data) {
      showToast(`Rename failed: ${r.error ?? 'unknown'}`, 'error');
      return;
    }
    facets.value = facets.value.map(f => f.id === id ? r.data! : f);
  }

  // PATCH /facets/:id accepts {channels} as a full replacement. Used by the
  // per-facet editor; the local state mirrors the server so toggles don't
  // need a round-trip per click. ponytail: optimization for later — only
  // re-PATCH on Save, not on every toggle.
  async function setFacetChannels(id: string, channels: Record<string, 'needed' | 'unnecessary'>) {
    const r = await api.updateFacet(id, { channels });
    if (r.error || !r.data) {
      showToast(`Channels save failed: ${r.error ?? 'unknown'}`, 'error');
      return;
    }
    facets.value = facets.value.map(f => f.id === id ? r.data! : f);
  }

  async function setFacetApps(id: string, apps: string[]) {
    const r = await api.updateFacet(id, { apps });
    if (r.error || !r.data) {
      showToast(`Apps save failed: ${r.error ?? 'unknown'}`, 'error');
      return;
    }
    facets.value = facets.value.map(f => f.id === id ? r.data! : f);
  }

  async function deleteFacet(id: string) {
    const r = await api.deleteFacet(id);
    if (r.error) {
      showToast(`Delete failed: ${r.error}`, 'error');
      return;
    }
    facets.value = facets.value.filter(f => f.id !== id);
    // Bound entities go back to unassigned via ON DELETE SET NULL — refetch.
    await fetchUnassigned();
    showToast('Facet deleted', 'success');
  }

  async function assignOne(facetId: string, entityId: string) {
    const r = await api.assignEntities(facetId, [entityId]);
    if (r.error || !r.data || r.data.assigned === 0) {
      showToast(`Assign failed: ${r.error ?? 'entity already bound'}`, 'error');
      return;
    }
    // Move the entity from unassigned → facetEntities[facetId]
    const ent = unassigned.value.find(e => e.id === entityId);
    if (ent) {
      unassigned.value = unassigned.value.filter(e => e.id !== entityId);
      const fullEntity: Entity = {
        id: ent.id,
        name: ent.name,
        kind: ent.kind,
        facetId,
        decided: true,
        metadata: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const list = facetEntities.value[facetId] ?? [];
      facetEntities.value = { ...facetEntities.value, [facetId]: [...list, fullEntity] };
    }
  }

  async function unassignOne(facetId: string, entityId: string) {
    const r = await api.unassignEntities(facetId, [entityId]);
    if (r.error) {
      showToast(`Unassign failed: ${r.error}`, 'error');
      return;
    }
    // Drop from facet's list, add back to unassigned (refetch to get fresh host/count).
    const list = facetEntities.value[facetId] ?? [];
    facetEntities.value = { ...facetEntities.value, [facetId]: list.filter(e => e.id !== entityId) };
    await fetchUnassigned();
  }

  async function renameEntity(entityId: string, name: string) {
    const r = await api.renameEntity(entityId, name);
    if (r.error || !r.data) {
      showToast(`Rename failed: ${r.error ?? 'unknown'}`, 'error');
      return;
    }
    // Patch everywhere this entity could appear
    unassigned.value = unassigned.value.map(e => e.id === entityId ? { ...e, name: r.data!.name } : e);
    facetEntities.value = Object.fromEntries(
      Object.entries(facetEntities.value).map(([fid, list]) => [
        fid,
        list.map(e => e.id === entityId ? r.data! : e),
      ])
    );
  }

  async function suggest() {
    suggesting.value = true;
    const r = await api.suggestFacets();
    suggesting.value = false;
    if (r.error || !r.data) {
      showToast(`Suggest failed: ${r.error ?? 'unknown'}`, 'error');
      return;
    }
    suggestions.value = r.data;
    showToast(`Got ${r.data.facets.length} proposed facets (${r.data.source})`, 'success');
  }

  // Accept a suggestion: create the facet, then bind its entityIds. The
  // server's assign endpoint requires facet_id IS NULL rows so we have to
  // create the facet first to learn its id.
  async function acceptSuggestion(s: ProposedFacet): Promise<Facet | null> {
    const facet = await createFacet(s.name, s.entityIds);
    if (facet) {
      // Drop the accepted group from the suggestions list so the user can
      // review the rest without re-running suggest.
      if (suggestions.value) {
        suggestions.value = {
          ...suggestions.value,
          facets: suggestions.value.facets.filter(f => f !== s),
        };
      }
    }
    return facet;
  }

  function dismissSuggestion(s: ProposedFacet) {
    if (!suggestions.value) return;
    suggestions.value = {
      ...suggestions.value,
      facets: suggestions.value.facets.filter(f => f !== s),
      unassigned: [...suggestions.value.unassigned, ...s.entityIds],
    };
  }

  // Apply a dedupe proposal: items on the absorbed entities are re-pointed
  // to the kept one, the absorbed rows are deleted. Drops the merge from
  // the suggestions list so the user can review the rest.
  async function acceptMerge(m: ProposedMerge): Promise<boolean> {
    const r = await api.mergeEntities(m.keepId, m.mergeIds);
    if (r.error || !r.data) {
      showToast(`Merge failed: ${r.error ?? 'unknown'}`, 'error');
      return false;
    }
    if (suggestions.value) {
      suggestions.value = {
        ...suggestions.value,
        dedupe: suggestions.value.dedupe.filter(d => d !== m),
      };
    }
    // Refetch unassigned so the entity table reflects the deletion + any
    // host/count changes from absorbed items re-pointing to the kept row.
    await fetchUnassigned();
    const itemsRepointed = (r.data as { itemsRepointed?: number }).itemsRepointed ?? 0;
    showToast(`Merged ${m.mergeIds.length} ${m.mergeIds.length === 1 ? 'entity' : 'entities'} (${itemsRepointed} items re-pointed)`, 'success');
    return true;
  }

  function dismissMerge(m: ProposedMerge) {
    if (!suggestions.value) return;
    suggestions.value = {
      ...suggestions.value,
      dedupe: suggestions.value.dedupe.filter(d => d !== m),
    };
  }

  return {
    // State
    facets,
    unassigned,
    facetEntities,
    loading,
    error,
    suggestions,
    suggesting,
    toastMessage,
    toastType,

    // Computed
    facetById,

    // Methods
    fetchFacets,
    fetchUnassigned,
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
  };
}
