import { loadIcons, setCustomIconsLoader } from '@iconify/vue'
import { ICON_SETS } from '~~/packages/shared/iconSets'
import { IconSource, type Icon } from '~~/packages/shared/types/macro'
import { normalizeIconValue } from '~/composables/useIconData'
import { useMacroStore } from '~/stores/macro'
import { loadShippedIcons } from '~/utils/icons'

/**
 * Gets `<Icon>`'s shipped icons from the master rather than online, and every macro's as soon as the screens are
 * known, so that a screen opened later, even with the master away, or a toggle's other state shows at once.
 */
export default defineNuxtPlugin(() => {
  for (const prefix of ICON_SETS) setCustomIconsLoader(loadShippedIcons, prefix)

  const store = useMacroStore()
  const wanted = computed(() => {
    const names = new Set<string>()
    const add = (icon?: Icon) => {
      if (icon?.source === IconSource.Library && icon.value) names.add(normalizeIconValue(icon.value))
    }
    for (const macro of Object.values(store.macros)) {
      add(macro.icon)
      for (const appearance of Object.values(macro.stateAppearance ?? {})) add(appearance?.icon)
    }
    return [...names].sort().join()
  })
  watch(wanted, (names) => names && loadIcons(names.split(',')), { immediate: true })
})
