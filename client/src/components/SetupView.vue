<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useSetup } from '../composables/useSetup';
import SetupCard from './SetupCard.vue';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const setup = useSetup();

onMounted(() => {
  if (props.open) void setup.refresh();
});

// Refresh when reopening the modal so config changes from elsewhere show.
watch(() => props.open, (v) => { if (v) void setup.refresh(); });
</script>

<template>
  <Transition name="modal">
    <div v-if="open" class="modal-overlay" @click.self="emit('close')">
      <div class="setup-modal">
        <div class="modal-header">
          <h2>Setup</h2>
          <button class="modal-close" @click="emit('close')">×</button>
        </div>
        <div class="modal-body">
          <p class="setup-intro">
            Connect your sources once — credentials are stored encrypted on this server and reused by every import.
            OAuth sources go through a one-time authorisation; token sources take a personal access token or, for Mastodon, an instance URL + access token.
          </p>
          <div v-if="setup.loading.value" class="loading">Loading…</div>
          <div v-else-if="setup.status.value" class="card-grid">
            <SetupCard
              v-for="source in setup.status.value.sources"
              :key="source.id"
              :source="source"
              @changed="setup.refresh"
            />
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-primary" @click="setup.refresh">Refresh status</button>
          <button @click="emit('close')">Close</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: 24px;
}
.setup-modal {
  background: var(--color-surface);
  border-radius: 12px;
  width: 100%;
  max-width: 920px;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.2);
}
.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 24px;
  border-bottom: 1px solid var(--color-rule);
  background: var(--color-surface-raised);
  border-radius: 12px 12px 0 0;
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
  color: var(--color-faint);
  cursor: pointer;
  padding: 0;
  line-height: 1;
}
.modal-close:hover {
  color: var(--color-ink);
}
.modal-body {
  padding: 20px 24px;
  overflow-y: auto;
}
.setup-intro {
  margin: 0 0 18px 0;
  color: var(--color-muted);
  font-size: 0.9rem;
  line-height: 1.5;
}
.loading {
  color: var(--color-faint);
  font-style: italic;
}
.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 14px;
}
.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 24px;
  border-top: 1px solid var(--color-rule);
  background: var(--color-surface-raised);
  border-radius: 0 0 12px 12px;
}
.modal-footer button {
  padding: 6px 12px;
  border: 1px solid var(--color-rule);
  border-radius: 6px;
  background: var(--color-surface-raised);
  cursor: pointer;
  font-size: 0.875rem;
}
.modal-footer button.btn-primary {
  background: var(--color-ink);
  color: var(--color-surface-raised);
  border-color: var(--color-ink);
}
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.2s ease;
}
.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}
</style>
