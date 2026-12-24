import type { ActionContext } from '../../../plugin-sdk/index'

/** Text as SendKeys types it: its special characters in braces, and a new line as Enter. */
export const escapeSendKeys = (text: string) => text.replace(/[+^%~(){}[\]]/g, '{$&}').replace(/\r\n|\r|\n/g, '{ENTER}')

/** PowerShell ends a single-quoted string at a typographic quote too. Doubled, each one is just a character. */
export const quotePowerShell = (text: string) => `'${text.replace(/['\u2018-\u201b]/g, '$&$&')}'`

/** Windows: presses a SendKeys sequence in the window that has the focus. */
export const sendKeys = (ctx: ActionContext, sequence: string) =>
  ctx.spawn('powershell', [
    '-NoProfile',
    '-Command',
    `[void][System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); [System.Windows.Forms.SendKeys]::SendWait(${quotePowerShell(sequence)})`,
  ])
