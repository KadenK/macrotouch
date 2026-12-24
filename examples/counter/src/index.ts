import { definePlugin } from '@macrotouch/plugin-sdk'
import count from './actions/count'
import { load, total } from './utils/store'

export default definePlugin({
  actions: [count],
  // Runs once the plugin's checks pass. Return `{ dispose() }` if there is something to close.
  activate: (ctx) => load(ctx.dataDir),
  // Without this, a changed setting would stop and start the plugin. The goal is read when it is needed.
  onSettingsChanged: () => {},
  // Adds "Test connection" in Settings → Plugins. A real plugin would ask the service it talks to.
  test: (ctx) => {
    const goal = Number(ctx.settings.goal)
    if (!goal) return { ok: false, message: 'Set a goal first' }
    return { ok: true, message: `${total()} of ${goal}` }
  },
})
