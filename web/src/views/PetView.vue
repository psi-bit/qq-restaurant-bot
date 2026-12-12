<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  PawPrint, Sparkles, RefreshCw, CircleAlert, Utensils, ShieldCheck,
  Undo2, Bone, Shield, Coins,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const pet = ref({
  active: false, pet: null,
  food: { remainMs: 0, capMs: 86400000, percent: 0, remainText: '—', capText: '24小时', endText: '—' },
  todayRecovered: 0, records: [], stateAt: null, recordAt: null,
});
const loading = ref(false);
const busy = ref('');
const online = ref(false);
const petIconBroken = ref(false);
const skillIconBroken = ref(false);
// 走运行时路径，避免打包器把静态路径当成模块依赖
const PET_ICON = '/pet/icon.png';
const SKILL_ICON = '/pet/skill.png';

const canOperate = computed(() => online.value && !busy.value);
// 未启用守护时服务端回包没有 pet，退回配置表里可启用的宠物，否则「启用」按钮永远灰色
const petInfo = computed(() => pet.value.pet || (pet.value.available || [])[0] || null);

function fmtNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—';
}

async function load(openPet = false, silent = true) {
  if (loading.value) return;
  loading.value = true;
  const [petRes, resRes] = await Promise.all([
    api('/api/game/pet', { auth: true }),
    api('/api/game/resources', { auth: true }),
  ]);
  loading.value = false;
  if (petRes.status === 200 && petRes.data.ok) {
    const { accountId, ok, message, ...rest } = petRes.data;
    pet.value = { ...pet.value, ...rest };
  } else if (!silent) {
    emit('toast', { message: petRes.data.message || '读取宠物失败', error: true });
  }
  if (resRes.status === 200 && resRes.data.ok) online.value = resRes.data.status === 'online';
  if (openPet && online.value) await post('/api/game/pet/open', {}, '宠物状态已同步', true);
}

async function post(path, body, okText, quiet = false) {
  if (busy.value) return false;
  busy.value = path;
  const { status, data } = await api(path, { method: 'POST', body: body || {}, auth: true });
  busy.value = '';
  if (status === 200 && data.ok) {
    if (data.pet) {
      const { accountId, ok, message, ...rest } = data.pet;
      pet.value = { ...pet.value, ...rest };
    }
    if (!quiet) emit('toast', { message: data.message || okText });
    if (!quiet) await load();
    return true;
  }
  emit('toast', { message: data.message || '操作失败', error: true });
  return false;
}

const feed = () => post('/api/game/pet/feed', {}, '已喂食');
const recall = () => post('/api/game/pet/recall', {}, '已收回宠物');
const deploy = () => {
  if (!petInfo.value) {
    emit('toast', { message: '还没有可启用的宠物', error: true });
    return Promise.resolve(false);
  }
  return post('/api/game/pet/deploy', { petId: petInfo.value.id }, '已启用守护');
};
const refreshRecords = () => post('/api/game/pet/records', {}, '守护记录已刷新');

onMounted(() => load(true, false));
</script>

<template>
  <section class="min-w-0 space-y-3">
    <!-- 宠物详情 -->
    <div class="border border-border bg-card">
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div class="flex items-center gap-2">
          <PawPrint class="h-4 w-4 text-accent" :stroke-width="1.8" />
          <span class="text-sm font-semibold">宠物详情</span>
          <span
            class="border px-1.5 py-px font-mono text-[0.5625rem]"
            :class="pet.active ? 'border-emerald-500/60 text-emerald-600' : 'border-border text-muted-foreground'"
          >{{ pet.active ? '守护中' : '未启用' }}</span>
        </div>
        <div class="flex items-center gap-2">
          <span
            class="flex items-center gap-1 font-mono text-[0.625rem]"
            :class="online ? 'text-muted-foreground' : 'text-destructive'"
          >
            <CircleAlert v-if="!online" class="h-3 w-3" :stroke-width="2" />
            {{ online ? '账号在线' : '账号离线，操作不可用' }}
          </span>
          <Button size="sm" variant="outline" :disabled="loading" @click="load(true, false)">
            <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading ? 'animate-spin' : ''" /> 刷新
          </Button>
        </div>
      </header>

      <div class="grid gap-4 p-4 md:grid-cols-[132px_1fr]">
        <!-- 左：宠物图标 -->
        <div class="flex flex-col items-center gap-2">
          <div class="relative grid aspect-square w-full max-w-[132px] place-items-center overflow-hidden border border-border bg-gradient-to-br from-amber-100/70 via-orange-100/50 to-rose-100/40">
            <img
              v-if="!petIconBroken"
              :src="PET_ICON"
              :alt="petInfo ? petInfo.name : '宠物'"
              class="h-full w-full object-contain"
              @error="petIconBroken = true"
            />
            <span v-else class="font-display text-3xl font-bold text-foreground/40">
              {{ petInfo ? petInfo.name.slice(0, 1) : '宠' }}
            </span>
            <span
              v-if="petInfo && petInfo.rarity"
              class="absolute left-0 top-0 bg-foreground px-1 py-0.5 font-mono text-[0.5rem] font-bold leading-none text-background"
            >{{ petInfo.rarity }}★</span>
          </div>
          <p class="text-center font-display text-sm font-bold">{{ petInfo ? petInfo.name : '还没有宠物' }}</p>
        </div>

        <!-- 右：名字 / 技能 / 猫粮 -->
        <div class="min-w-0 space-y-3">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span class="font-display text-lg font-bold leading-none">{{ petInfo ? petInfo.name : '—' }}</span>
            <span class="font-mono text-[0.625rem] text-muted-foreground">
              拦截概率 <span class="font-bold text-accent">{{ petInfo ? petInfo.guardText : '—' }}</span>
            </span>
          </div>

          <!-- 技能 -->
          <div class="flex items-start gap-2.5 border border-border/70 bg-muted/30 px-3 py-2">
            <div class="grid h-9 w-9 shrink-0 place-items-center overflow-hidden border border-border bg-card">
              <img
                v-if="!skillIconBroken"
                :src="SKILL_ICON"
                alt="技能"
                class="h-full w-full object-contain"
                @error="skillIconBroken = true"
              />
              <ShieldCheck v-else class="h-4 w-4 text-accent" :stroke-width="1.8" />
            </div>
            <div class="min-w-0">
              <p class="flex items-center gap-1 text-[0.8125rem] font-semibold">
                <Sparkles class="h-3 w-3 text-accent" :stroke-width="2" />
                {{ petInfo && petInfo.skill ? petInfo.skill.name : '暂无技能' }}
              </p>
              <p class="mt-0.5 text-[0.6875rem] leading-relaxed text-muted-foreground">
                {{ petInfo && petInfo.skill ? petInfo.skill.desc : '启用宠物后会在这里显示守护技能。' }}
              </p>
            </div>
          </div>

          <!-- 猫粮进度 -->
          <div>
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <span class="flex items-center gap-1 font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
                <Bone class="h-3 w-3" :stroke-width="1.8" /> 猫粮剩余
              </span>
              <span class="font-mono text-[0.625rem] tabular-nums">
                <span class="font-bold text-foreground">{{ pet.food.remainText }}</span>
                <span class="text-muted-foreground"> / {{ pet.food.capText }}</span>
                <span class="ml-2 font-bold text-accent">{{ pet.food.percent }}%</span>
              </span>
            </div>
            <div class="mt-1.5 h-3 w-full overflow-hidden border border-border bg-muted">
              <div
                class="h-full bg-gradient-to-r from-amber-300 via-orange-400 to-rose-400 transition-all duration-500 ease-out-quart"
                :style="{ width: `${Math.max(2, pet.food.percent)}%` }"
              />
            </div>
            <p class="mt-1 font-mono text-[0.5625rem] text-muted-foreground">
              吃空时间 {{ pet.food.endText }}<template v-if="pet.food.low"> · 猫粮偏少，建议喂食</template>
            </p>
          </div>

          <!-- 按钮 -->
          <div class="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              class="border-rose-300 bg-rose-100 text-black hover:border-rose-300 hover:bg-rose-200 hover:text-black"
              :disabled="!canOperate || !pet.active"
              @click="recall"
            >
              <Undo2 class="h-3 w-3" :stroke-width="2" /> 收回
            </Button>
            <Button
              size="sm"
              variant="outline"
              class="border-lime-300 bg-lime-100 text-black hover:border-lime-300 hover:bg-lime-200 hover:text-black"
              :disabled="!canOperate"
              @click="feed"
            >
              <Bone class="h-3 w-3" :stroke-width="2" /> 喂食
            </Button>
            <Button
              size="sm"
              variant="outline"
              class="border-sky-300 bg-sky-100 text-black hover:border-sky-300 hover:bg-sky-200 hover:text-black"
              :disabled="!canOperate || !petInfo || pet.active"
              @click="deploy"
            >
              <Shield class="h-3 w-3" :stroke-width="2" /> 启用
            </Button>
          </div>
        </div>
      </div>
    </div>

    <!-- 守护记录 -->
    <div class="border border-border bg-card">
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div class="flex items-center gap-2">
          <Utensils class="h-4 w-4 text-accent" :stroke-width="1.8" />
          <span class="text-sm font-semibold">守护记录</span>
          <span class="font-mono text-[0.625rem] text-muted-foreground">{{ pet.records.length }} 条</span>
        </div>
        <div class="flex items-center gap-3">
          <span class="flex items-center gap-1 font-mono text-[0.625rem] text-muted-foreground">
            <Coins class="h-3 w-3 text-accent" :stroke-width="1.8" />
            今日帮你追回 <span class="font-bold text-accent tabular-nums">{{ fmtNumber(pet.todayRecovered) }}</span> 金币
          </span>
          <Button size="sm" variant="outline" :disabled="!canOperate" @click="refreshRecords">
            <RefreshCw class="h-3 w-3" :stroke-width="2" /> 刷新记录
          </Button>
        </div>
      </header>

      <div class="grid grid-cols-[1fr_1fr_92px_110px] items-center gap-2 border-b border-border bg-muted/50 px-4 py-2 font-mono text-[0.5625rem] font-bold uppercase tracking-[0.08em] text-muted-foreground">
        <span>访客</span>
        <span>时间</span>
        <span class="text-right">追回金币</span>
        <span class="text-right">结果</span>
      </div>

      <div v-if="!pet.records.length" class="px-4 py-10 text-center text-xs text-muted-foreground">
        还没有守护记录（有好友来蹭饭时才会产生）
      </div>

      <div
        v-for="r in pet.records"
        :key="r.seq || r.atMs"
        class="grid grid-cols-[1fr_1fr_92px_110px] items-center gap-2 border-b border-border/60 px-4 py-2 last:border-b-0 hover:bg-muted/40"
      >
        <div class="flex min-w-0 items-center gap-2">
          <img
            v-if="r.visitorAvatar"
            :src="r.visitorAvatar"
            :alt="r.visitorName"
            class="h-7 w-7 shrink-0 border border-border object-cover"
            referrerpolicy="no-referrer"
            @error="$event.target.style.display = 'none'"
          />
          <span v-else class="grid h-7 w-7 shrink-0 place-items-center border border-border bg-muted font-mono text-[0.5rem] text-muted-foreground">
            {{ (r.visitorName || '?').slice(0, 1) }}
          </span>
          <div class="min-w-0">
            <p class="truncate text-[0.8125rem] font-medium">{{ r.visitorName }}</p>
            <p class="font-mono text-[0.5625rem] text-muted-foreground">Lv.{{ r.visitorLevel || '—' }} · {{ r.daysAgo }}</p>
          </div>
        </div>
        <span class="font-mono text-[0.625rem] tabular-nums text-muted-foreground">{{ r.time }}</span>
        <span class="text-right font-mono text-xs font-bold tabular-nums" :class="r.gold > 0 ? 'text-accent' : 'text-muted-foreground'">
          +{{ fmtNumber(r.gold) }}
        </span>
        <span class="text-right">
          <span
            class="border px-1.5 py-px font-mono text-[0.5625rem]"
            :class="r.success ? 'border-emerald-500/60 text-emerald-600' : 'border-destructive/60 text-destructive'"
          >{{ r.success ? '成功拦下' : '没拦住' }}</span>
        </span>
      </div>
    </div>
  </section>
</template>
