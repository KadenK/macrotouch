import http from 'node:http'
import net from 'node:net'
import type { UpgradeHandler } from './shared-port'

/**
 * In development, the web apps from Nuxt's dev server in place of the built
 * ones. Behind the master, so pages, HTTPS and pairing work as they do in the real app.
 */
export function createDevUi(url: string) {
  const { hostname: host, port } = new URL(url)
  const request: http.RequestListener = (req, res) => {
    const upstream = http.request({ host, port, method: req.method, path: req.url, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    upstream.on('error', () => {
      if (res.headersSent) res.destroy()
      else res.writeHead(502).end('The Nuxt dev server is not running')
    })
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  }
  /** Vite's hot reload. */
  const upgrade: UpgradeHandler = (req, socket, head) => {
    const upstream = net.connect(Number(port), host, () => {
      const headers = req.rawHeaders.flatMap((name, i, all) => (i % 2 ? [] : [`${name}: ${all[i + 1]}`]))
      upstream.write([`${req.method} ${req.url} HTTP/1.1`, ...headers, '', ''].join('\r\n'))
      upstream.write(head)
      socket.pipe(upstream).pipe(socket)
    })
    for (const [one, other] of [
      [socket, upstream],
      [upstream, socket],
    ] as const) {
      one.on('error', () => other.destroy())
      one.on('close', () => other.destroy())
    }
  }
  return { request, upgrade }
}
