import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_MASTER, HTTP_PORT, WEBSOCKET_PORT } from '../../packages/shared/websocket'
import { createActionServerLauncher } from './action-server-launcher'
import { startGateway } from './gateway'
import { startHttpServer } from './http'
import { PluginRegistry } from './plugin-registry'
import { MacroImages } from './macro-images'
import { resolveDataRoot } from './state-file'
import { DeviceStore } from './devices'
import { PairingService } from './pairing'
import { startControlSocket } from './control-socket'
import { runCli } from './cli'
import { TlsIdentity } from './tls-identity'

/**
 * The master server process.
 *
 * Runs on its own, or is started by the desktop app when none is running.
 * `MACROTOUCH_STATIC_DIR` points at the generated web apps, `MACROTOUCH_DEV_UI` at a running Nuxt dev server instead. `index.mjs cli …`
 * runs the management CLI against an already running master instead.
 */

const dataRoot = resolveDataRoot()
if (process.argv[2] === 'cli') {
  await runCli(dataRoot, process.argv.slice(3))
} else {
  const wsPort = Number(process.env.WS_PORT || process.env.NUXT_WS_PORT || WEBSOCKET_PORT)
  const httpPort = Number(process.env.MACROTOUCH_HTTP_PORT || process.env.PORT || HTTP_PORT)
  const staticDir =
    process.env.MACROTOUCH_STATIC_DIR ||
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.out', 'output', 'public')
  const devices = new DeviceStore(dataRoot)
  const pairing = new PairingService(devices, dataRoot)
  const plugins = new PluginRegistry(dataRoot)
  const images = new MacroImages(dataRoot)
  const identity = new TlsIdentity(dataRoot)
  console.log(`Certificate fingerprint (SHA-256): ${identity.fingerprint}`)
  const launcher = createActionServerLauncher({
    masterUrl: `ws://${DEFAULT_MASTER.host}:${wsPort}`,
    mintEnrollmentToken: (label) => pairing.mintEnrollmentToken(label),
  })
  const gateway = startGateway(wsPort, { devices, pairing, plugins, images, identity, onQuit: () => void stop() })
  const http = startHttpServer(httpPort, staticDir, {
    devices,
    pairing,
    plugins,
    images,
    identity,
    allowHttp: gateway.allowHttp,
    backups: gateway.backups,
    onUpgrade: gateway.handleUpgrade,
  })
  http.on('error', (err: NodeJS.ErrnoException) => {
    console.error(`[HTTP] cannot listen on port ${httpPort}:`, err.message)
    process.exit(1)
  })
  const control = startControlSocket(dataRoot, devices, pairing)
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    gateway.shutdown()
    http.stop()
    control.close()
    await launcher.stop()
    process.exit(0)
  }
  launcher.start()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
