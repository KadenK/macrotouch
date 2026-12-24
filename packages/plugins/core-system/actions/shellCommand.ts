import { ActionType, defineAction } from '../../../plugin-sdk/index'

const action = defineAction({
  id: 'shellCommand',
  label: 'Shell Command',
  description: 'Run a shell command.',
  icon: 'ic:baseline-terminal',
  settings: [
    {
      key: 'command',
      label: 'Command',
      type: ActionType.String,
    },
  ],
  async execute(parameters, ctx) {
    const command = parameters?.command
    if (!command || typeof command !== 'string') throw new Error('Missing or invalid command parameter')
    // The output is what an If step can check. Its start is plenty for that.
    return (await ctx.exec(command)).trim().slice(0, 10_000)
  },
})

export default action
