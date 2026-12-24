import { setTimeout as wait } from 'node:timers/promises'
import { ActionType, defineAction, type Parameters, type PluginOS } from '../../../plugin-sdk/index'
import { openWithSystem } from '../utils/opener'

/** The address to open for what someone typed, where `https://` may be left out. */
function webAddress(typed: string): string {
  // In "localhost:3000" the colon comes before a port, not after a scheme.
  const hasScheme = /^[a-z][a-z\d+.-]*:(?!\d)/i.test(typed)
  const address = hasScheme ? typed : `https://${typed.replace(/^\/+/, '')}`
  if (!URL.canParse(address)) throw new Error(`${typed} is not a web address`)
  const { protocol, href } = new URL(address)
  // Anything else could start a program instead of the browser.
  if (!['http:', 'https:'].includes(protocol)) throw new Error(`${typed} does not start with http:// or https://`)
  return href
}

const run = (platform: PluginOS) => async (parameters: Parameters) => {
  const url = parameters?.url
  const typed = typeof url === 'string' ? url.split(',').flatMap((part) => part.trim() || []) : []
  if (!typed.length) throw new Error('No URL is set')
  // All of them before the first is opened, so a typo doesn't leave half of them open.
  const [first, ...others] = typed.map(webAddress)
  await openWithSystem('url', first!, platform)
  for (const address of others) {
    // A browser that gets them all at once can open the tabs in another order.
    await wait(300)
    await openWithSystem('url', address, platform)
  }
}

const action = defineAction({
  id: 'openUrl',
  label: 'Open URL',
  description: 'Open one or more web pages in the default browser.',
  icon: 'ic:baseline-open-in-browser',
  settings: [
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
