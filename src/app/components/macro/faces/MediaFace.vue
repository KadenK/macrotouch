<template>
  <div
    :class="['media-face', { 'media-face--idle': idle }]"
    :style="{ backgroundColor: colorToHex(colors.backgroundColor), color: colorToHex(colors.iconColor) }"
    @click="mode === 'interact' && emit('trigger')"
  >
    <div v-if="parts.has('artwork')" class="art-box">
      <img v-if="media?.artwork" :src="media.artwork" class="art" draggable="false" alt="" />
      <div v-else class="art art--empty">
        <Icon name="ic:baseline-music-note" class="art-icon" />
      </div>
    </div>
    <MarqueeText v-if="parts.has('title')" class="title" :text="title" />
    <MarqueeText v-if="artist && parts.has('artist')" class="artist" :text="artist" />
  </div>
</template>

<script lang="ts" setup>
import MarqueeText from './elements/MarqueeText.vue'
import { colorToHex, isMediaInfo, shownFaceParts } from '~~/packages/shared/types'
import { isIdle, MEDIA_FACE_PARTS, type MacroDisplayEmits, type MacroDisplayProps } from '~/composables/useMacroFace'

/**
 * Now playing: the cover art, the track title under it, and the artist under
 * that in a quieter line. A tap runs the macro. The editor shows a skeleton.
 * With nothing playing it shows the placeholder faded, or with the `idle` face
 * setting on hide, `MacroCell` draws only the background in its place.
 *
 * No macro name: the track is what names the cell. The `parts` face setting
 * can leave out any of the three; what remains stays centred.
 */
const props = defineProps<MacroDisplayProps>()
const emit = defineEmits<MacroDisplayEmits>()

const colors = computed(() => ({
  iconColor: props.macro.iconColor,
  backgroundColor: props.macro.backgroundColor,
  ...(props.mode === 'interact' ? props.entry?.appearance : undefined),
}))
const media = computed(() => {
  const value = props.entry?.value
  return isMediaInfo(value) ? value : undefined
})
/**
 * The editor has no live reading, and cover art makes a poor `preview`, so
 * without one it draws a skeleton: the empty art box, "Title" and "Artist".
 */
const parts = computed(() => shownFaceParts(props.macro, MEDIA_FACE_PARTS))
const skeleton = computed(() => props.mode === 'edit' && !media.value)
/** On a remote, no player has a track. A paused track is not idle: it still shows. */
const idle = computed(() => props.mode === 'interact' && isIdle(props.entry))
const title = computed(() => (skeleton.value ? 'Title' : (media.value?.title ?? 'Nothing playing')))
const artist = computed(() => (skeleton.value ? 'Artist' : media.value?.artist))
</script>

<style scoped lang="postcss">
.media-face {
  container-type: size;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  /* Percentages, not cq units: those would measure an outer container, not this one. */
  padding: 7%;
  gap: 2px;
  border-radius: 8px;
  overflow: hidden;
  text-align: center;
  user-select: none;
}

/*
 * Takes whatever height the text leaves, and holds the art square inside it.
 * Capped at the content width (100% less the 7% padding each side), so in a
 * tall cell the art, title and artist stay together as one centred stack.
 */
.art-box {
  container-type: size;
  flex: 1 1 0;
  min-height: 0;
  max-height: 86cqw;
  align-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
}

.art {
  width: min(100cqw, 100cqh);
  height: min(100cqw, 100cqh);
  border-radius: 6px;
  object-fit: cover;
  pointer-events: none;
  -webkit-user-drag: none;
}

.art--empty {
  display: flex;
  align-items: center;
  justify-content: center;
  /* A faint tile in the text color, so it reads on any background. */
  background: color-mix(in srgb, currentColor 12%, transparent);
}

.art-icon {
  width: 50%;
  height: 50%;
  opacity: 0.6;
}

/* Nothing playing: the placeholder, faded so an idle player reads at a glance. */
.media-face--idle > * {
  opacity: 0.4;
}

.title,
.artist {
  /* The full width, so a long line scrolls inside the face rather than past it. */
  align-self: stretch;
  flex: none;
  line-height: 1.2;
}

.title {
  margin-top: 2cqmin;
  font-size: max(10px, 11cqmin);
  font-weight: 700;
}

.artist {
  font-size: max(9px, 9cqmin);
  opacity: 0.65;
}
</style>
