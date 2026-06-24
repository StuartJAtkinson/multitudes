import { ref } from 'vue';
import type { Ref } from 'vue';

// Module-scoped — one toast for the whole app. The composable returns refs
// to the same state from every call, so useItems and useFacets can both
// trigger toasts and the App-level template renders a single toast.
const toastMessage = ref<string | null>(null);
const toastType = ref<'success' | 'error'>('success');
let toastTimeout: ReturnType<typeof setTimeout> | null = null;

function showToast(message: string, type: 'success' | 'error' = 'success') {
  if (toastTimeout) clearTimeout(toastTimeout);
  toastMessage.value = message;
  toastType.value = type;
  toastTimeout = setTimeout(() => {
    toastMessage.value = null;
  }, 3000);
}

export function useToast(): {
  toastMessage: Ref<string | null>;
  toastType: Ref<'success' | 'error'>;
  showToast: (message: string, type?: 'success' | 'error') => void;
} {
  return { toastMessage, toastType, showToast };
}
