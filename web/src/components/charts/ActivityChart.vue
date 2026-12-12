<script setup>
import { computed } from 'vue';
import { use } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import VChart from 'vue-echarts';

use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

const option = computed(() => ({
  animationDuration: 700,
  animationEasing: 'cubicOut',
  grid: { left: 8, right: 8, top: 16, bottom: 4, containLabel: true },
  tooltip: {
    trigger: 'axis',
    backgroundColor: 'oklch(25% 0.035 250)',
    borderWidth: 0,
    textStyle: { color: 'oklch(98% 0.01 85)', fontSize: 11 },
  },
  xAxis: {
    type: 'category',
    boundaryGap: false,
    data: ['一', '二', '三', '四', '五', '六', '日'],
    axisLine: { lineStyle: { color: 'oklch(82% 0.018 82)' } },
    axisTick: { show: false },
    axisLabel: { color: 'oklch(47% 0.022 250)', fontSize: 10, fontFamily: 'monospace' },
  },
  yAxis: {
    type: 'value',
    splitLine: { lineStyle: { color: 'oklch(90% 0.01 85)', type: 'dashed' } },
    axisLabel: { color: 'oklch(47% 0.022 250)', fontSize: 10, fontFamily: 'monospace' },
  },
  series: [{
    name: '任务运行',
    type: 'line',
    smooth: 0.35,
    symbol: 'circle',
    symbolSize: 6,
    data: [3, 5, 2, 7, 4, 6, 8],
    lineStyle: { width: 2, color: 'oklch(58% 0.135 245)' },
    itemStyle: { color: 'oklch(62% 0.17 28)', borderColor: 'oklch(98.5% 0.008 85)', borderWidth: 2 },
    areaStyle: {
      color: {
        type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
        colorStops: [
          { offset: 0, color: 'oklch(58% 0.135 245 / 0.22)' },
          { offset: 1, color: 'oklch(58% 0.135 245 / 0)' },
        ],
      },
    },
  }],
}));
</script>

<template>
  <div class="min-w-0 overflow-hidden">
    <VChart :option="option" class="h-40 w-full" autoresize />
  </div>
</template>
