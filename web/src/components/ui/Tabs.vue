<script setup>
defineProps({
  modelValue: { type: String, required: true },
  tabs: { type: Array, required: true },
});
defineEmits(['update:modelValue']);
</script>

<template>
  <div class="inline-flex gap-1 rounded-[11px] bg-muted p-1" role="tablist">
    <button
      v-for="tab in tabs"
      :key="tab.value"
      type="button"
      role="tab"
      :aria-selected="String(modelValue === tab.value)"
      class="rounded-[8px] px-4 py-1.5 text-sm font-semibold transition-all duration-200 ease-out-quart"
      :class="modelValue === tab.value
        ? 'bg-card text-foreground shadow-[0_1px_3px_rgb(15_23_42/0.1)]'
        : 'text-muted-foreground hover:text-foreground'"
      @click="$emit('update:modelValue', tab.value)"
    >
      {{ tab.label }}
    </button>
  </div>
</template>
