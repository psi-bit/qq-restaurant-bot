<script setup>
import { computed, useAttrs } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });
const props = defineProps({
  variant: { type: String, default: 'default' },
});
const attrs = useAttrs();

const styles = computed(() => ({
  default: 'border-ink bg-butter text-ink',
  quiet: 'border-border bg-transparent text-muted-foreground',
  primary: 'border-primary bg-primary text-primary-foreground',
  success: 'border-success bg-success text-white',
  destructive: 'border-destructive bg-destructive text-white',
  'role-admin': 'border-role-admin bg-role-admin text-ink',
  'role-svip': 'border-role-svip bg-role-svip text-ink',
  'role-vip': 'border-role-vip bg-role-vip text-white',
  'role-user': 'border-role-user bg-role-user text-white',
}[props.variant]));
</script>

<template>
  <span
    v-bind="attrs"
    :class="cn('inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[0.6875rem] font-bold leading-5', styles, attrs.class)"
  >
    <slot />
  </span>
</template>
