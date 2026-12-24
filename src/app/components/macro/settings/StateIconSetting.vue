<template>
  <div class="states">
    <div v-for="state in looks" :key="state.value" class="state" role="group" :aria-label="state.label">
      <span class="form-label">{{ state.label }}</span>
      <div class="state-look">
        <IconInput
          :model-value="state.look.icon"
          :macro="{ ...macro, ...state.look, stateAppearance: undefined }"
          :entry="previewEntry({ preview: state.value === 'true' })"
          :max-width="80"
          :max-height="64"
          @update:model-value="state.change({ icon: $event })"
        />
        <ColorPairInput
          :foreground="colorToHex(state.look.iconColor)"
          :background="colorToHex(state.look.backgroundColor)"
          @update:foreground="state.change({ iconColor: colorFromHex($event) })"
          @update:background="state.change({ backgroundColor: colorFromHex($event) })"
        />
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
import ColorPairInput from '~/components/input/ColorPairInput.vue'
import IconInput from '~/components/input/iconInput.vue'
import { colorFromHex, colorToHex, type Color, type Icon } from '~~/packages/shared/types'
import { IconSource } from '~~/packages/shared/types/macro'
import {
  previewEntry,
  type BaseFaceSettings,
  type FaceSettingProps,
  type StateAppearance,
} from '~/composables/useMacroFace'

/**
 * The `stateIcons` face setting, for a toggle action such as mute: the icon
 * and colors of each value, side by side.
 *
 * The "off" look is the macro's own, which also shows while the value is
 * unknown. The "on" look is kept over it in `stateAppearance`.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<FaceSettingProps>()

const base = defineModel<BaseFaceSettings>('base', { required: true })
const stateAppearance = defineModel<StateAppearance | undefined>('stateAppearance')

/** A value's look: as saved, else the action's icon for it in the macro's colors. */
function startingLook(value: 'true' | 'false'): BaseFaceSettings {
  const saved = stateAppearance.value?.[value]
  const defaultIcon = props.state?.defaultIcons?.[value]
  const icon: Icon = saved?.icon ?? (defaultIcon ? { source: IconSource.Library, value: defaultIcon } : base.value.icon)
  return {
    icon: { ...icon },
    iconColor: saved?.iconColor ?? base.value.iconColor,
    backgroundColor: saved?.backgroundColor ?? base.value.backgroundColor,
  }
}

const on = ref(startingLook('true'))
base.value = startingLook('false')

const looks = computed(() => [
  {
    value: 'true',
    label: props.state?.valueLabels?.true ?? 'On',
    look: on.value,
    change: (part: Partial<BaseFaceSettings>) => (on.value = { ...on.value, ...part }),
  },
  {
    value: 'false',
    label: props.state?.valueLabels?.false ?? 'Off',
    look: base.value,
    change: (part: Partial<BaseFaceSettings>) => (base.value = { ...base.value, ...part }),
  },
])

/**
 * Icons always go in, so the remote needs no catalog. Colors only where the two
 * looks differ, so changing the macro's own colors elsewhere (the screen's
 * defaults) reaches both.
 */
watch(
  [on, base],
  () => {
    const differs = (key: 'iconColor' | 'backgroundColor'): { [key: string]: Color } =>
      colorToHex(on.value[key]) === colorToHex(base.value[key]) ? {} : { [key]: on.value[key] }
    stateAppearance.value = {
      true: { icon: on.value.icon, ...differs('iconColor'), ...differs('backgroundColor') },
      false: { icon: base.value.icon },
    }
  },
  { immediate: true },
)
</script>

<style scoped>
.states {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
}

.state {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

/* The colors go under the icon where the column is narrow. */
.state-look {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
}
</style>
