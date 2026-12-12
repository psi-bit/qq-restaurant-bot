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
    class="w-full border-0 border-b bg-transparent px-0 py-2.5 text-base text-foreground outline-none transition-[border-color,box-shadow] duration-200 ease-out-quart placeholder:text-muted-foreground/70 focus:border-primary focus:ring-0"
    :class="[invalid ? 'border-destructive' : 'border-input', attrs.class]"
    @input="emit('update:modelValue', $event.target.value)"
  >
</template>
