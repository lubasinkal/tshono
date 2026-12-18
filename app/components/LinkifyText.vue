<template>
  <span><template v-for="(seg, i) in segments" :key="i"><a
    v-if="seg.kind === 'url'"
    class="linkified"
    :href="seg.href"
    target="_blank"
    rel="noopener noreferrer"
  >{{ seg.text }}</a><a
    v-else-if="seg.kind === 'email'"
    class="linkified"
    :href="seg.href"
  >{{ seg.text }}</a><a
    v-else-if="seg.kind === 'phone'"
    class="linkified"
    :href="seg.href"
  >{{ seg.text }}</a><template v-else>{{ seg.text }}</template></template></span>
</template>

<script setup lang="ts">
import { linkify } from '~/utils/linkify'

const props = defineProps<{ text: string }>()
const segments = computed(() => linkify(props.text))
</script>
