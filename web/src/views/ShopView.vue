<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  Store, Coins, Gem, ChefHat, RefreshCw, CircleAlert, ShoppingBag, CircleCheck, Lock, Sparkles, Crown,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Badge from '../components/ui/Badge.vue';
import Alert from '../components/ui/Alert.vue';
import Modal from '../components/ui/Modal.vue';
import { api } from '../api';

const props = defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const isAdmin = computed(() => props.account?.role === 'admin');

const loading = ref(false);
const refreshing = ref(false);
const error = ref('');
const items = ref([]);
const coupon = ref(null);
const gold = ref(null);
const gourmet = ref({ total: 0, byType: {} });
const updatedAt = ref(null);
const online = ref(false);

const buying = ref(false);
const target = ref(null);
const buyingCount = ref(1);
const brokenIcons = ref({});

function markBroken(shopId) {
  brokenIcons.value = { ...brokenIcons.value, [shopId]: true };
}

function fmtNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('zh-CN');
}

function updatedText() {
  if (!updatedAt.value) return '尚未同步';
  const d = new Date(updatedAt.value);
  if (Number.isNaN(d.getTime())) return '尚未同步';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} 同步`;
}

function apply(data) {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data.items)) items.value = data.items;
  coupon.value = data.coupon ?? coupon.value;
  gold.value = data.gold ?? gold.value;
  if (data.gourmet) gourmet.value = data.gourmet;
  updatedAt.value = data.updatedAt || updatedAt.value;
  online.value = Boolean(data.online);
}

async function load(silent = false) {
  loading.value = true;
  error.value = '';
  const { status, data } = await api('/api/game/shop', { auth: true });
  loading.value = false;
  if (status === 200 && data.ok) {
    apply(data);
    return;
  }
  error.value = data.message || '读取商城数据失败';
  if (!silent) emit('toast', { message: error.value, error: true });
}

async function refresh() {
  if (refreshing.value) return;
  refreshing.value = true;
  const { status, data } = await api('/api/game/shop/refresh', { method: 'POST', body: {}, auth: true });
  refreshing.value = false;
  if (status === 200 && data.ok) {
    apply(data);
    emit('toast', { message: `商城已刷新，共 ${data.total} 个商品` });
    return;
  }
  emit('toast', { message: data.message || '刷新失败', error: true });
}

// 展示所有交付大胃王的商品：含 0 点券的「每日福利」档（免费领取），免费档置顶
const gourmetGoods = computed(() => items.value
  .filter((item) => item.gourmetName)
  .slice()
  .sort((a, b) => (Number(b.free) - Number(a.free)) || ((a.price || 0) - (b.price || 0))));

// 按交付道具 id 区分稀有度，给卡片配色与角标
const RARITY = [
  { id: '990103', tier: '普通', label: '萌新', ring: '#b9c6d8', glow: 'from-slate-300/40 to-slate-100/0', chip: 'bg-slate-200/70 text-slate-600' },
  { id: '990104', tier: '精英', label: '精英', ring: '#8fb4e8', glow: 'from-sky-300/50 to-sky-100/0', chip: 'bg-sky-200/80 text-sky-700' },
  { id: '990105', tier: '王牌', label: '王牌', ring: '#e8b34a', glow: 'from-amber-300/60 to-amber-100/0', chip: 'bg-amber-200/80 text-amber-800' },
];
const rarityOf = (goods) => RARITY.find((r) => r.id === String(goods.itemId)) || RARITY[0];

// 三种大胃王的持有数量（byType 键是名称，这里按 itemId 归类保证顺序稳定）
const GOURMET_TYPES = [
  { itemId: '990103', name: '萌新大胃王' },
  { itemId: '990104', name: '精英大胃王' },
  { itemId: '990105', name: '王牌大胃王' },
];
const gourmetTypes = computed(() => {
  const byType = gourmet.value.byType || {};
  return GOURMET_TYPES.map((t) => ({
    ...t,
    count: Number(byType[t.name]) || 0,
    icon: `/item/${t.itemId}.png`,
  }));
});

/** 剩余可购/可领次数；null 表示服务端没给（视为不限） */
function remainingOf(goods) {
  if (goods.left != null && goods.left !== '') return Number(goods.left);
  // 服务端领完后会省略 left，这里按限购数兜底
  const limit = Number(goods.limitNum) || 0;
  if (limit > 0) return Math.max(0, limit - (Number(goods.bought) || 0));
  return null;
}

function outOfStock(goods) {
  const left = remainingOf(goods);
  return left != null && Number.isFinite(left) && left <= 0;
}

function limitText(goods) {
  const left = remainingOf(goods);
  if (left == null) return '';
  const limit = Number(goods.limitNum) || 1;
  return `限购 ${limit} · 剩余 ${left}`;
}

function canBuy(goods) {
  return !outOfStock(goods) && affordable(goods);
}

function ownedOf(goods) {
  const name = goods.gourmetName;
  return gourmet.value.byType ? (gourmet.value.byType[name] || 0) : 0;
}

function costOf(goods, count = 1) {
  return (goods.price || 0) * count;
}

function affordable(goods) {
  if (goods.free) return true;
  if (coupon.value == null) return true;
  return costOf(goods) <= coupon.value;
}

function openBuy(goods) {
  if (!isAdmin.value) {
    emit('toast', { message: '只有管理员可以购买', error: true });
    return;
  }
  if (outOfStock(goods)) {
    emit('toast', { message: goods.free ? '今日福利已领取，明天再来' : '该商品已达限购', error: true });
    return;
  }
  if (!affordable(goods)) {
    const unit = goods.currencyName || '点券';
    emit('toast', { message: `${unit}不足：需要 ${fmtNumber(costOf(goods))}，当前 ${fmtNumber(coupon.value)}`, error: true });
    return;
  }
  target.value = goods;
  buyingCount.value = 1;
}

const confirmCost = computed(() => (target.value ? costOf(target.value, buyingCount.value) : 0));
const confirmBalance = computed(() => {
  if (coupon.value == null) return null;
  return coupon.value - confirmCost.value;
});

/** 单次可购上限：免费档固定 1；限购商品按剩余次数；不限购且有点券余额时按余额能买的数量封顶 */
const maxBuyCount = computed(() => {
  if (!target.value) return 1;
  if (target.value.free) return 1;
  const left = remainingOf(target.value);
  if (left != null && Number.isFinite(left)) return Math.max(1, Math.floor(left));
  const price = Number(target.value.price) || 0;
  if (price > 0 && coupon.value != null) return Math.max(1, Math.floor(coupon.value / price));
  return 99;
});

function setCount(delta) {
  const next = (Number(buyingCount.value) || 1) + delta;
  buyingCount.value = Math.min(maxBuyCount.value, Math.max(1, next));
}

/** 是否能继续加到目标数量（受余额与限购约束） */
function canAffordCount(count) {
  if (!target.value) return false;
  if (target.value.free) return count <= 1;
  const left = remainingOf(target.value);
  if (left != null && Number.isFinite(left)) return count <= Math.floor(left);
  if (coupon.value == null) return true;
  return costOf(target.value, count) <= coupon.value;
}

async function confirmBuy() {
  if (!target.value || buying.value) return;
  buying.value = true;
  const { status, data } = await api('/api/game/shop/buy', {
    method: 'POST',
    body: { shopId: target.value.shopId, count: buyingCount.value },
    auth: true,
  });
  buying.value = false;
  if (status === 200 && data.ok) {
    apply(data);
    emit('toast', { message: data.message || (target.value && target.value.free ? '领取成功' : '购买成功') });
    target.value = null;
    load(true);
    return;
  }
  emit('toast', { message: data.message || '购买失败', error: true });
  if (data.shop) apply(data.shop);
}

onMounted(() => load(true));
</script>

<template>
  <section class="min-w-0 border border-border bg-card">
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
      <div class="flex items-center gap-2">
        <Store class="h-4 w-4 text-accent" :stroke-width="1.8" />
        <span class="text-sm font-semibold">商城</span>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          大胃王 {{ gourmetGoods.length }} 档 · 已拥有 {{ gourmet.total || 0 }} 个
        </span>
      </div>
      <div class="flex items-center gap-3">
        <span class="font-mono text-[0.625rem] text-muted-foreground">{{ updatedText() }}</span>
        <Button size="sm" variant="ghost" class="px-2 text-[0.6875rem]" :disabled="loading || refreshing" @click="refresh">
          <RefreshCw class="h-3 w-3" :class="refreshing ? 'animate-spin' : ''" /> 刷新商城
        </Button>
      </div>
    </header>

    <div class="border-b border-border bg-gradient-to-r from-primary/10 via-muted/20 to-accent/10 px-5 py-3">
      <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div class="flex items-center gap-2">
          <span class="grid h-8 w-8 place-items-center rounded-lg bg-amber-100/80 text-amber-600">
            <Coins class="h-4.5 w-4.5" :stroke-width="2" />
          </span>
          <div>
            <p class="font-mono text-[0.5625rem] leading-none text-muted-foreground">金币</p>
            <p class="font-display text-lg font-bold leading-tight tabular-nums">{{ fmtNumber(gold) }}</p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <span class="grid h-8 w-8 place-items-center rounded-lg bg-emerald-100/80 text-emerald-600">
            <Gem class="h-4.5 w-4.5" :stroke-width="2" />
          </span>
          <div>
            <p class="font-mono text-[0.5625rem] leading-none text-muted-foreground">点券</p>
            <p class="font-display text-lg font-bold leading-tight tabular-nums">{{ fmtNumber(coupon) }}</p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <span class="grid h-8 w-8 place-items-center rounded-lg bg-orange-100/80 text-orange-600">
            <ChefHat class="h-4.5 w-4.5" :stroke-width="2" />
          </span>
          <div>
            <p class="font-mono text-[0.5625rem] leading-none text-muted-foreground">大胃王</p>
            <div class="mt-0.5 flex items-center gap-2">
              <span
                v-for="t in gourmetTypes"
                :key="t.itemId"
                class="flex items-center gap-1"
                :title="t.name"
              >
                <img :src="t.icon" :alt="t.name" class="h-5 w-5 object-contain" @error="$event.target.style.display='none'" />
                <span class="font-display text-base font-bold leading-none tabular-nums">{{ t.count }}</span>
              </span>
            </div>
          </div>
        </div>
        <Badge v-if="!online" variant="quiet" class="ml-auto">账号离线 · 数据为上次值</Badge>
      </div>
    </div>

    <div v-if="error" class="p-5">
      <Alert variant="destructive">
        <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
        {{ error }}
      </Alert>
    </div>

    <div v-else-if="!gourmetGoods.length" class="flex min-h-[320px] flex-col items-center justify-center px-5 text-center">
      <div class="grid h-16 w-16 place-items-center rounded-lg bg-primary/10">
        <ShoppingBag class="h-7 w-7 text-primary" :stroke-width="1.6" />
      </div>
      <h2 class="mt-5 text-2xl font-extrabold">暂无商品数据</h2>
      <p class="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
        点「刷新商城」让服务端向游戏拉一次商品列表。需要游戏账号处于在线状态。
      </p>
      <Button class="mt-5" size="sm" variant="accent" :disabled="refreshing" @click="refresh">
        <RefreshCw class="h-3.5 w-3.5" /> 刷新商城
      </Button>
    </div>

    <div v-else class="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-3">
      <article
        v-for="goods in gourmetGoods"
        :key="goods.shopId"
        class="group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md"
        :class="{ 'opacity-80': outOfStock(goods) }"
      >
        <!-- 顶部横幅：稀有度色带 + 名称 -->
        <div class="flex items-center justify-between gap-2 px-4 pt-3.5">
          <div class="flex min-w-0 items-center gap-2">
            <span class="truncate font-display text-base font-bold">{{ goods.name }}</span>
            <span class="shrink-0 rounded px-1.5 py-0.5 text-[0.5625rem] font-semibold" :class="rarityOf(goods).chip">
              {{ rarityOf(goods).label }}
            </span>
          </div>
          <div class="flex shrink-0 flex-col items-end gap-1">
            <Badge v-if="goods.free" variant="quiet" class="bg-emerald-100/80 text-emerald-700">每日免费</Badge>
            <Badge v-else-if="goods.originalPrice" variant="quiet">限时折扣</Badge>
          </div>
        </div>

        <!-- 商品图标：稀有度辉光背景 + 大图标 -->
        <div class="relative mx-4 mt-3 flex h-28 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br" :class="rarityOf(goods).glow">
          <div
            class="pointer-events-none absolute inset-0 opacity-[0.12]"
            :style="{ backgroundImage: `radial-gradient(circle at 50% 40%, ${rarityOf(goods).ring} 0, transparent 62%)` }"
          ></div>
          <img
            v-if="goods.icon && !brokenIcons[goods.shopId]"
            :src="goods.icon"
            :alt="goods.name"
            class="relative h-24 w-24 object-contain drop-shadow-md transition-transform duration-300 group-hover:scale-110"
            @error="markBroken(goods.shopId)"
          />
          <ChefHat v-else class="relative h-12 w-12 text-muted-foreground" :stroke-width="1.4" />
          <span
            v-if="outOfStock(goods)"
            class="absolute right-2 top-2 rounded-md bg-muted/90 px-1.5 py-0.5 text-[0.5625rem] font-bold text-muted-foreground"
          >
            {{ goods.free ? '已领取' : '已售罄' }}
          </span>
        </div>

        <!-- 交付信息 -->
        <div class="mt-2.5 flex items-center justify-between gap-2 px-4">
          <p class="font-mono text-[0.625rem] text-muted-foreground">
            交付 {{ goods.gourmetName }} × {{ goods.itemCount || 1 }}
          </p>
          <span class="font-mono text-[0.625rem] text-muted-foreground">已拥有 {{ ownedOf(goods) }}</span>
        </div>

        <!-- 底部：价格 + 购买按钮 -->
        <div class="mt-auto flex items-end justify-between gap-2 px-4 pb-4 pt-3">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <img
                v-if="!goods.free"
                :src="'/dex/currency-3-v2.png'"
                alt="点券"
                class="h-4 w-4 object-contain"
              />
              <span
                class="font-display text-2xl font-extrabold leading-none tabular-nums"
                :class="{ 'text-emerald-600': goods.free }"
              >
                <template v-if="goods.free">免费</template>
                <template v-else>{{ fmtNumber(goods.price) }}</template>
              </span>
              <span v-if="goods.originalPrice" class="text-xs text-muted-foreground line-through">
                {{ fmtNumber(goods.originalPrice) }}
              </span>
            </div>
            <span class="mt-1 block font-mono text-[0.625rem] text-muted-foreground">
              <template v-if="goods.free">每日限 1 次</template>
              <template v-else-if="limitText(goods)">{{ limitText(goods) }}</template>
              <template v-else>{{ goods.currencyName || '点券' }} · 不限购</template>
            </span>
          </div>
          <Button
            size="sm"
            :variant="canBuy(goods) ? 'primary' : 'ghost'"
            class="shrink-0"
            :disabled="!isAdmin || !canBuy(goods) || buying"
            @click="openBuy(goods)"
          >
            <Lock v-if="!isAdmin" class="h-3 w-3" />
            <template v-else-if="outOfStock(goods)">{{ goods.free ? '今日已领' : '已售罄' }}</template>
            <template v-else-if="!affordable(goods)">{{ goods.currencyName || '点券' }}不足</template>
            <template v-else>{{ goods.free ? '领取' : '购买' }}</template>
          </Button>
        </div>

        <!-- 已拥有数量角标 -->
        <div class="absolute left-0 top-0 flex h-1.5 w-full overflow-hidden rounded-t-xl bg-muted/40">
          <div
            class="h-full"
            :style="{ width: `${Math.min(100, (ownedOf(goods) / 3) * 100)}%`, backgroundColor: rarityOf(goods).ring }"
          ></div>
        </div>
      </article>
    </div>

    <!-- 购买确认 -->
    <Modal
      :open="Boolean(target)"
      :title="target && target.free ? '确认领取' : '确认购买'"
      :subtitle="target ? target.name : ''"
      width="max-w-md"
      @close="target = null"
    >
      <div v-if="target" class="space-y-3">
        <div class="flex items-center justify-between border border-border bg-muted/30 px-3 py-2">
          <span class="flex items-center gap-2 text-xs text-muted-foreground">
            <ShoppingBag class="h-3.5 w-3.5" /> 商品
          </span>
          <span class="text-sm font-semibold">{{ target.name }}</span>
        </div>
        <!-- 购买数量 -->
        <div v-if="!target.free" class="flex items-center justify-between gap-3">
          <span class="flex items-center gap-2 text-xs text-muted-foreground">
            <ShoppingBag class="h-3.5 w-3.5" /> 购买数量
          </span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="grid h-7 w-7 place-items-center rounded-md border border-border text-base font-bold leading-none transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="buyingCount <= 1 || buying"
              @click="setCount(-1)"
            >−</button>
            <span class="min-w-[2.5rem] text-center font-display text-base font-bold tabular-nums">{{ buyingCount }}</span>
            <button
              type="button"
              class="grid h-7 w-7 place-items-center rounded-md border border-border text-base font-bold leading-none transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="buyingCount >= maxBuyCount || buying || !canAffordCount(buyingCount + 1)"
              @click="setCount(1)"
            >+</button>
          </div>
        </div>
        <div class="flex items-center justify-between border border-border bg-muted/30 px-3 py-2">
          <span class="flex items-center gap-2 text-xs text-muted-foreground">
            <ChefHat class="h-3.5 w-3.5" /> 交付
          </span>
          <span class="text-sm">{{ target.gourmetName }} × {{ (target.itemCount || 1) * buyingCount }}</span>
        </div>
        <div class="flex items-center justify-between border border-border bg-muted/30 px-3 py-2">
          <span class="flex items-center gap-2 text-xs text-muted-foreground">
            <Gem class="h-3.5 w-3.5" /> 消耗{{ (target && target.currencyName) || '点券' }}
          </span>
          <span class="font-display text-base font-bold tabular-nums">
            <template v-if="target.free">免费</template>
            <template v-else>{{ fmtNumber(confirmCost) }}</template>
          </span>
        </div>
        <div class="flex items-center justify-between px-1">
          <span class="text-xs text-muted-foreground">购买后余额</span>
          <span class="font-mono text-xs tabular-nums">{{ confirmBalance == null ? '—' : fmtNumber(confirmBalance) }}</span>
        </div>
        <p class="text-[0.6875rem] leading-relaxed text-muted-foreground">
          <template v-if="target.free">该操作会通过游戏账号实时领取，免费档每日限 1 次，领完当日不再可领。</template>
          <template v-else>
            该操作会通过游戏账号实时购买，{{ (target && target.currencyName) || '点券' }}将被真实扣除，且不可撤销。
            <template v-if="remainingOf(target) != null">本商品剩余可购 {{ remainingOf(target) }} 件。</template>
          </template>
        </p>
      </div>
      <template #footer>
        <Button variant="ghost" size="sm" :disabled="buying" @click="target = null">取消</Button>
        <Button size="sm" :disabled="buying" @click="confirmBuy">
          <CircleCheck class="h-3.5 w-3.5" />
          {{ buying ? (target && target.free ? '领取中…' : '购买中…') : (target && target.free ? '确认领取' : '确认购买') }}
        </Button>
      </template>
    </Modal>
  </section>
</template>
