import type { Macro } from '../types/macro'
import type { MacroScreen } from '../types/screen'
import type { MacroSettings } from '../types/state'
import type { InstalledPlugin } from '../types/plugin'

/** Master to all pages: what an edit changed, as it is now. `null` stands for something that was deleted. */
export interface StatePatch {
  type: 'state-patch'
  macros?: Record<string, Macro | null>
  screens?: Record<string, MacroScreen | null>
  settings?: Partial<MacroSettings>
  plugins?: Record<string, InstalledPlugin | null>
}
