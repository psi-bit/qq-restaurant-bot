<script setup>
import { useAttrs } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });
const attrs = useAttrs();
</script>

<template>
  <div
    v-bind="attrs"
    :class="cn('border border-border bg-card text-card-foreground', attrs.class)"
  >
    <header v-if="$slots.header" class="flex items-center justify-between gap-4 border-b border-border px-5 py-3.5">
      <slot name="header" />
    </header>
    <div class="p-5">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="border-t border-border px-5 py-3.5">
      <slot name="footer" />
    </footer>
  </div>
</template>
