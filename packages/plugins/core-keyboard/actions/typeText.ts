import { ActionType, defineAction, type Parameters } from '../../../plugin-sdk/index'
import { sendLinuxInput } from '../utils/linuxInput'
import { escapeSendKeys, sendKeys } from '../utils/sendKeys'

const escapeAppleScriptText = (text: string) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')

const getText = (parameters: Parameters): string => {
  const text = parameters?.text
  if (!text || typeof text !== 'string') throw new Error('Missing or invalid text parameter')
  return text
}

const action = defineAction({
  id: 'typeText',
  label: 'Type Text',
  description: 'Type the specified text.',
  icon: 'ic:baseline-text-fields',
  settings: [
    {
      key: 'text',
      label: 'Text',
      type: ActionType.String,
    },
  ],
  impl: {
    darwin: async (parameters, ctx) => {
      const text = getText(parameters)
      const script = `tell application "System Events" to keystroke "${escapeAppleScriptText(text)}"`
      await ctx.spawn('osascript', ['-e', script])
    },
    win32: async (parameters, ctx) => {
      await sendKeys(ctx, escapeSendKeys(getText(parameters)))
    },
    linux: async (parameters, ctx) => {
      const text = getText(parameters)
      await sendLinuxInput(
        ctx,
        { xdotool: ['type', '--clearmodifiers', text], ydotool: ['type', text] },
        'Neither xdotool nor ydotool could type the text',
      )
    },
  },
})

export default action
