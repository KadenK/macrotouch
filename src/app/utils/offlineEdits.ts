import type { ClientToMasterMessage } from '~~/packages/shared/protocol'
import type { Macro, MacroScreen } from '~~/packages/shared/types'

/** The master's version of what an editor shows, apart from the edits the master hasn't confirmed. */
export interface MasterLayout {
  screens: Record<string, MacroScreen>
  macros: Record<string, Macro>
}

/** A screen with everything on it, to compare. */
function screenContent({ screens, macros }: MasterLayout, id: string) {
  const screen = screens[id]
  return screen && [screen, screen.macroRows.flatMap((row) => row.macrosIds.map((macroId) => macros[macroId]))]
}

/** What an edit was made to. Edits name cells rather than macros, so one is only right if its screen is as it was. */
function editedContent(layout: MasterLayout, edit: ClientToMasterMessage): string {
  switch (edit.type) {
    case 'upsert-macro':
      return JSON.stringify([
        layout.macros[edit.macro.id],
        edit.placement && screenContent(layout, edit.placement.screenId),
      ])
    case 'upsert-screen':
      return JSON.stringify([screenContent(layout, edit.screen.id)])
    case 'delete-screen':
    case 'delete-macro':
    case 'move-macro':
    case 'resize-macro':
      return JSON.stringify([screenContent(layout, edit.screenId)])
    default:
      return ''
  }
}

/**
 * The edits made while disconnected that can still be sent: those whose macro or screen nobody else changed
 * in the meantime. `before` is what the master had when the connection was lost, `now` what it has.
 */
export function editsToSend(
  edits: ClientToMasterMessage[],
  before: MasterLayout,
  now: MasterLayout,
): ClientToMasterMessage[] {
  /** Macros that were added in an edit left out here. A later edit of one would bring it back without a place. */
  const leftOut = new Set<string>()
  return edits.filter((edit) => {
    const unchanged = editedContent(before, edit) === editedContent(now, edit)
    if (edit.type !== 'upsert-macro') return unchanged
    if (!unchanged) leftOut.add(edit.macro.id)
    return !leftOut.has(edit.macro.id)
  })
}
