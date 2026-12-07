import { fetchSession } from '~/composables/useSession'

/**
 * Page gating for `nuxt dev`. In production the master does this itself before
 * serving the page, so this only runs where Nuxt serves the pages.
 */
export default defineNuxtRouteMiddleware(async (to) => {
  if (!import.meta.dev || import.meta.server) return

  const isEditorPage = to.path === '/editor' || to.path.startsWith('/editor/')
  const isRemotePage = to.path === '/remote'
  if (!isEditorPage && !isRemotePage && to.path !== '/') return

  let device
  try {
    device = (await fetchSession()).device
  } catch {
    // The master is not up. Let the page load and show its own connection state.
    return
  }

  if (to.path === '/') {
    if (device?.role === 'editor') return navigateTo('/editor')
    if (device?.role === 'remote') return navigateTo('/remote')
    return
  }
  const allowed = isEditorPage ? device?.role === 'editor' : device?.role === 'editor' || device?.role === 'remote'
  if (!allowed) return navigateTo('/')
})
