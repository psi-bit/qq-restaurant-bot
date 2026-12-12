<script setup>
import { ref } from 'vue';
import { VueDraggable } from 'vue-draggable-plus';
import { GripVertical, Gamepad2, ScrollText, Bell } from '@lucide/vue';

const modules = ref([
  { id: 'accounts', label: '游戏账号', icon: Gamepad2 },
  { id: 'logs', label: '任务日志', icon: ScrollText },
  { id: 'notify', label: '通知设置', icon: Bell },
]);
</script>

<template>
  <VueDraggable
    v-model="modules"
    :animation="180"
    handle=".drag-handle"
    ghost-class="opacity-40"
    class="space-y-2"
  >
    <div
      v-for="item in modules"
      :key="item.id"
      class="flex items-center gap-3 border border-border bg-card px-3 py-2.5 text-sm transition-colors duration-200 hover:border-primary"
    >
      <GripVertical class="drag-handle h-4 w-4 shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing" />
      <component :is="item.icon" class="h-4 w-4 shrink-0 text-primary" :stroke-width="1.8" />
      <span class="font-medium">{{ item.label }}</span>
      <span class="ml-auto font-mono text-[0.625rem] text-muted-foreground">可拖拽</span>
    </div>
  </VueDraggable>
</template>
