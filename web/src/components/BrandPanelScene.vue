<script setup>
const awning = {
  background: 'repeating-linear-gradient(90deg, oklch(62% 0.17 28) 0 26px, oklch(90% 0.075 85) 26px 52px)',
};
const sky = {
  background: 'linear-gradient(180deg, oklch(45% 0.07 245), oklch(33% 0.05 245))',
};
</script>

<template>
  <div class="relative mt-9 h-[196px] overflow-hidden border border-background/20" :style="sky" aria-hidden="true">
    <div class="absolute inset-x-0 top-0 h-11" :style="awning" />
    <div class="absolute left-1/2 top-11 h-10 w-0.5 bg-background/50" />
    <div class="absolute left-[calc(50%-20px)] top-[84px] h-5 w-10 rounded-t-full bg-butter shadow-[0_8px_24px_oklch(90%_0.075_85_/_0.25)]" />
    <div class="absolute inset-x-[12%] top-[96px] h-[66px] border-2 border-butter/40 bg-butter/5" />
    <div class="absolute left-6 top-[108px] -rotate-6 border border-butter bg-ink px-2 py-1 font-display text-sm text-butter">今日营业</div>
    <div class="absolute inset-x-0 bottom-0 h-8 border-t-[3px] border-accent bg-butter" />
    <div class="absolute bottom-6 left-[32%] h-3 w-11 rounded-full border border-ink bg-card" />
    <div class="absolute bottom-9 right-[29%] h-2.5 w-9 rounded-full border border-ink bg-card" />
  </div>
</template>
