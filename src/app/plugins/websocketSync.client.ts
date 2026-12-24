import { useMacroStore } from '~/stores/macro'
import { useDevicesStore } from '~/stores/devices'
import { roleForPath, useWebSocket } from '~/composables/useWebSocket'
import { clientInfo } from '~/composables/usePowerBehaviors'
import { clearVersionReloads, reloadForVersion } from '~/utils/versionReload'

export default defineNuxtPlugin(() => {
  const store = useMacroStore()
  const devices = useDevicesStore()
  const ws = useWebSocket()

  // The store sends commands; the master owns the state and answers with patches.
  store.setSendFn((message) => ws.send(message))

  ws.on('snapshot', (snapshot) => {
    clearVersionReloads()
    store.applySnapshot(snapshot.state, snapshot.catalogs, snapshot.actionState, snapshot.nodes)
    devices.applySnapshot(snapshot.device, snapshot.devices, snapshot.powerStates)
  })
  ws.on('patch', (patch) => store.applyPatch(patch))
  ws.on('catalogs', (message) => store.applyCatalogs(message.catalogs, message.nodes))
  ws.on('actionState', (states) => store.applyActionState(states))
  ws.on('actionResult', (result) => {
    if (!store.applyActionResult(result) && !result.ok) store.reportActionError(result.error.message)
  })
  ws.on('devices', (message) => (devices.devices = message.devices))
  ws.on('deviceUpdate', (message) => (devices.device = message.device))
  ws.on('powerStates', (message) => (devices.powerStates = message.states))
  ws.on('pairingMode', (message) => (devices.pairingMode = message))
  ws.on('pairPrompt', (message) => devices.applyPrompt(message))
  ws.on('pairChallenge', (message) => (devices.challenges[message.requestId] = message.answer))
  ws.on('pairClosed', (message) => devices.applyClosed(message))
  ws.on('enrollmentToken', (message) => (devices.enrollment = { token: message.token, expiresAt: message.expiresAt }))
  ws.on('error', (error) => {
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
