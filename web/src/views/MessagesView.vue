<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  Mail, Megaphone, RefreshCw, CircleAlert, Trash2, Gift, ChevronDown, ChevronUp, Inbox,
  ChefHat, ChevronRight, BellRing, Stamp, Sparkles,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const TABS = [
  { id: 'mail', label: '邮件', icon: Mail },
  { id: 'notice', label: '系统公告', icon: Megaphone },
];

const tab = ref('mail');
const online = ref(false);
const loading = ref(false);
const busy = ref('');
const mails = ref([]);
const mailsAt = ref(null);
const notices = ref([]);
const noticesAt = ref(null);
const openNotices = ref({});
/** 展开的邮件（阅读态） */
const openMails = ref({});

const mailCount = computed(() => mails.value.length);
const unreadCount = computed(() => mails.value.filter((m) => m.unread).length);
const canOperate = computed(() => online.value && !busy.value);

function fmtTime(raw) {
  const n = Number(raw);
  if (!n) return '—';
  const ms = n < 1e12 ? n * 1000 : n;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 奖励字段 {type,id,count} 语义未在抓包中明示，按原始值显示 */
function attachText(a) {
  if (!a) return '';
  const parts = [];
  if (a.count != null) parts.push(`×${a.count}`);
  if (a.type != null || a.id != null) parts.push(`(类型 ${a.type} / 编号 ${a.id})`);
  return parts.join(' ');
}

/** 公告正文是游戏下发的 HTML，展示前清掉脚本、事件属性和 javascript: 链接 */
function sanitizeHtml(html) {
  const raw = String(html || '');
  if (!raw) return '';
  if (typeof DOMParser === 'undefined') return raw.replace(/<[^>]*>/g, '');
  try {
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    doc.querySelectorAll('script, style, iframe, object, embed, link, meta, base').forEach((el) => el.remove());
    doc.querySelectorAll('*').forEach((el) => {
      [...el.attributes].forEach((attr) => {
        const name = attr.name.toLowerCase();
        const value = String(attr.value || '').trim().toLowerCase();
        if (name.startsWith('on') || (name === 'href' && /^(javascript|data|vbscript):/.test(value))) {
          el.removeAttribute(attr.name);
        }
      });
    });
    return doc.body ? doc.body.innerHTML : '';
  } catch {
    return raw.replace(/<[^>]*>/g, '');
  }
}

async function load(silent = true) {
  if (loading.value) return;
  loading.value = true;
  const [mailRes, noticeRes, resRes] = await Promise.all([
    api('/api/game/mail', { auth: true }),
    api('/api/game/notice', { auth: true }),
    api('/api/game/resources', { auth: true }),
  ]);
  loading.value = false;
  if (mailRes.status === 200 && mailRes.data.ok) {
    mails.value = mailRes.data.mails || [];
    mailsAt.value = mailRes.data.mailsAt || null;
  } else if (!silent) {
    emit('toast', { message: mailRes.data.message || '读取邮件失败', error: true });
  }
  if (noticeRes.status === 200 && noticeRes.data.ok) {
    notices.value = noticeRes.data.notices || [];
    noticesAt.value = noticeRes.data.noticesAt || null;
  }
  if (resRes.status === 200 && resRes.data.ok) online.value = resRes.data.status === 'online';
}

async function post(path, body, okText) {
  if (busy.value) return false;
  busy.value = path;
  const { status, data } = await api(path, { method: 'POST', body: body || {}, auth: true });
  busy.value = '';
  if (status === 200 && data.ok) {
    if (Array.isArray(data.mails)) mails.value = data.mails;
    if (Array.isArray(data.notices)) notices.value = data.notices;
    if (data.mailsAt) mailsAt.value = data.mailsAt;
    if (data.noticesAt) noticesAt.value = data.noticesAt;
    emit('toast', { message: data.message || okText });
    return true;
  }
  emit('toast', { message: data.message || '操作失败', error: true });
  return false;
}

const refreshMail = () => post('/api/game/mail/refresh', {}, '邮件已同步');
const refreshNotice = () => post('/api/game/notice/refresh', {}, '公告已同步');
const drawAttach = (m) => post('/api/game/mail/draw', { mailId: m.mailId }, `已领取「${m.title}」的附件`);
const deleteMail = (m) => post('/api/game/mail/delete', { mailId: m.mailId }, `已删除「${m.title}」`);

function toggleNotice(n) {
  openNotices.value = { ...openNotices.value, [n.noticeId]: !openNotices.value[n.noticeId] };
}

function toggleMail(m) {
  openMails.value = { ...openMails.value, [m.mailId]: !openMails.value[m.mailId] };
}

async function switchTab(id) {
  tab.value = id;
  if (!online.value) return;
  if (id === 'mail' && !mails.value.length) await refreshMail();
  if (id === 'notice' && !notices.value.length) await refreshNotice();
}

async function refreshCurrent() {
  if (tab.value === 'mail') return canOperate.value ? refreshMail() : load(false);
  return canOperate.value ? refreshNotice() : load(false);
}

onMounted(async () => {
  await load(false);
  // 缓存为空且账号在线时，进页面自动向游戏拉一次
  if (!online.value) return;
  if (!mails.value.length) refreshMail().catch(() => {});
  if (!notices.value.length) refreshNotice().catch(() => {});
});
</script>

<template>
  <section class="min-w-0 space-y-3">
    <!-- 顶部暖黄横幅 + 页签 -->
    <header class="mail-hero relative overflow-hidden rounded-xl border border-amber-300/80 px-4 py-4 sm:px-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/80 text-amber-600 ring-1 ring-amber-200">
            <ChefHat class="h-5 w-5" :stroke-width="1.9" />
          </span>
          <div class="min-w-0">
            <h2 class="text-sm font-bold leading-tight text-amber-950">邮件</h2>
            <p class="mt-0.5 truncate text-[0.6875rem] text-amber-900/70">系统公告 · 游戏邮件</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <span
            class="flex items-center gap-1 rounded-full bg-white/75 px-2 py-0.5 font-mono text-[0.625rem]"
            :class="online ? 'text-amber-900/80' : 'text-rose-600'"
          >
            <CircleAlert v-if="!online" class="h-3 w-3" :stroke-width="2" />
            {{ online ? '账号在线' : '账号离线，仅显示缓存' }}
          </span>
          <span v-if="tab === 'mail'" class="flex items-center gap-1 rounded-full bg-white/75 px-2 py-0.5 font-mono text-[0.625rem] text-amber-900/80">
            <BellRing class="h-3 w-3" :stroke-width="2" />
            未读 {{ unreadCount }}
          </span>
          <Button size="sm" variant="outline" class="!border-amber-300 !bg-white/70 hover:!bg-white" :disabled="loading || Boolean(busy)" @click="refreshCurrent">
            <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading || busy ? 'animate-spin' : ''" /> 刷新
          </Button>
        </div>
      </div>

      <!-- 页签切换：系统公告 / 邮件 -->
      <div class="mt-3 flex gap-2 rounded-xl border border-amber-200/70 bg-white/60 p-1.5 backdrop-blur">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all"
          :class="tab === t.id
            ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-[0_2px_10px_rgb(245_158_11/0.35)]'
            : 'text-amber-900/60 hover:bg-white/70'"
          @click="switchTab(t.id)"
        >
          <component :is="t.icon" class="h-3.5 w-3.5" :stroke-width="2.2" />
          {{ t.label }}
          <span class="font-mono text-[0.625rem]" :class="tab === t.id ? 'text-white/80' : 'text-amber-900/50'">
            {{ t.id === 'mail' ? mailCount : notices.length }}
          </span>
        </button>
      </div>
    </header>

    <!-- 邮件 -->
    <template v-if="tab === 'mail'">
      <div v-if="!mails.length" class="flex flex-col items-center gap-2.5 rounded-xl border border-amber-200/70 bg-[#faf3e3] px-4 py-14 text-center">
        <span class="grid h-16 w-16 place-items-center rounded-full bg-amber-100/80 text-amber-400">
          <Mail class="h-8 w-8" :stroke-width="1.4" />
        </span>
        <p class="text-sm font-bold text-amber-900/80">暂无邮件</p>
        <p class="max-w-md text-xs leading-relaxed text-amber-900/55">
          {{ online ? '可以在线刷新邮箱；当前没有未读或未删除的邮件。' : '账号离线时只能查看缓存，启动账号后点刷新。' }}
        </p>
      </div>

      <div v-else class="space-y-2">
        <p v-if="mailsAt" class="px-1 font-mono text-[0.625rem] text-muted-foreground">上次同步 {{ fmtTime(mailsAt) }} · 未读 {{ unreadCount }} 封</p>
        <article
          v-for="m in mails"
          :key="m.mailId"
          class="overflow-hidden rounded-xl border border-amber-200/70 bg-white transition-shadow hover:shadow-[0_4px_16px_rgb(245_158_11/0.12)]"
        >
          <button
            type="button"
            class="flex w-full items-center gap-3 px-3.5 py-3 text-left"
            @click="toggleMail(m)"
          >
            <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-amber-100 to-orange-100 text-amber-600 ring-1 ring-amber-200">
              <Stamp class="h-5 w-5" :stroke-width="1.7" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span v-if="m.unread" class="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
                <h3 class="truncate text-sm font-bold" :class="m.unread ? 'text-amber-950' : 'text-amber-900/60'">{{ m.title || '（无标题）' }}</h3>
                <span v-if="m.unread" class="shrink-0 rounded-full bg-rose-100 px-1.5 py-px text-[0.5625rem] font-semibold text-rose-600">未读</span>
                <span v-if="m.attachments && m.attachments.length" class="shrink-0 rounded-full bg-emerald-100 px-1.5 py-px text-[0.5625rem] font-semibold text-emerald-600">附件</span>
              </div>
              <p class="mt-0.5 truncate font-mono text-[0.625rem] text-amber-900/50">
                发送 {{ fmtTime(m.sentAt) }}<template v-if="m.expireAt"> · 过期 {{ fmtTime(m.expireAt) }}</template>
              </p>
            </div>
            <ChevronRight
              class="h-4 w-4 shrink-0 text-amber-400 transition-transform"
              :class="openMails[m.mailId] ? 'rotate-90' : ''"
              :stroke-width="2"
            />
          </button>

          <!-- 展开正文 -->
          <div v-if="openMails[m.mailId]" class="border-t border-amber-100 px-3.5 py-3">
            <p class="whitespace-pre-wrap break-words text-xs leading-relaxed text-amber-950/85">{{ m.body || '（无正文）' }}</p>
            <div v-if="m.attachments && m.attachments.length" class="mt-2.5 flex flex-wrap gap-1.5">
              <span
                v-for="(a, i) in m.attachments"
                :key="i"
                class="flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 font-mono text-[0.625rem] text-amber-800"
              >
                <Gift class="h-3 w-3" :stroke-width="2" /> {{ attachText(a) }}
              </span>
            </div>
            <div class="mt-3 flex justify-end gap-1.5">
              <Button
                v-if="m.attachments && m.attachments.length"
                size="sm"
                variant="outline"
                :disabled="!canOperate"
                @click="drawAttach(m)"
              >
                <Gift class="h-3 w-3" :stroke-width="2" /> 领取附件
              </Button>
              <Button size="sm" variant="ghost" :disabled="!canOperate" @click="deleteMail(m)">
                <Trash2 class="h-3 w-3" :stroke-width="2" /> 删除
              </Button>
            </div>
          </div>
        </article>
      </div>
    </template>

    <!-- 系统公告 -->
    <template v-else>
      <div v-if="!notices.length" class="flex flex-col items-center gap-2.5 rounded-xl border border-amber-200/70 bg-[#faf3e3] px-4 py-14 text-center">
        <span class="grid h-16 w-16 place-items-center rounded-full bg-amber-100/80 text-amber-400">
          <Megaphone class="h-8 w-8" :stroke-width="1.4" />
        </span>
        <p class="text-sm font-bold text-amber-900/80">暂无公告</p>
        <p class="text-xs text-amber-900/55">账号在线时点刷新可拉取系统公告。</p>
      </div>

      <div v-else class="space-y-2">
        <p v-if="noticesAt" class="px-1 font-mono text-[0.625rem] text-muted-foreground">上次同步 {{ fmtTime(noticesAt) }} · 共 {{ notices.length }} 条</p>
        <article v-for="n in notices" :key="n.noticeId" class="overflow-hidden rounded-xl border border-amber-200/70 bg-white">
          <button
            type="button"
            class="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-amber-50/60"
            @click="toggleNotice(n)"
          >
            <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-amber-100 to-orange-100 text-amber-600 ring-1 ring-amber-200">
              <Megaphone class="h-5 w-5" :stroke-width="1.7" />
            </span>
            <div class="min-w-0 flex-1">
              <h3 class="truncate text-sm font-bold text-amber-950">{{ n.title || '（无标题公告）' }}</h3>
              <p class="mt-0.5 font-mono text-[0.625rem] text-amber-900/50">
                发布 {{ fmtTime(n.publishedAt) }}<template v-if="n.expireAt"> · 截止 {{ fmtTime(n.expireAt) }}</template>
              </p>
            </div>
            <component :is="openNotices[n.noticeId] ? ChevronDown : ChevronRight" class="h-4 w-4 shrink-0 text-amber-400" :stroke-width="2" />
          </button>
          <div v-if="openNotices[n.noticeId]" class="border-t border-amber-100 px-3.5 py-3">
            <div class="notice-body max-h-96 overflow-auto text-xs leading-relaxed text-amber-950/90" v-html="sanitizeHtml(n.content)" />
          </div>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
.mail-hero {
  background:
    radial-gradient(120% 140% at 100% 0%, rgb(254 215 170 / 0.85) 0%, transparent 55%),
    radial-gradient(90% 120% at 0% 100%, rgb(253 230 138 / 0.7) 0%, transparent 60%),
    linear-gradient(135deg, #fff7e6 0%, #ffe9c7 55%, #ffdba8 100%);
}
.notice-body :deep(p) {
  margin: 0 0 0.5rem;
}
.notice-body :deep(strong) {
  font-weight: 700;
}
.notice-body :deep(span) {
  font-size: inherit !important;
}
</style>
