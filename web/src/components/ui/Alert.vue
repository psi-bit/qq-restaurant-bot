<script setup>
import { computed, useAttrs } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });
const props = defineProps({ variant: { type: String, default: 'info' } });
const attrs = useAttrs();

const styles = computed(() => ({
  info: 'border-l-primary bg-muted',
  destructive: 'border-l-destructive bg-destructive/5 text-destructive',
  success: 'border-l-success bg-success/5 text-success',
}[props.variant]));
</script>

<template>
  <div
    v-bind="attrs"
    role="status"
    :class="cn('flex items-start gap-3 border-l-[3px] px-4 py-3 text-sm leading-relaxed', styles, attrs.class)"
  >
    <slot name="icon" />
    <div class="min-w-0 flex-1"><slot /></div>
  </div>
</template>
