import net from 'node:net'
import { controlPath } from './control-socket'
export async function runCli(root: string, args: string[]) {
  const two = args[0] === 'devices' || args[0] === 'setup-code'
  const cmd = args.slice(0, two ? 2 : 1).join(' ')
  const rest = args.slice(two ? 2 : 1)
  await new Promise<void>((resolve) => {
    const socket = net.createConnection(controlPath(root))
    let input = ''
    socket.on('connect', () => socket.write(JSON.stringify({ cmd, args: rest }) + '\n'))
    socket.on('data', (chunk) => {
      input += chunk.toString()
    })
    socket.on('end', () => {
      try {
        const response = JSON.parse(input)
        if (!response.ok) {
          console.error(response.error)
          process.exitCode = 1
        } else
          console.log(typeof response.result === 'string' ? response.result : JSON.stringify(response.result, null, 2))
      } catch {
        console.error('Invalid response from master')
        process.exitCode = 1
      }
      resolve()
    })
    socket.on('error', () => {
      console.error('No master is running')
      process.exitCode = 1
      resolve()
    })
  })
}
