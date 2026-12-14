<script setup>
import { computed, useAttrs } from 'vue';
import { cva } from 'class-variance-authority';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });

const props = defineProps({
  variant: { type: String, default: 'default' },
  size: { type: String, default: 'default' },
  type: { type: String, default: 'button' },
  disabled: Boolean,
  loading: Boolean,
});

const variants = cva(
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-semibold transition-all duration-200 ease-out-quart focus-visible:outline-none disabled:pointer-events-none disabled:opacity-55',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-[0_4px_14px_rgb(37_99_235/0.28)] hover:bg-secondary active:scale-[0.98]',
        accent: 'bg-accent text-accent-foreground shadow-[0_4px_14px_rgb(234_88_12/0.28)] hover:brightness-110 active:scale-[0.98]',
        outline: 'border border-border bg-card text-foreground hover:border-primary/40 hover:bg-primary/5',
        ghost: 'text-muted-foreground hover:bg-muted hover:text-foreground',
        danger: 'bg-destructive text-white shadow-[0_4px_14px_rgb(239_68_68/0.28)] hover:brightness-110 active:scale-[0.98]',
      },
      size: {
        default: 'h-10 px-4 text-sm',
        sm: 'h-8 px-3 text-xs',
        lg: 'h-11 px-5 text-sm',
        icon: 'h-9 w-9',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

const attrs = useAttrs();
const classes = computed(() => cn(variants({ variant: props.variant, size: props.size }), attrs.class));
</script>

<template>
  <button
    v-bind="$attrs"
    :type="type"
    :disabled="disabled || loading"
    :class="classes"
  >
    <slot v-if="!loading" />
    <span v-else class="inline-flex items-center gap-2">
      <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
      处理中
    </span>
  </button>
</template>
