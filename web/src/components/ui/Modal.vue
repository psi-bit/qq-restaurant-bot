<script setup>
import { watch, onUnmounted } from 'vue';
import { X } from '@lucide/vue';
import { cn } from '../../lib/utils';

const props = defineProps({
  open: Boolean,
  title: { type: String, default: '' },
  subtitle: { type: String, default: '' },
  width: { type: String, default: 'max-w-lg' },
});
const emit = defineEmits(['close']);

function onKey(event) {
  if (event.key === 'Escape' && props.open) emit('close');
}

watch(
  () => props.open,
  (open) => {
    if (open) window.addEventListener('keydown', onKey);
    else window.removeEventListener('keydown', onKey);
  },
);

onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-[#0f172a]/45 backdrop-blur-[6px]" @click="emit('close')" />
        <div
          :class="cn('relative w-full overflow-hidden rounded-lg border border-border bg-card shadow-pop', width)"
          role="dialog"
          aria-modal="true"
        >
          <header class="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div class="min-w-0">
              <h3 class="text-lg font-bold leading-tight">{{ title }}</h3>
              <p v-if="subtitle" class="mt-1 text-xs text-muted-foreground">{{ subtitle }}</p>
            </div>
            <button
              type="button"
              class="-mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="关闭"
              @click="emit('close')"
            >
              <X class="h-4 w-4" />
            </button>
          </header>
          <div class="max-h-[65vh] overflow-y-auto px-5 py-4">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="flex flex-wrap justify-end gap-2 border-t border-border bg-muted/50 px-5 py-3">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.18s cubic-bezier(0.165, 0.84, 0.44, 1);
}
.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}
</style>
