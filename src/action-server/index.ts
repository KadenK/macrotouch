import { errorText } from '../../packages/shared/errors'
import { DEFAULT_MASTER } from '../../packages/shared/websocket'
import { connectToMaster, nodeId } from './master-link'
import { StateMonitor } from './monitor'
import { watchPower } from './power'
import { run, stopRuns } from './runner'
import { PluginHost } from './plugin-host'

/**
 * The Action Server process.
 *
 * Connects to the master server, runs actions requested by it, and reports the
 * live state of the actions it is asked to watch and whether this computer is in use.
 * Use `--enroll <token>` to enroll, and `MACROTOUCH_MASTER_URL` to select a master. For a `wss:` one,
 * `--fingerprint <SHA-256>` names the certificate authority it must have; enrolling saves it.
 */

const url = process.env.MACROTOUCH_MASTER_URL || `ws://${DEFAULT_MASTER.host}:${DEFAULT_MASTER.wsPort}`
// Replaced below, once there is something to stop. The master can go away before that.
let stop = (): void => process.exit(0)
for (const event of ['SIGINT', 'SIGTERM', 'disconnect']) process.once(event, () => stop())

const host = new PluginHost()
await host.load()
const monitor = new StateMonitor(host, nodeId, (states) => link.sendState(states))
const power = watchPower((state) => link.sendPowerState(state))
const link = connectToMaster(url, host, {
  powerState: power.state,
  onRun: (msg) =>
    void run(
      host,
      msg.actionId,
      msg.value === undefined ? msg.parameters : { ...msg.parameters, value: msg.value },
      (key) => link.runSteps(msg.requestId, key),
    ).then((outcome) => {
      link.sendResult({
        type: 'action-result',
        requestId: msg.requestId,
        ...outcome,
      })
      // Report the effect of a tap now rather than at the next poll.
      monitor.refresh(msg.actionId)
    }),
  onWatch: (msg) => monitor.setWatched(msg.actions),
  onRead: (msg) =>
    void monitor.readOnce(msg.actionId, msg.parameters, msg.kind).then(
      (value) => link.sendResult({ type: 'action-result', requestId: msg.requestId, ok: true, value }),
      (error) =>
        link.sendResult({
          type: 'action-result',
          requestId: msg.requestId,
          ok: false,
          error: { code: 'plugin-error', message: errorText(error) },
        }),
    ),
})

host.onReload((id, before) => monitor.pluginReload(id, before))
host.onChange(() => link.resendHello())
let stopping = false
stop = () => {
  if (stopping) return
  stopping = true
  power.stop()
  monitor.stop()
  link.close()
  const runsEnded = stopRuns()
  // The master ends this process after 2 seconds, so whatever takes longer is not waited for.
  setTimeout(() => process.exit(0), 1500)
  void Promise.allSettled([host.dispose(), runsEnded]).then(() => process.exit(0))
}
