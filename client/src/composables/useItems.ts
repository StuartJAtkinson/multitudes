import { ref, computed } from 'vue';
import type { Ref } from 'vue';
import type { Item, Category, UpdateItemInput } from '../types';
import * as api from '../api';

// Toast notification state
const toastMessage = ref<string | null>(null);
const toastType = ref<'success' | 'error'>('success');
const toastTimeout = ref<ReturnType<typeof setTimeout> | null>(null);

/**
 * Show a toast notification
 */
function showToast(message: string, type: 'success' | 'error' = 'success') {
  if (toastTimeout.value) {
    clearTimeout(toastTimeout.value);
  }
  toastMessage.value = message;
  toastType.value = type;
  
  toastTimeout.value = setTimeout(() => {
    toastMessage.value = null;
  }, 3000);
}

/**
 * Composable for managing items with drag-drop categorization
 * Provides optimistic updates with rollback on API failure
 */
export function useItems() {
  const items = ref<Item[]>([]);
  const categories = ref<Category[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);
  
  // Track previous state for rollback
  const previousItemsState = ref<Map<string, Item>>(new Map());

  // Computed: items grouped by category
  const itemsByCategory = computed(() => {
    const grouped: Record<string, Item[]> = { uncategorized: [] };
    
    for (const category of categories.value) {
      grouped[category.id] = [];
    }
    
    for (const item of items.value) {
      if (item.category_id) {
        if (!grouped[item.category_id]) {
          grouped[item.category_id] = [];
        }
        grouped[item.category_id].push(item);
      } else {
        grouped.uncategorized.push(item);
      }
    }
    
    return grouped;
  });

  // Computed: uncategorized items
  const uncategorizedItems = computed(() => {
    return items.value.filter(item => !item.category_id);
  });

  // Save current items state for rollback
  function saveItemsState() {
    previousItemsState.value.clear();
    for (const item of items.value) {
      previousItemsState.value.set(item.id, { ...item });
    }
  }

  // Restore items from previous state (rollback)
  function rollbackItemsState() {
    items.value = Array.from(previousItemsState.value.values());
    previousItemsState.value.clear();
  }

  /**
   * Load items from API
   */
  async function fetchItems(params?: { categoryId?: string; sourceType?: import('../types').SourceType }) {
    loading.value = true;
    error.value = null;
    
    const apiParams: import('../types').ListParams = {};
    if (params?.categoryId) apiParams.categoryId = params.categoryId;
    if (params?.sourceType) apiParams.sourceType = params.sourceType;
    
    const result = await api.getItems(apiParams);
    
    if (result.error) {
      error.value = result.error;
      console.error('[useItems] Failed to fetch items:', result.error);
    } else if (result.data) {
      items.value = result.data;
    }
    
    loading.value = false;
  }

  /**
   * Load categories from API
   */
  async function fetchCategories() {
    const result = await api.getCategories();
    
    if (result.error) {
      console.error('[useItems] Failed to fetch categories:', result.error);
    } else if (result.data) {
      categories.value = result.data;
    }
  }

  /**
   * Update item with optimistic update
   * Rolls back on API failure
   */
  async function updateItemCategory(itemId: string, newCategoryId: string | null): Promise<boolean> {
    // Save current state for potential rollback
    saveItemsState();
    
    // Optimistically update local state
    const itemIndex = items.value.findIndex(i => i.id === itemId);
    if (itemIndex !== -1) {
      items.value[itemIndex] = {
        ...items.value[itemIndex],
        category_id: newCategoryId || undefined,
        updated_at: new Date()
      };
    }
    
    console.log(`[useItems] Optimistically updated item ${itemId} to category ${newCategoryId || 'uncategorized'}`);
    
    // Call API
    const input: UpdateItemInput = {
      categoryId: newCategoryId
    };
    
    const result = await api.updateItem(itemId, input);
    
    if (result.error) {
      // Rollback on failure
      rollbackItemsState();
      console.error(`[useItems] Failed to update item ${itemId}:`, result.error);
      showToast(`Failed to move item: ${result.error}`, 'error');
      return false;
    }
    
    // Success
    if (result.data) {
      items.value[itemIndex] = result.data;
    }
    
    const categoryName = newCategoryId 
      ? categories.value.find(c => c.id === newCategoryId)?.name || 'category'
      : 'Uncategorized';
      
    console.log(`[useItems] Successfully moved item to ${categoryName}`);
    showToast(`Moved to ${categoryName}`, 'success');
    return true;
  }

  /**
   * Handle drag-drop from vuedraggable
   */
  function handleDragEnd(
    event: { oldIndex: number; newIndex: number },
    targetCategoryId: string | null,
    sourceItems: Ref<Item[]>
  ) {
    if (event.oldIndex === undefined || event.newIndex === undefined) return;
    
    const movedItem = sourceItems.value[event.oldIndex];
    if (!movedItem) return;
    
    // If dropped in same position, do nothing
    if (event.oldIndex === event.newIndex && movedItem.category_id === targetCategoryId) return;
    
    // Update category
    updateItemCategory(movedItem.id, targetCategoryId);
  }

  return {
    // State
    items,
    categories,
    loading,
    error,
    toastMessage,
    toastType,
    
    // Computed
    itemsByCategory,
    uncategorizedItems,
    
    // Methods
    fetchItems,
    fetchCategories,
    updateItemCategory,
    handleDragEnd,
    showToast,
  };
}

export type { };
