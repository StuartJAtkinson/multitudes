<script setup lang="ts">
import type { Item, SourceType } from '../types';

interface Props {
  item: Item;
  isDragging?: boolean;
  isDropTarget?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  isDragging: false,
  isDropTarget: false,
});

interface Emits {
  (e: 'dragstart', event: DragEvent): void;
  (e: 'dragend', event: DragEvent): void;
}

const emit = defineEmits<Emits>();

// Color mapping for source types
const sourceTypeColors: Record<SourceType, { bg: string; text: string; label: string }> = {
  chrome_bookmark: { bg: 'bg-blue-100', text: 'text-blue-800', label: 'Chrome' },
  github_star: { bg: 'bg-green-100', text: 'text-green-800', label: 'GitHub' },
  bluesky_follow: { bg: 'bg-purple-100', text: 'text-purple-800', label: 'Bluesky' },
  youtube_subscription: { bg: 'bg-red-100', text: 'text-red-800', label: 'YouTube' },
  facebook_like: { bg: 'bg-indigo-100', text: 'text-indigo-800', label: 'Facebook' },
  manual: { bg: 'bg-gray-100', text: 'text-gray-800', label: 'Manual' },
};

function getSourceTypeInfo(sourceType: SourceType) {
  return sourceTypeColors[sourceType] || sourceTypeColors.manual;
}

function handleDragStart(event: DragEvent) {
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/json', JSON.stringify({
      itemId: props.item.id,
      type: 'item'
    }));
  }
  emit('dragstart', event);
}

function handleDragEnd(event: DragEvent) {
  emit('dragend', event);
}

function formatDate(date: Date | string): string {
  const d = new Date(date);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}
</script>

<template>
  <div
    class="item-card"
    :class="{
      'opacity-50': isDragging,
      'ring-2 ring-blue-400 ring-offset-2 bg-blue-50': isDropTarget
    }"
    draggable="true"
    @dragstart="handleDragStart"
    @dragend="handleDragEnd"
    role="article"
    :aria-label="`Item: ${item.title}`"
  >
    <div class="item-header">
      <h3 class="item-title">{{ item.title }}</h3>
      <span
        class="source-badge"
        :class="[getSourceTypeInfo(item.sourceType).bg, getSourceTypeInfo(item.sourceType).text]"
      >
        {{ getSourceTypeInfo(item.sourceType).label }}
      </span>
    </div>

    <a
      v-if="item.url"
      :href="item.url"
      class="item-url"
      target="_blank"
      rel="noopener noreferrer"
      :aria-label="`Open ${item.title} in new tab`"
    >
      {{ item.url }}
    </a>

    <p v-if="item.description" class="item-description">
      {{ item.description }}
    </p>

    <div class="item-meta">
      <span class="item-date">Added {{ formatDate(item.created_at) }}</span>
    </div>
  </div>
</template>

<style scoped>
.item-card {
  background: white;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 16px;
  transition: all 0.2s ease;
  cursor: grab;
}

.item-card:hover {
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
  border-color: #d1d5db;
}

.item-card:active {
  cursor: grabbing;
}

.item-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.item-title {
  font-size: 16px;
  font-weight: 600;
  color: #111827;
  margin: 0;
  line-height: 1.4;
}

.source-badge {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 9999px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.item-url {
  display: block;
  font-size: 13px;
  color: #6b7280;
  text-decoration: none;
  margin-bottom: 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-url:hover {
  color: #2563eb;
  text-decoration: underline;
}

.item-description {
  font-size: 14px;
  color: #4b5563;
  margin: 0 0 12px 0;
  line-height: 1.5;
}

.item-meta {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.item-date {
  font-size: 12px;
  color: #9ca3af;
}
</style>
