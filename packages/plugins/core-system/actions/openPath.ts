import { existsSync } from 'node:fs'
import { ActionType, defineAction, type Parameters, type PluginOS } from '../../../plugin-sdk/index'
import { openWithSystem } from '../utils/opener'

const run = (platform: PluginOS) => async (parameters: Parameters) => {
  const file = typeof parameters?.path === 'string' && parameters.path.trim()
  if (!file) throw new Error('No file or folder is set')
  // Checked here because the openers don't say when there is nothing to open.
  if (!existsSync(file)) throw new Error(`There is no file or folder ${file}`)
  await openWithSystem('path', file, platform)
}

const action = defineAction({
  id: 'openPath',
  label: 'Open File or Folder',
  description: 'Open a file in its default app, or a folder in the file manager.',
  icon: 'ic:baseline-folder-open',
  settings: [
    {
      key: 'path',
      label: 'File or Folder',
      type: ActionType.Filepath,
    },
  ],
  impl: {
    linux: run('linux'),
    darwin: run('darwin'),
    win32: run('win32'),
  },
})

export default action
