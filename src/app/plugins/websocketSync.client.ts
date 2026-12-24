import { useMacroStore } from '~/stores/macro'
import { useDevicesStore } from '~/stores/devices'
import { roleForPath, useWebSocket } from '~/composables/useWebSocket'
import { clientInfo } from '~/composables/usePowerBehaviors'
import { clearVersionReloads, reloadForVersion } from '~/utils/versionReload'

export default defineNuxtPlugin(() => {
  const store = useMacroStore()
  const devices = useDevicesStore()
  const ws = useWebSocket()

  // An edit goes to the master, which tells every page, this one too, what came of it.
  store.setSendFn((message) => ws.send(message))

  ws.on('snapshot', (snapshot) => {
    clearVersionReloads()
    store.applySnapshot(snapshot.state, snapshot.catalogs, snapshot.actionState, snapshot.nodes)
    store.saveFailing = snapshot.saveFailing ?? false
    devices.applySnapshot(snapshot.device, snapshot.devices, snapshot.powerStates)
    store.sendUnsent()
  })
  ws.on('state-patch', (patch) => store.applyPatch(patch))
  ws.on('catalogs', (message) => store.applyCatalogs(message.catalogs, message.nodes))
  ws.on('action-state', (message) => store.applyActionState(message.states))
  ws.on('action-result', (result) => {
    if (!store.applyActionResult(result) && !result.ok) store.reportActionError(result.error.message)
  })
  ws.on('devices', (message) => (devices.devices = message.devices))
  ws.on('device-update', (message) => (devices.device = message.device))
  ws.on('save-status', (message) => (store.saveFailing = message.failing))
  ws.on('power-states', (message) => (devices.powerStates = message.states))
  ws.on('pairing-mode', (message) => (devices.pairingMode = message))
  ws.on('pair-prompt', (message) => devices.applyPrompt(message))
  ws.on('pair-challenge', (message) => (devices.challenges[message.requestId] = message.answer))
  ws.on('pair-closed', (message) => devices.applyClosed(message))
  ws.on('enrollment-token', (message) => (devices.enrollment = { token: message.token, expiresAt: message.expiresAt }))
  ws.on('error', ({ error }) => {
    console.warn(`[protocol] ${error.code}: ${error.message}`)
    // Not the editor, which may hold unsaved edits and has someone at it.
    if (error.code === 'unsupported-protocol-version' && roleForPath(window.location.pathname) === 'remote')
      reloadForVersion()
  })

  // `hello` says what this remote can do, but plugins only load after it.
  watch(clientInfo, (client) => {
    if (roleForPath(window.location.pathname) === 'remote') ws.send({ type: 'client-info', client })
  })

  // The handlers above are wired on every page, and the session opens when a
  // page needs one. A page that loads at `/` and is sent on to `/remote` in the
  // app (the dev middleware does this; so does any in-app link) never reloads,
  // and its snapshot would otherwise arrive with nothing listening. The claim
  // and pair pages talk to the master on their own socket.
  useRouter().afterEach((to) => {
    if (roleForPath(to.path) && !ws.fatalError.value) ws.connect()
  })
})
