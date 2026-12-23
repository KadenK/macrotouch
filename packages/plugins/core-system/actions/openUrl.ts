import { ActionType, defineAction, type Parameters, type PluginOS } from '../../../plugin-sdk'
import { openUrlWithSystem } from '../utils/opener'

// A port is not a scheme.
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i
// Keeps tabs in order.
const LAUNCH_GAP_MS = 300

/** Only http and https allowed. */
function normalizeUrl(raw: string): string {
  const withScheme = HAS_SCHEME.test(raw) ? raw : `https://${raw.replace(/^\/\//, '')}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new Error(`Not a valid URL: ${raw}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error(`Only http and https URLs can be opened: ${raw}`)
  return url.href
}

/** Comma separated; all checked first. */
function parseWebUrls(parameters: Parameters): string[] {
  const raw = typeof parameters?.url === 'string' ? parameters.url : ''
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (!entries.length) throw new Error('Missing URL')
  return entries.map(normalizeUrl)
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const run = (platform: PluginOS) => async (parameters: Parameters) => {
  const urls = parseWebUrls(parameters)
  for (const [index, url] of urls.entries()) {
    if (index > 0) await pause(LAUNCH_GAP_MS)
    await openUrlWithSystem(url, platform)
  }
}

const action = defineAction({
  id: 'openUrl',
  label: 'Open URL',
  description: 'Open one or more web pages in the default browser.',
  icon: 'ic:baseline-open-in-browser',
  actionFields: [
    {
      key: 'url',
      label: 'URLs',
      type: ActionType.String,
      hint: 'Separate multiple URLs with commas.',
    },
  ],
  impl: {
    linux: run('linux'),
    darwin: run('darwin'),
    win32: run('win32'),
  },
})

export default action
