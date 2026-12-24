import { ref } from 'vue'
import { shippedIconNames } from '~/utils/icons'

const icons = ref<string[]>([])
/** Why the list is empty, once loading it has failed. */
const loadError = ref('')
let loading: Promise<void> | undefined

export const normalizeIconValue = (value: string) => {
  return value.includes(':') ? value : `ic:${value}`
}

/** The icons the picker offers, fetched the first time it opens. */
export const useIconData = () => {
  const loadIcons = () => {
    if (icons.value.length || loading) return
    loadError.value = ''
    loading = shippedIconNames()
      .then((names) => {
        icons.value = names
      })
      .catch(() => {
        loadError.value = 'The icons could not be loaded. Close this window and try again.'
      })
      .finally(() => {
        loading = undefined
      })
  }

  const searchIcons = (query: string) => {
    if (!query.trim()) return icons.value

    const lowerQuery = query.toLowerCase()
    return icons.value.filter((iconName) => iconName.toLowerCase().includes(lowerQuery))
  }

  return {
    icons,
    loadError,
    loadIcons,
    searchIcons,
  }
}
