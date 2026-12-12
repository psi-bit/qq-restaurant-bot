<script setup>
defineProps({
  modelValue: { type: String, required: true },
  tabs: { type: Array, required: true },
});
defineEmits(['update:modelValue']);
</script>

<template>
  <div class="flex gap-8 border-b border-border" role="tablist">
    <button
      v-for="tab in tabs"
      :key="tab.value"
      type="button"
      role="tab"
      :aria-selected="String(modelValue === tab.value)"
      class="group relative pb-3.5 text-sm font-semibold tracking-wide transition-colors duration-200 ease-out-quart"
      :class="modelValue === tab.value ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'"
      @click="$emit('update:modelValue', tab.value)"
    >
      {{ tab.label }}
      <span
        class="absolute -bottom-px left-0 h-[3px] bg-accent transition-all duration-300 ease-out-expo"
        :class="modelValue === tab.value ? 'w-full opacity-100' : 'w-0 opacity-0'"
      />
    </button>
  </div>
</template>
