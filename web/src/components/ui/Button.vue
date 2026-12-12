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
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-semibold transition-all duration-200 ease-out-quart focus-visible:outline-none disabled:pointer-events-none disabled:opacity-55',
  {
    variants: {
      variant: {
        default: 'border border-ink bg-ink text-background shadow-hard hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-hard-lg active:translate-x-0.5 active:translate-y-0.5 active:shadow-none',
        accent: 'border border-ink bg-accent text-accent-foreground shadow-hard hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-hard-lg active:translate-x-0.5 active:translate-y-0.5 active:shadow-none',
        outline: 'border border-ink bg-transparent text-foreground hover:bg-ink hover:text-background',
        ghost: 'border border-transparent text-foreground hover:border-border hover:bg-muted',
      },
      size: {
        default: 'h-11 px-5 text-sm',
        sm: 'h-9 px-3 text-xs',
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
