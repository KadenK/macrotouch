// An isolated gateway for protocol checks that need to control the only node.
import { startGateway } from './gateway'
import { PairingService } from './pairing'
import { DeviceStore } from './devices'
import { resolveDataRoot } from './state-file'

const root = resolveDataRoot()
const devices = new DeviceStore(root)
startGateway(Number(process.env.WS_PORT), { devices, pairing: new PairingService(devices, root) })
