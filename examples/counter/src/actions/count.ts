import { ActionType, defineAction } from '@macrotouch/plugin-sdk'
import { add, onChange, total } from '../utils/store'

export default defineAction({
  id: 'count',
  label: 'Count',
  icon: 'ic:baseline-exposure-plus-1',
  settings: [{ key: 'step', label: 'Add', type: ActionType.Number, default: 1, hint: 'Negative to count down' }],
  // A new macro starts with the plugin's own face. The user can pick any other that draws text.
  face: 'digits',
  states: [
    {
      kind: 'text',
      preview: '42',
      get: () => String(total()),
      subscribe: (_parameters, emit) => onChange((value) => emit(String(value))),
    },
  ],
  execute: async (parameters) => {
    const step = Number(parameters?.step ?? 1)
    if (!Number.isFinite(step)) throw new Error('"Add" is not a number')
    // What it returns can be checked by an If step in a Multi-Step macro.
    return add(step)
  },
})
