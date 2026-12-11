<template>
  <img v-if="imageSrc" :src="imageSrc" class="macro-icon macro-icon--image" draggable="false" alt="" />
  <span v-else-if="icon.source === IconSource.Text" class="macro-icon macro-icon--text"
    ><span class="text">{{ icon.value }}</span></span
  >
  <Icon v-else :name="name" class="macro-icon" />
</template>

<script lang="ts" setup>
import { macroImageSrc } from '~/composables/useMacroImage'
import { normalizeIconValue } from '~/composables/useIconData'
import { IconSource, type Icon as MacroIconValue } from '~~/packages/shared/types/macro'

/**
 * A macro's icon, whichever kind it is: a library icon, an uploaded image
 * (drawn inset) or short text. The parent sizes it with `width`, `height` and
 * `font-size`; text is drawn centred at a share of that font size, so a few
 * letters fill about the space an icon would, spilling a little past it if
 * they must rather than wrapping.
 */
const props = defineProps<{ icon: MacroIconValue }>()

const imageSrc = computed(() => macroImageSrc(props.icon))
const name = computed(() => (props.icon.source === IconSource.Library ? normalizeIconValue(props.icon.value) : ''))
</script>

<style scoped>
.macro-icon--image {
  object-fit: contain;
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
}

.macro-icon--text {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
}

.text {
  font-size: 0.42em;
  font-weight: 800;
  line-height: 1;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
</style>
