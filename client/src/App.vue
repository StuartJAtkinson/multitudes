<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import CategorySidebar from './components/CategorySidebar.vue';
import ItemList from './components/ItemList.vue';
import { useItems } from './composables/useItems';
import type { Item } from './types';

const {
  items,
  categories,
  loading: itemsLoading,
  error: itemsError,
  toastMessage,
  toastType,
  fetchItems,
  fetchCategories,
  updateItemCategory,
} = useItems();

// UI state
const selectedCategoryId = ref<string | null>(null);
const isInitializing = ref(true);
const initError = ref<string | null>(null);

// Filter items by selected category
const filteredItems = computed(() => {
  if (!selectedCategoryId.value) {
    return items.value;
  }
  return items.value.filter(item => item.category_id === selectedCategoryId.value);
});

// Initialize data on mount
onMounted(async () => {
  console.log('[App] Initializing application...');
  isInitializing.value = true;
  initError.value = null;

  try {
    await Promise.all([
      fetchCategories(),
      fetchItems()
    ]);
    console.log('[App] Data loaded successfully');
    console.log(`[App] Loaded ${items.value.length} items and ${categories.value.length} categories`);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to initialize';
    console.error('[App] Initialization error:', message);
    initError.value = message;
  } finally {
    isInitializing.value = false;
  }
});

// Handle category selection from sidebar
function handleCategorySelect(categoryId: string | null) {
  selectedCategoryId.value = categoryId;
  console.log(`[App] Category selected: ${categoryId || 'all'}`);
}

// Handle item drop into a category
async function handleItemDrop(itemId: string, categoryId: string) {
  console.log(`[App] Item ${itemId} dropped into category ${categoryId}`);
  await updateItemCategory(itemId, categoryId);
}

// Handle item click
function handleItemClick(item: Item) {
  console.log(`[App] Item clicked: ${item.title}`);
  if (item.url) {
    window.open(item.url, '_blank', 'noopener,noreferrer');
  }
}

// Handle retry after error
function handleRetry() {
  window.location.reload();
}

// Export functions
import { exportJson, exportHtml, importGitHub, importChrome } from './api';

async function handleExportJson() {
  console.log('[App] Exporting JSON...');
  try {
    await exportJson();
    console.log('[App] JSON export completed');
  } catch (err) {
    console.error('[App] JSON export failed:', err);
  }
}

async function handleExportHtml() {
  console.log('[App] Exporting HTML...');
  try {
    await exportHtml();
    console.log('[App] HTML export completed');
  } catch (err) {
    console.error('[App] HTML export failed:', err);
  }
}

// Import state
const showImportModal = ref(false);
const importType = ref<'github' | 'chrome' | null>(null);
const githubToken = ref('');
const chromeFile = ref<File | null>(null);
const isImporting = ref(false);

function openImportModal(type: 'github' | 'chrome') {
  importType.value = type;
  showImportModal.value = true;
  githubToken.value = '';
  chromeFile.value = null;
}

function closeImportModal() {
  showImportModal.value = false;
  importType.value = null;
  githubToken.value = '';
  chromeFile.value = null;
}

function handleChromeFileSelect(event: Event) {
  const target = event.target as HTMLInputElement;
  if (target.files && target.files[0]) {
    chromeFile.value = target.files[0];
  }
}

async function handleImport() {
  if (!importType.value) return;
  
  isImporting.value = true;
  
  try {
    if (importType.value === 'github') {
      if (!githubToken.value.trim()) {
        console.error('[App] GitHub token required');
        return;
      }
      console.log('[App] Importing GitHub stars...');
      const result = await importGitHub(githubToken.value);
      if (result.error) {
        console.error('[App] GitHub import failed:', result.error);
      } else if (result.data) {
        console.log('[App] GitHub import completed:', result.data);
      }
    } else if (importType.value === 'chrome') {
      if (!chromeFile.value) {
        console.error('[App] Chrome bookmarks file required');
        return;
      }
      console.log('[App] Importing Chrome bookmarks...');
      const text = await chromeFile.value.text();
      const bookmarks = JSON.parse(text);
      const result = await importChrome(bookmarks);
      if (result.error) {
        console.error('[App] Chrome import failed:', result.error);
      } else if (result.data) {
        console.log('[App] Chrome import completed:', result.data);
      }
      // Refresh items after import
      await fetchItems();
    }
    closeImportModal();
  } catch (err) {
    console.error('[App] Import failed:', err);
  } finally {
    isImporting.value = false;
  }
}
</script>

<template>
  <div class="app-container">
    <!-- Global Toast Notification -->
    <Transition name="toast">
      <div v-if="toastMessage" class="toast" :class="toastType">
        {{ toastMessage }}
      </div>
    </Transition>

    <!-- Initial Loading State -->
    <div v-if="isInitializing" class="init-loading">
      <div class="init-spinner"></div>
      <h1>Data Reclaimer</h1>
      <p>Loading your data...</p>
    </div>

    <!-- Error State -->
    <div v-else-if="initError" class="init-error">
      <div class="error-icon">!</div>
      <h1>Something went wrong</h1>
      <p>{{ initError }}</p>
      <button @click="handleRetry">
        Try Again
      </button>
    </div>

    <!-- Main Application -->
    <div v-else class="app-layout">
      <!-- Sidebar -->
      <CategorySidebar 
        :selected-id="selectedCategoryId"
        @select="handleCategorySelect"
      />

      <!-- Main Content Area -->
      <main class="main-content">
        <header class="content-header">
          <div class="header-title">
            <h1>
              {{ selectedCategoryId 
                ? categories.find(c => c.id === selectedCategoryId)?.name || 'Category'
                : 'All Items' }}
            </h1>
            <span class="item-count">{{ filteredItems.length }} items</span>
          </div>
          
          <!-- Filter indicator -->
          <div v-if="selectedCategoryId" class="filter-indicator">
            <button class="clear-filter" @click="selectedCategoryId = null">
              Show all items
            </button>
          </div>

          <!-- Import buttons -->
          <div class="import-buttons">
            <button class="import-btn" @click="openImportModal('github')" title="Import GitHub Stars">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/>
              </svg>
              Import GitHub
            </button>
            <button class="import-btn" @click="openImportModal('chrome')" title="Import Chrome Bookmarks">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
              </svg>
              Import Chrome
            </button>
          </div>

          <!-- Export buttons -->
          <div class="export-buttons">
            <button class="export-btn" @click="handleExportJson" title="Export as JSON">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
              Export JSON
            </button>
            <button class="export-btn" @click="handleExportHtml" title="Export as HTML Bookmark">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <path d="M12 18v-6"></path>
                <path d="M9 15l3 3 3-3"></path>
              </svg>
              Export HTML
            </button>
          </div>
        </header>

        <!-- Error state for items -->
        <div v-if="itemsError" class="items-error">
          <p>Failed to load items: {{ itemsError }}</p>
          <button @click="fetchItems()">Retry</button>
        </div>

        <!-- Item List -->
        <ItemList
          v-else
          :items="filteredItems"
          :category-id="selectedCategoryId"
          :loading="itemsLoading"
          @item-drop="handleItemDrop"
          @item-click="handleItemClick"
        />
      </main>
    </div>

    <!-- Import Modal -->
    <Transition name="modal">
      <div v-if="showImportModal" class="modal-overlay" @click.self="closeImportModal">
        <div class="modal-content">
          <div class="modal-header">
            <h2>{{ importType === 'github' ? 'Import GitHub Stars' : 'Import Chrome Bookmarks' }}</h2>
            <button class="modal-close" @click="closeImportModal">&times;</button>
          </div>
          
          <div class="modal-body">
            <div v-if="importType === 'github'" class="form-group">
              <label for="github-token">GitHub Personal Access Token</label>
              <input 
                id="github-token"
                v-model="githubToken" 
                type="password" 
                placeholder="ghp_xxxxxxxxxxxx"
              />
              <p class="form-hint">Create a token at GitHub Settings → Developer settings → Personal access tokens</p>
            </div>
            
            <div v-else class="form-group">
              <label for="chrome-file">Chrome Bookmarks JSON File</label>
              <input 
                id="chrome-file"
                type="file" 
                accept=".json"
                @change="handleChromeFileSelect"
              />
              <p class="form-hint">Export bookmarks from Chrome: Bookmarks Manager → Export to JSON</p>
            </div>
          </div>
          
          <div class="modal-footer">
            <button class="btn-secondary" @click="closeImportModal">Cancel</button>
            <button 
              class="btn-primary" 
              @click="handleImport"
              :disabled="isImporting"
            >
              {{ isImporting ? 'Importing...' : 'Import' }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style>
/* Import global styles */
@import './style.css';
</style>

<style scoped>
.app-container {
  min-height: 100vh;
  background: #fafafa;
  color: #1a1a1a;
}

/* Toast Notifications */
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

.toast.success {
  background: #1a1a1a;
  color: #fff;
}

.toast.error {
  background: #dc2626;
  color: #fff;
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

/* Initial Loading */
.init-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  text-align: center;
}

.init-loading h1 {
  font-family: 'Georgia', serif;
  font-size: 2.5rem;
  font-weight: 400;
  letter-spacing: -0.02em;
  margin: 24px 0 8px;
}

.init-loading p {
  color: #666;
  font-size: 14px;
}

.init-spinner {
  width: 40px;
  height: 40px;
  border: 2px solid #e5e5e5;
  border-top-color: #1a1a1a;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

/* Error State */
.init-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  text-align: center;
  padding: 20px;
}

.error-icon {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: #fef2f2;
  color: #dc2626;
  font-size: 24px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 16px;
}

.init-error h1 {
  font-family: 'Georgia', serif;
  font-size: 1.5rem;
  font-weight: 400;
  margin: 0 0 8px;
}

.init-error p {
  color: #666;
  font-size: 14px;
  margin-bottom: 24px;
}

.init-error button {
  padding: 10px 24px;
  background: #1a1a1a;
  color: white;
  border: none;
  border-radius: 6px;
  font-size: 14px;
  cursor: pointer;
  transition: background 0.2s;
}

.init-error button:hover {
  background: #333;
}

/* Main Layout */
.app-layout {
  display: flex;
  min-height: 100vh;
}

/* Main Content */
.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 32px 40px;
  overflow-y: auto;
}

.content-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 32px;
  padding-bottom: 24px;
  border-bottom: 1px solid #e5e5e5;
}

.header-title {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.header-title h1 {
  font-family: 'Georgia', serif;
  font-size: 2rem;
  font-weight: 400;
  letter-spacing: -0.02em;
  margin: 0;
}

.item-count {
  font-size: 14px;
  color: #888;
}

.filter-indicator {
  display: flex;
  align-items: center;
}

.clear-filter {
  padding: 6px 12px;
  background: transparent;
  border: 1px solid #e5e5e5;
  border-radius: 4px;
  font-size: 13px;
  color: #666;
  cursor: pointer;
  transition: all 0.2s;
}

.clear-filter:hover {
  background: #f5f5f5;
  border-color: #ccc;
}

/* Export Buttons */
.export-buttons {
  display: flex;
  gap: 8px;
}

.export-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  background: #fff;
  border: 1px solid #e5e5e5;
  border-radius: 6px;
  font-size: 13px;
  color: #1a1a1a;
  cursor: pointer;
  transition: all 0.2s;
}

.export-btn:hover {
  background: #f5f5f5;
  border-color: #ccc;
}

.export-btn svg {
  flex-shrink: 0;
}

/* Import Buttons */
.import-buttons {
  display: flex;
  gap: 8px;
}

.import-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  background: #1a1a1a;
  border: 1px solid #1a1a1a;
  border-radius: 6px;
  font-size: 13px;
  color: #fff;
  cursor: pointer;
  transition: all 0.2s;
}

.import-btn:hover {
  background: #333;
  border-color: #333;
}

/* Items Error */
.items-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 48px;
  text-align: center;
}

.items-error p {
  color: #dc2626;
  margin-bottom: 16px;
}

.items-error button {
  padding: 8px 16px;
  background: #f5f5f5;
  border: 1px solid #e5e5e5;
  border-radius: 4px;
  cursor: pointer;
}

/* Responsive */
@media (max-width: 768px) {
  .app-layout {
    flex-direction: column;
  }
  
  .main-content {
    padding: 24px 20px;
  }
  
  .header-title h1 {
    font-size: 1.5rem;
  }
}

/* Modal */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.modal-content {
  background: #fff;
  border-radius: 12px;
  width: 100%;
  max-width: 480px;
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.2);
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 24px;
  border-bottom: 1px solid #e5e5e5;
}

.modal-header h2 {
  font-family: 'Georgia', serif;
  font-size: 1.25rem;
  font-weight: 400;
  margin: 0;
}

.modal-close {
  background: none;
  border: none;
  font-size: 24px;
  color: #666;
  cursor: pointer;
  padding: 0;
  line-height: 1;
}

.modal-close:hover {
  color: #1a1a1a;
}

.modal-body {
  padding: 24px;
}

.form-group {
  margin-bottom: 16px;
}

.form-group label {
  display: block;
  font-size: 14px;
  font-weight: 500;
  margin-bottom: 8px;
  color: #1a1a1a;
}

.form-group input[type="password"],
.form-group input[type="text"],
.form-group input[type="file"] {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #e5e5e5;
  border-radius: 6px;
  font-size: 14px;
  box-sizing: border-box;
}

.form-group input:focus {
  outline: none;
  border-color: #1a1a1a;
}

.form-hint {
  font-size: 12px;
  color: #666;
  margin-top: 8px;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  padding: 16px 24px;
  border-top: 1px solid #e5e5e5;
}

.btn-secondary {
  padding: 10px 20px;
  background: #fff;
  border: 1px solid #e5e5e5;
  border-radius: 6px;
  font-size: 14px;
  cursor: pointer;
}

.btn-secondary:hover {
  background: #f5f5f5;
}

.btn-primary {
  padding: 10px 20px;
  background: #1a1a1a;
  border: 1px solid #1a1a1a;
  border-radius: 6px;
  font-size: 14px;
  color: #fff;
  cursor: pointer;
}

.btn-primary:hover {
  background: #333;
}

.btn-primary:disabled {
  background: #999;
  border-color: #999;
  cursor: not-allowed;
}

/* Modal transitions */
.modal-enter-active,
.modal-leave-active {
  transition: all 0.3s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from .modal-content,
.modal-leave-to .modal-content {
  transform: scale(0.95);
}
</style>
