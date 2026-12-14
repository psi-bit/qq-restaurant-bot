<script setup>
import { computed, useAttrs } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });
const props = defineProps({
  variant: { type: String, default: 'default' },
});
const attrs = useAttrs();

/* 胶囊标签：浅色底 + 同色系文字，和参考站的 level-pill / soft-badge 一致 */
const styles = computed(() => ({
  default: 'bg-warning/15 text-[#b45309]',
  quiet: 'bg-muted text-muted-foreground',
  primary: 'bg-primary/10 text-primary',
  success: 'bg-success/15 text-[#047857]',
  destructive: 'bg-destructive/10 text-destructive',
  'role-admin': 'bg-role-admin/20 text-[#a16207]',
  'role-svip': 'bg-role-svip/15 text-[#b45309]',
  'role-vip': 'bg-role-vip/15 text-role-vip',
  'role-user': 'bg-role-user/10 text-role-user',
}[props.variant]));
</script>

<template>
  <span
    v-bind="attrs"
    :class="cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold leading-5', styles, attrs.class)"
  >
    <slot />
  </span>
</template>
