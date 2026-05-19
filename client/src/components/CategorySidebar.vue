<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import type { Category, CreateCategoryInput } from '../types';
import { getCategories, createCategory } from '../api';

// Props for external control
interface Props {
  selectedId?: string | null;
}

const props = withDefaults(defineProps<Props>(), {
  selectedId: null,
});

// Emits
interface Emits {
  (e: 'select', categoryId: string | null): void;
}

const emit = defineEmits<Emits>();

// State
const categories = ref<Category[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

// New category form state
const newCategoryName = ref('');
const newCategoryParentId = ref<string>('');
const isSubmitting = ref(false);
const submitError = ref<string | null>(null);

// Build hierarchical tree from flat categories list
interface TreeNode {
  category: Category;
  children: TreeNode[];
  depth: number;
}

const categoryTree = computed((): TreeNode[] => {
  const map = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];

  // First pass: create nodes for all categories
  categories.value.forEach(cat => {
    map.set(cat.id, { category: cat, children: [], depth: 0 });
  });

  // Second pass: build tree structure
  categories.value.forEach(cat => {
    const node = map.get(cat.id)!;
    if (cat.parent_id && map.has(cat.parent_id)) {
      const parent = map.get(cat.parent_id)!;
      parent.children.push(node);
      node.depth = parent.depth + 1;
    } else {
      roots.push(node);
    }
  });

  // Sort by name
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => a.category.name.localeCompare(b.category.name));
    nodes.forEach(n => sortNodes(n.children));
  };
  sortNodes(roots);

  return roots;
});

// Flat list for parent selector (excluding current if editing)
const parentOptions = computed(() => {
  return categories.value.map(cat => ({
    id: cat.id,
    name: cat.path || cat.name,
  }));
});

// Fetch categories on mount
onMounted(async () => {
  loading.value = true;
  error.value = null;
  
  const result = await getCategories();
  
  if (result.error) {
    error.value = result.error;
  } else if (result.data) {
    categories.value = result.data;
  }
  loading.value = false;
});

// Create new category
async function handleCreateCategory() {
  if (!newCategoryName.value.trim()) {
    submitError.value = 'Category name is required';
    return;
  }

  isSubmitting.value = true;
  submitError.value = null;

  const input: CreateCategoryInput = {
    name: newCategoryName.value.trim(),
    parentId: newCategoryParentId.value || undefined,
  };

  const result = await createCategory(input);

  if (result.error) {
    submitError.value = result.error;
  } else if (result.data) {
    // Add new category to list
    categories.value.push(result.data);
    // Reset form
    newCategoryName.value = '';
    newCategoryParentId.value = '';
  }

  isSubmitting.value = false;
}

// Handle category click for selection
function handleCategoryClick(categoryId: string | null) {
  emit('select', categoryId);
}

</script>

<template>
  <aside class="category-sidebar">
    <h2>Categories</h2>

    <!-- Loading state -->
    <div v-if="loading" class="loading">
      Loading categories...
    </div>

    <!-- Error state -->
    <div v-else-if="error" class="error">
      {{ error }}
    </div>

    <!-- Category tree -->
    <div v-else class="category-tree">
      <!-- All Items option -->
      <div 
        class="category-item"
        :class="{ selected: props.selectedId === null }"
        @click="handleCategoryClick(null)"
      >
        <span class="category-name">All Items</span>
      </div>
      
      <!-- Category list -->
      <div 
        v-for="node in categoryTree" 
        :key="node.category.id"
        class="category-item"
        :class="{ selected: props.selectedId === node.category.id }"
        :style="{ paddingLeft: `${node.depth * 16 + 8}px` }"
        @click="handleCategoryClick(node.category.id)"
      >
        <span class="category-name">{{ node.category.name }}</span>
        <span class="category-path" v-if="node.category.path !== node.category.name">
          {{ node.category.path }}
        </span>
      </div>
      
      <div v-if="categories.length === 0" class="empty">
        No categories yet
      </div>
    </div>

    <!-- New category form -->
    <form class="new-category-form" @submit.prevent="handleCreateCategory">
      <h3>New Category</h3>
      
      <div class="form-group">
        <label for="categoryName">Name</label>
        <input 
          id="categoryName"
          v-model="newCategoryName"
          type="text"
          placeholder="Category name"
          :disabled="isSubmitting"
        />
      </div>

      <div class="form-group">
        <label for="parentCategory">Parent (optional)</label>
        <select 
          id="parentCategory"
          v-model="newCategoryParentId"
          :disabled="isSubmitting"
        >
          <option value="">None (root)</option>
          <option 
            v-for="opt in parentOptions" 
            :key="opt.id" 
            :value="opt.id"
          >
            {{ opt.name }}
          </option>
        </select>
      </div>

      <div v-if="submitError" class="form-error">
        {{ submitError }}
      </div>

      <button type="submit" :disabled="isSubmitting">
        {{ isSubmitting ? 'Creating...' : 'Create Category' }}
      </button>
    </form>
  </aside>
</template>

<style scoped>
.category-sidebar {
  width: 280px;
  padding: 16px;
  background: #f8f9fa;
  border-right: 1px solid #e9ecef;
  display: flex;
  flex-direction: column;
  gap: 16px;
  height: 100%;
  overflow-y: auto;
}

h2 {
  margin: 0;
  font-size: 1.25rem;
  color: #212529;
}

h3 {
  margin: 0 0 12px 0;
  font-size: 1rem;
  color: #495057;
}

.loading {
  color: #6c757d;
  font-style: italic;
}

.error {
  color: #dc3545;
  padding: 8px;
  background: #f8d7da;
  border-radius: 4px;
}

.category-tree {
  flex: 1;
  overflow-y: auto;
}

.category-item {
  padding: 6px 8px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.category-item:hover {
  background: #e9ecef;
}

.category-item.selected {
  background: #e9ecef;
  font-weight: 600;
}

.category-name {
  font-weight: 500;
  color: #212529;
}

.category-path {
  font-size: 0.75rem;
  color: #6c757d;
}

.empty {
  color: #6c757d;
  font-style: italic;
  text-align: center;
  padding: 16px;
}

.new-category-form {
  border-top: 1px solid #e9ecef;
  padding-top: 16px;
}

.form-group {
  margin-bottom: 12px;
}

.form-group label {
  display: block;
  margin-bottom: 4px;
  font-size: 0.875rem;
  color: #495057;
}

.form-group input,
.form-group select {
  width: 100%;
  padding: 8px;
  border: 1px solid #ced4da;
  border-radius: 4px;
  font-size: 0.875rem;
}

.form-group input:focus,
.form-group select:focus {
  outline: none;
  border-color: #80bdff;
  box-shadow: 0 0 0 2px rgba(0, 123, 255, 0.25);
}

.form-error {
  color: #dc3545;
  font-size: 0.875rem;
  margin-bottom: 8px;
}

button[type="submit"] {
  width: 100%;
  padding: 8px 16px;
  background: #0d6efd;
  color: white;
  border: none;
  border-radius: 4px;
  font-size: 0.875rem;
  cursor: pointer;
  transition: background 0.2s;
}

button[type="submit"]:hover:not(:disabled) {
  background: #0b5ed7;
}

button[type="submit"]:disabled {
  background: #6c757d;
  cursor: not-allowed;
}
</style>
