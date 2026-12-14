<script setup>
import { useAttrs } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });
const attrs = useAttrs();
</script>

<template>
  <label
    v-bind="attrs"
    :class="cn('block text-xs font-semibold text-muted-foreground', attrs.class)"
  >
    <slot />
  </label>
</template>
