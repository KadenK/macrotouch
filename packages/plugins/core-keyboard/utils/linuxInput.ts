import type { PluginContext } from '../../../plugin-sdk/index'

const isWayland = (): boolean => !!process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland'

let warnedXwayland = false

/**
 * Send input with xdotool or ydotool, given each one's arguments (ydotool's are
 * left out when it can't send this input).
 *
 * Wayland tries ydotool first: xdotool only reaches XWayland windows there, and
 * reports success even when a native window ignored it.
 */
export async function sendLinuxInput(
  ctx: PluginContext,
  args: { xdotool: string[]; ydotool?: string[] },
  failure: string,
): Promise<void> {
  const wayland = isWayland()
  for (const tool of wayland ? (['ydotool', 'xdotool'] as const) : (['xdotool', 'ydotool'] as const)) {
    const toolArgs = args[tool]
    if (!toolArgs) continue
    try {
      await ctx.spawn(tool, toolArgs)
    } catch {
      continue
    }
    if (wayland && tool === 'xdotool' && !warnedXwayland) {
      warnedXwayland = true
      ctx.log.warn('ydotool could not be used, so input only reaches XWayland windows. Check that ydotoold is running.')
    }
    return
  }
  throw new Error(failure)
}
