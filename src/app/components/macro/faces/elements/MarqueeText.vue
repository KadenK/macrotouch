<template>
  <span ref="box" class="marquee" :class="{ 'marquee--scrolling': scrolling }">
    <span ref="track" class="marquee-track">
      <span ref="first">{{ text }}</span>
      <span v-if="scrolling" ref="copy" class="marquee-copy" :style="{ paddingLeft: `${gap}px` }" aria-hidden="true">
        {{ text }}
      </span>
    </span>
  </span>
</template>

<script lang="ts" setup>
/**
 * One line of text that scrolls when it is wider than its box. A second copy
 * follows the first, a full box width behind, so the text has left before its
 * copy comes in. The line moves one way only: it holds for
 * {@link HOLD_MS}, then scrolls until the copy sits where the text started, a
 * position that looks the same as the start, so the loop never visibly jumps.
 * Text that fits sits still and centred.
 */
const props = defineProps<{ text: string }>()

/** How long the line holds, showing its start, before each pass. */
const HOLD_MS = 3000
/** Scroll speed, in pixels a second, so long and short lines read alike. */
const SPEED = 30

const box = ref<HTMLElement>()
const track = ref<HTMLElement>()
const first = ref<HTMLElement>()
const copy = ref<HTMLElement>()
const scrolling = ref(false)
/** The space between the text and its copy: the box's width. */
const gap = ref(0)
let animation: Animation | undefined

/** Remeasure, and start the loop over from the hold. */
async function measure() {
  if (!box.value || !first.value) return
  animation?.cancel()
  animation = undefined
  scrolling.value = first.value.offsetWidth > box.value.clientWidth
  gap.value = box.value.clientWidth
  if (!scrolling.value || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  await nextTick()
  if (!copy.value || !track.value) return
  // From the start of the text to the start of its copy's text. The copy's box
  // starts with the gap (its padding), so the gap is added on.
  const distance = copy.value.offsetLeft + gap.value - first.value.offsetLeft
  const duration = HOLD_MS + (distance / SPEED) * 1000
  animation = track.value.animate(
    [
      { transform: 'translateX(0)' },
      { transform: 'translateX(0)', offset: HOLD_MS / duration },
      { transform: `translateX(-${distance}px)` },
    ],
    { duration, iterations: Infinity },
  )
}

/** Only the box and the text itself: the copy coming and going must not trigger a remeasure. */
let observer: ResizeObserver | undefined
let lastSize = ''
onMounted(() => {
  observer = new ResizeObserver(() => {
    const size = `${box.value?.clientWidth}:${first.value?.offsetWidth}`
    if (size !== lastSize) {
      lastSize = size
      void measure()
    }
  })
  if (box.value) observer.observe(box.value)
  if (first.value) observer.observe(first.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  animation?.cancel()
})
// A new track starts its line from the beginning, even at the same width.
watch(
  () => props.text,
  () => nextTick(measure),
)
</script>

<style scoped>
.marquee {
  display: block;
  /* A flex item will not shrink below its text without this. */
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
}

.marquee-track {
  display: inline-block;
}

.marquee-track > span {
  display: inline-block;
}

/* Start-aligned, so the line shows from its first letter. */
.marquee--scrolling {
  text-align: start;
}

/* No motion: cut the line off with an ellipsis instead. */
@media (prefers-reduced-motion: reduce) {
  .marquee--scrolling {
    text-overflow: ellipsis;
  }
  .marquee-track,
  .marquee-track > span {
    display: inline;
  }
  .marquee-copy {
    display: none !important;
  }
}
</style>
