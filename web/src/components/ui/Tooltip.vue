<script setup>
import { ref } from 'vue';
import { useFloating, offset, flip, shift, autoUpdate } from '@floating-ui/vue';

const reference = ref(null);
const floating = ref(null);
const open = ref(false);

const { floatingStyles } = useFloating(reference, floating, {
  placement: 'top',
  middleware: [offset(8), flip(), shift({ padding: 8 })],
  whileElementsMounted: autoUpdate,
});

function show() { open.value = true; }
function hide() { open.value = false; }
</script>

<template>
  <span ref="reference" class="inline-flex" @mouseenter="show" @mouseleave="hide" @focusin="show" @focusout="hide">
    <slot />
    <Transition
      enter-active-class="transition duration-150 ease-out-quart"
      enter-from-class="opacity-0 translate-y-1"
      leave-active-class="transition duration-100 ease-out-quart"
      leave-to-class="opacity-0 translate-y-1"
    >
      <span
        v-if="open"
        ref="floating"
        :style="floatingStyles"
        class="pointer-events-none z-50 whitespace-nowrap border border-ink bg-ink px-2.5 py-1.5 font-mono text-xs text-background shadow-hard"
        role="tooltip"
      >
        <slot name="content" />
      </span>
    </Transition>
  </span>
</template>
