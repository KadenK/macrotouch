import { errorText } from '../../packages/shared/errors'
import { DEFAULT_MASTER } from '../../packages/shared/websocket'
import { connectToMaster, nodeId } from './master-link'
import { StateMonitor } from './monitor'
import { run } from './runner'
import { PluginHost } from './plugin-host'

/**
 * The Action Server process.
 *
 * Connects to the master server, runs actions requested by it, and reports the
 * live state of the actions it is asked to watch.
 * Use `--enroll <token>` to enroll, and `MACROTOUCH_MASTER_URL` to select a master.
 */

const url = process.env.MACROTOUCH_MASTER_URL || `ws://${DEFAULT_MASTER.host}:${DEFAULT_MASTER.wsPort}`
const host = new PluginHost()
await host.load()
const monitor = new StateMonitor(host, nodeId, (states) => link.sendState(states))
const link = connectToMaster(url, host, {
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
const stop = () => {
  monitor.stop()
  link.close()
  void host.dispose()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
process.once('disconnect', stop)
