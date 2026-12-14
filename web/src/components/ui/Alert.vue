<script setup>
import { computed, useAttrs } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });
const props = defineProps({ variant: { type: String, default: 'info' } });
const attrs = useAttrs();

const styles = computed(() => ({
  info: 'border-primary/20 bg-primary/10 text-foreground',
  destructive: 'border-destructive/20 bg-destructive/10 text-destructive',
  success: 'border-success/20 bg-success/10 text-[#047857]',
  warning: 'border-warning/25 bg-warning/10 text-[#92400e]',
}[props.variant]));
</script>

<template>
  <div
    v-bind="attrs"
    role="status"
    :class="cn('flex items-start gap-3 rounded-md border px-4 py-3 text-[13px] leading-relaxed', styles, attrs.class)"
  >
    <slot name="icon" />
    <div class="min-w-0 flex-1"><slot /></div>
  </div>
</template>
