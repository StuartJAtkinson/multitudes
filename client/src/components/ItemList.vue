<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import type { Item } from '../types';
import ItemCard from './ItemCard.vue';

interface Props {
  items: Item[];
  categoryId?: string | null;
  loading?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  categoryId: undefined,
  loading: false,
});

interface Emits {
  (e: 'item-drop', itemId: string, categoryId: string): void;
  (e: 'item-click', item: Item): void;
}

const emit = defineEmits<Emits>();

// State for drag-drop
const isDragOver = ref(false);
const draggedItemId = ref<string | null>(null);

// Filter items by category if categoryId is provided
const filteredItems = computed(() => {
  if (props.categoryId === undefined || props.categoryId === null || props.categoryId === '') {
    return props.items;
  }
  return props.items.filter(item => item.category_id === props.categoryId);
});

// Computed for uncategorized items when no filter is active
const uncategorizedItems = computed(() => {
  if (props.categoryId) {
    return [];
  }
  return props.items.filter(item => !item.category_id);
});

// Drop zone handlers
function handleDragOver(event: DragEvent) {
  event.preventDefault();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'move';
  }
  isDragOver.value = true;
}

function handleDragLeave() {
  isDragOver.value = false;
}

function handleDrop(event: DragEvent) {
  event.preventDefault();
  isDragOver.value = false;

  if (!event.dataTransfer) return;

  try {
    const data = JSON.parse(event.dataTransfer.getData('application/json'));
    if (data.type === 'item' && data.itemId && props.categoryId) {
      emit('item-drop', data.itemId, props.categoryId);
    }
  } catch (err) {
    console.error('Failed to parse drop data:', err);
  }
}

function handleItemDragStart(_event: DragEvent, item: Item) {
  draggedItemId.value = item.id;
}

function handleItemDragEnd() {
  draggedItemId.value = null;
}

function handleItemClick(item: Item) {
  emit('item-click', item);
}

// Watch for category changes to log
watch(() => props.categoryId, (newVal) => {
  console.log('[ItemList] Category filter changed:', newVal || 'all');
});
</script>

<template>
  <div
    class="item-list-container"
    :class="{ 'drag-over': isDragOver }"
    @dragover="handleDragOver"
    @dragleave="handleDragLeave"
    @drop="handleDrop"
    role="region"
    :aria-label="categoryId ? 'Filtered items' : 'All items'"
  >
    <!-- Loading State -->
    <div v-if="loading" class="loading-state">
      <div class="loading-spinner"></div>
      <p>Loading items...</p>
    </div>

    <!-- Drop Zone Indicator -->
    <div v-else-if="categoryId" class="drop-zone-indicator" :class="{ 'visible': isDragOver }">
      <div class="drop-zone-message">
        <svg xmlns="http://www.w3.org/2000/svg" class="drop-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
        </svg>
        <span>Drop item here</span>
      </div>
    </div>

    <!-- Empty State -->
    <div v-else-if="filteredItems.length === 0" class="empty-state">
      <svg xmlns="http://www.w3.org/2000/svg" class="empty-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
      </svg>
      <h3>No items yet</h3>
      <p>Import bookmarks or add items manually to get started.</p>
    </div>

    <!-- Items List -->
    <div v-else class="items-grid">
      <ItemCard
        v-for="item in filteredItems"
        :key="item.id"
        :item="item"
        :is-dragging="draggedItemId === item.id"
        @click="handleItemClick(item)"
        @dragstart="(e) => handleItemDragStart(e, item)"
        @dragend="handleItemDragEnd"
      />
    </div>

    <!-- Uncategorized Section (when showing all items) -->
    <div v-if="!categoryId && uncategorizedItems.length > 0" class="uncategorized-section">
      <h3 class="section-title">Uncategorized</h3>
      <p class="section-description">Drag these items into categories to organize them</p>
      <div class="items-grid">
        <ItemCard
          v-for="item in uncategorizedItems"
          :key="item.id"
          :item="item"
          :is-dragging="draggedItemId === item.id"
          @click="handleItemClick(item)"
          @dragstart="(e) => handleItemDragStart(e, item)"
          @dragend="handleItemDragEnd"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.item-list-container {
  position: relative;
  min-height: 200px;
  padding: 16px;
  transition: all 0.2s ease;
}

.item-list-container.drag-over {
  background: #eff6ff;
}

.drop-zone-indicator {
  position: absolute;
  inset: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px dashed #93c5fd;
  border-radius: 12px;
  background: #eff6ff;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease;
  z-index: 10;
}

.drop-zone-indicator.visible {
  opacity: 1;
}

.drop-zone-message {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: #2563eb;
  font-weight: 500;
}

.drop-icon {
  width: 32px;
  height: 32px;
}

.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px;
  color: #6b7280;
}

.loading-spinner {
  width: 32px;
  height: 32px;
  border: 3px solid #e5e7eb;
  border-top-color: #2563eb;
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px;
  text-align: center;
}

.empty-icon {
  width: 64px;
  height: 64px;
  color: #d1d5db;
  margin-bottom: 16px;
}

.empty-state h3 {
  font-size: 18px;
  font-weight: 600;
  color: #374151;
  margin: 0 0 8px 0;
}

.empty-state p {
  font-size: 14px;
  color: #6b7280;
  margin: 0;
}

.items-grid {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.uncategorized-section {
  margin-top: 32px;
  padding-top: 24px;
  border-top: 1px dashed #e5e7eb;
}

.section-title {
  font-size: 14px;
  font-weight: 600;
  color: #6b7280;
  margin: 0 0 4px 0;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.section-description {
  font-size: 13px;
  color: #9ca3af;
  margin: 0 0 16px 0;
}
</style>
