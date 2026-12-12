<script setup>
import { useAttrs } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });
const attrs = useAttrs();
</script>

<template>
  <label
    v-bind="attrs"
    :class="cn('block font-mono text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-muted-foreground', attrs.class)"
  >
    <slot />
  </label>
</template>
