<script setup>
import { ref } from 'vue';

const card = ref(null);

function track(event) {
  if (!card.value) return;
  const rect = card.value.getBoundingClientRect();
  card.value.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
  card.value.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
}
</script>

<template>
  <div ref="card" class="group relative overflow-hidden" @mousemove="track">
    <div class="spotlight pointer-events-none absolute inset-0 z-0 opacity-0 transition-opacity duration-500 ease-out-quart group-hover:opacity-100" />
    <div class="relative z-10">
      <slot />
    </div>
  </div>
</template>
