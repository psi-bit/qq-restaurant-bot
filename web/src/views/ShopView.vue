<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  Store, Coins, Gem, ChefHat, RefreshCw, CircleAlert, ShoppingBag, CircleCheck, Lock,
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

    <div class="flex flex-wrap items-center gap-4 border-b border-border bg-muted/20 px-5 py-3">
      <div class="flex items-center gap-2">
        <Coins class="h-4 w-4 text-accent" :stroke-width="1.8" />
        <span class="font-mono text-[0.625rem] text-muted-foreground">金币</span>
        <span class="font-display text-base font-bold tabular-nums">{{ fmtNumber(gold) }}</span>
      </div>
      <div class="h-4 w-px bg-border"></div>
      <div class="flex items-center gap-2">
        <Gem class="h-4 w-4 text-primary" :stroke-width="1.8" />
        <span class="font-mono text-[0.625rem] text-muted-foreground">点券</span>
        <span class="font-display text-base font-bold tabular-nums">{{ fmtNumber(coupon) }}</span>
      </div>
      <div class="h-4 w-px bg-border"></div>
      <div class="flex items-center gap-2">
        <ChefHat class="h-4 w-4 text-primary" :stroke-width="1.8" />
        <span class="font-mono text-[0.625rem] text-muted-foreground">大胃王</span>
        <span class="font-display text-base font-bold tabular-nums">{{ fmtNumber(gourmet.total ?? 0) }}</span>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          <template v-for="(count, name, index) in (gourmet.byType || {})" :key="name">
            <span v-if="index > 0"> · </span>{{ name }} {{ count }}
          </template>
        </span>
      </div>
      <Badge v-if="!online" variant="quiet" class="ml-auto">账号离线 · 数据为上次值</Badge>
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

    <div v-else class="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-3">
      <article
        v-for="goods in gourmetGoods"
        :key="goods.shopId"
        class="flex flex-col border border-border bg-muted/20 p-4 transition-colors hover:bg-muted/40"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <img
                v-if="goods.icon && !brokenIcons[goods.shopId]"
                :src="goods.icon"
                :alt="goods.name"
                class="h-10 w-10 shrink-0 object-contain"
                @error="markBroken(goods.shopId)"
              />
              <ChefHat v-else class="h-4 w-4 shrink-0 text-accent" :stroke-width="1.8" />
              <span class="truncate font-display text-base font-bold">{{ goods.name }}</span>
            </div>
            <p class="mt-1 font-mono text-[0.625rem] text-muted-foreground">
              交付 {{ goods.gourmetName }} × {{ goods.itemCount || 1 }}
            </p>
          </div>
          <div class="flex shrink-0 flex-col items-end gap-1">
            <Badge v-if="goods.free" variant="quiet">每日免费</Badge>
            <Badge variant="quiet">已拥有 {{ ownedOf(goods) }}</Badge>
          </div>
        </div>

        <div class="mt-4 flex items-end justify-between gap-2 border-t border-border/70 pt-3">
          <div>
            <span class="font-mono text-[0.625rem] text-muted-foreground">价格</span>
            <p class="text-xl font-bold leading-none tabular-nums">
              <template v-if="goods.free">免费</template>
              <template v-else>{{ fmtNumber(goods.price) }} <span class="text-xs font-normal text-muted-foreground">{{ goods.currencyName || '点券' }}</span></template>
            </p>
            <span v-if="limitText(goods)" class="mt-1 block font-mono text-[0.625rem] text-muted-foreground">
              {{ limitText(goods) }}
            </span>
          </div>
          <Button
            size="sm"
            :variant="canBuy(goods) ? 'primary' : 'ghost'"
            :disabled="!isAdmin || !canBuy(goods) || buying"
            @click="openBuy(goods)"
          >
            <Lock v-if="!isAdmin" class="h-3 w-3" />
            <template v-else-if="outOfStock(goods)">{{ goods.free ? '今日已领' : '已达限购' }}</template>
            <template v-else-if="!affordable(goods)">{{ goods.currencyName || '点券' }}不足</template>
            <template v-else>{{ goods.free ? '领取' : '购买' }}</template>
          </Button>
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
          <span class="text-sm font-semibold">{{ target.name }} × {{ buyingCount }}</span>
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
          <template v-else>该操作会通过游戏账号实时购买，{{ (target && target.currencyName) || '点券' }}将被真实扣除，且不可撤销。</template>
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
