import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_MASTER, HTTP_PORT, WEBSOCKET_PORT } from '../../packages/shared/websocket'
import { createActionServerLauncher } from './action-server-launcher'
import { startGateway } from './gateway'
import { startHttpServer } from './http'
import { PluginRegistry } from './plugin-registry'
import { MacroImages } from './macro-images'
import { resolveDataRoot } from '../action-server/data-root'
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
  // Two would overwrite each other's files.
  const control = await startControlSocket(dataRoot)
  if (!control) {
    console.error(`MacroTouch is already running with the data in ${dataRoot}`)
    process.exit(1)
  }
  const wsPort = Number(process.env.WS_PORT || process.env.NUXT_WS_PORT || WEBSOCKET_PORT)
  const httpPort = Number(process.env.MACROTOUCH_HTTP_PORT || process.env.PORT || HTTP_PORT)
  const staticDir =
    process.env.MACROTOUCH_STATIC_DIR ||
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.out', 'output', 'public')
  const devices = new DeviceStore(dataRoot)
  const pairing = new PairingService(devices, dataRoot)
  control.serve(devices, pairing)
  const plugins = new PluginRegistry(dataRoot)
  const images = new MacroImages(dataRoot)
  const identity = new TlsIdentity(dataRoot)
  console.log(`Certificate fingerprint (SHA-256): ${identity.fingerprint}`)
  const launcher = createActionServerLauncher({
    masterUrl: `ws://${DEFAULT_MASTER.host}:${wsPort}`,
    mintEnrollmentToken: (label) => pairing.mintEnrollmentToken(label, true),
  })
  const gateway = startGateway(wsPort, {
    devices,
    pairing,
    plugins,
    images,
    identity,
    httpPort,
    onQuit: () => void stop(),
  })
  const http = startHttpServer(httpPort, staticDir, {
    devices,
    pairing,
    plugins,
    images,
    identity,
    allowHttp: gateway.allowHttp,
    backups: gateway.backups,
    onUpgrade: gateway.handleUpgrade,
    maySeeImage: gateway.maySeeImage,
  })
  http.on('error', (err: NodeJS.ErrnoException) => {
    console.error(`[HTTP] cannot listen on port ${httpPort}:`, err.message)
    process.exit(1)
  })
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    gateway.shutdown()
    http.stop()
    // An edit made just before quitting is still being written.
    await Promise.all([launcher.stop(), gateway.stateFile.flush()])
    control.close()
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  // Not before both ports are known to be free, or it would be left behind.
  await Promise.all([gateway.listening, new Promise((resolve) => http.once('listening', resolve))])
  if (!stopping) launcher.start()
}
