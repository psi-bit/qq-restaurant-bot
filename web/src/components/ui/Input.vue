<script setup>
import { useAttrs } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ inheritAttrs: false });

defineProps({
  modelValue: { type: String, default: '' },
  type: { type: String, default: 'text' },
  invalid: Boolean,
});
const emit = defineEmits(['update:modelValue']);
const attrs = useAttrs();
</script>

<template>
  <input
    v-bind="attrs"
    :type="type"
    :value="modelValue"
    :aria-invalid="invalid || undefined"
    class="h-10 w-full rounded-[9px] border bg-card px-3 text-sm text-foreground outline-none transition-[border-color,box-shadow] duration-200 ease-out-quart placeholder:text-muted-foreground/70 focus:border-primary focus:shadow-[0_0_0_3px_rgb(59_130_246/0.16)]"
    :class="[invalid ? 'border-destructive' : 'border-input', attrs.class]"
    @input="emit('update:modelValue', $event.target.value)"
  >
</template>
