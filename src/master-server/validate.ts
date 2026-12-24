import type {
  ClientToMasterMessage,
  ActionServerToMasterMessage,
  ProtocolError,
  StateCommand,
} from '../../packages/shared/protocol'
import { isImageSpan } from '../../packages/shared/types/macro'
import { isClientInfo, isPowerBehaviorChoices, isReportedPowerState } from '../../packages/shared/types/power'
import { BAKED_EXTS, IMAGE_ID_RE, IMAGE_REV_RE } from './image-ids'

/**
 * Checks what arrives on the websocket before anything uses it.
 *
 * TypeScript's types don't exist at run time, so a message is whatever its sender made it. Here it becomes a
 * typed message, or an error that says what is missing.
 */

const fail = (message: string): ProtocolError => ({ code: 'invalid-message', message })

const isStr = (v: unknown): v is string => typeof v === 'string'
const isObj = (v: unknown): v is Record<string, unknown> => v instanceof Object && !Array.isArray(v)
const isPos = (v: unknown): boolean => isObj(v) && [v.row, v.column].every(Number.isFinite)

const isSpan = (v: unknown): boolean =>
  isObj(v) && Number.isInteger(v.rows) && Number.isInteger(v.columns) && Number(v.rows) >= 1 && Number(v.columns) >= 1

/** A custom image icon: its id, and how it is baked and shown. Other icon sources are left alone. */
const isImageIcon = (v: unknown): boolean => {
  if (!isObj(v) || v.source !== 'IMAGE') return true
  const image = v.image
  return (
    isStr(v.value) &&
    IMAGE_ID_RE.test(v.value) &&
    isObj(image) &&
    isObj(image.span) &&
    isImageSpan(image.span) &&
    isObj(image.crop) &&
    ['x', 'y', 'zoom'].every((k) => Number.isFinite((image.crop as Record<string, unknown>)[k])) &&
    (image.mode === 'inset' || image.mode === 'fill') &&
    isStr(image.rev) &&
    IMAGE_REV_RE.test(image.rev) &&
    (BAKED_EXTS as readonly unknown[]).includes(image.ext)
  )
}

const hasValidImages = (v: Record<string, unknown>): boolean =>
  isImageIcon(v.icon) &&
  (v.stateAppearance === undefined ||
    (isObj(v.stateAppearance) &&
      Object.values(v.stateAppearance).every((a) => !isObj(a) || a.icon === undefined || isImageIcon(a.icon))))

/** Well above what the editor offers. */
const MAX_GRID_LENGTH = 100
const isGridLength = (v: unknown): boolean => Number.isInteger(v) && Number(v) >= 1 && Number(v) <= MAX_GRID_LENGTH

/** Only what the servers rely on. Anything else in a macro or a screen is kept as it came. */
export const isMacro = (v: unknown): boolean =>
  isObj(v) &&
  isStr(v.id) &&
  (v.nodeId === undefined || isStr(v.nodeId)) &&
  (v.parameters === undefined || isObj(v.parameters)) &&
  (v.face === undefined || isStr(v.face)) &&
  (v.faceSettings === undefined || isObj(v.faceSettings)) &&
  hasValidImages(v)
export const isScreen = (v: unknown): boolean =>
  isObj(v) &&
  isStr(v.id) &&
  isObj(v.size) &&
  isGridLength(v.size.rows) &&
  isGridLength(v.size.columns) &&
  Array.isArray(v.macroRows) &&
  v.macroRows.length <= MAX_GRID_LENGTH &&
  v.macroRows.every(
    (row) =>
      isObj(row) &&
      Array.isArray(row.macrosIds) &&
      // Up to 0.0.9 an empty cell in an added column could be saved as null.
      row.macrosIds.every((id: unknown) => id === null || isStr(id)),
  )

const isAvailability = (v: unknown): boolean =>
  isObj(v) &&
  ['available', 'not-ready', 'not-configured', 'unsupported-platform', 'missing-dependency', 'plugin-error'].includes(
    String(v.status),
  ) &&
  (v.message === undefined || isStr(v.message)) &&
  (v.hint === undefined || isStr(v.hint))

const isCatalogGroup = (v: unknown): boolean =>
  isObj(v) &&
  isStr(v.id) &&
  isStr(v.label) &&
  (v.version === undefined || isStr(v.version)) &&
  (v.availability === undefined || isAvailability(v.availability)) &&
  Array.isArray(v.actions) &&
  v.actions.every(
    (action: unknown) =>
      isObj(action) &&
      isStr(action.actionId) &&
      (action.availability === undefined || isAvailability(action.availability)),
  )

/** What is wrong with a command that changes the state, by its type, or false when it is fine. */
const COMMAND_PROBLEMS: Record<StateCommand['type'], (m: Record<string, unknown>) => string | false> = {
  'upsert-macro': ({ macro, placement }) => {
    if (!isMacro(macro)) return 'upsert-macro has no valid macro'
    // Saving it would lose the action's settings.
    if ('stateKey' in (macro as object)) return "A remote's copy of a macro can't be saved"
    const placed =
      placement === undefined || (isObj(placement) && isStr(placement.screenId) && isPos(placement.position))
    return !placed && 'The placement in upsert-macro has no valid screenId and position'
  },
  'delete-macro': (m) => !(isStr(m.screenId) && isPos(m.position)) && 'delete-macro has no valid screenId and position',
  'move-macro': (m) =>
    !(isStr(m.screenId) && isPos(m.from) && isPos(m.to)) && 'move-macro has no valid screenId, from and to',
  'resize-macro': (m) =>
    (!isStr(m.screenId) || !isPos(m.position) || !isSpan(m.span) || (m.anchor !== undefined && !isPos(m.anchor))) &&
    'resize-macro requires screenId, position and a span of whole rows and columns',
  'upsert-screen': (m) => !isScreen(m.screen) && 'upsert-screen has no valid screen',
  'delete-screen': (m) => !isStr(m.screenId) && 'delete-screen has no valid screenId',
  'update-settings': (m) => !isObj(m.settings) && 'update-settings has no settings',
  'update-plugin': (m) =>
    (!isStr(m.pluginId) ||
      (m.enabled !== undefined && typeof m.enabled !== 'boolean') ||
      (m.settings !== undefined && !isObj(m.settings))) &&
    'Invalid update-plugin',
  'delete-plugin': (m) => !isStr(m.pluginId) && 'Invalid delete-plugin',
}

/** Whether a message is an edit of the state, for the store to apply. */
export const isStateCommand = (message: { type: string }): message is StateCommand =>
  Object.hasOwn(COMMAND_PROBLEMS, message.type)

export function parseClientMessage(raw: string): ClientToMasterMessage | ActionServerToMasterMessage | ProtocolError {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return fail('A message has to be JSON')
  }
  if (!isObj(parsed) || !isStr(parsed.type)) return fail('A message has to be an object with a type')

  switch (parsed.type) {
    case 'hello': {
      if (typeof parsed.protocolVersion !== 'number') return fail('hello has no protocolVersion')
      const role = parsed.role
      if (role !== 'editor' && role !== 'remote' && role !== 'action-server') {
        return fail(`hello role must be editor, remote or action-server, got ${String(role)}`)
      }
      if (role === 'action-server') {
        if (
          (parsed.local !== undefined && typeof parsed.local !== 'boolean') ||
          (parsed.powerState !== undefined && !isReportedPowerState(parsed.powerState)) ||
          (parsed.plugins !== undefined &&
            (!Array.isArray(parsed.plugins) ||
              !parsed.plugins.every((p: unknown) => isObj(p) && isStr(p.id) && isStr(p.sha256)))) ||
          !isStr(parsed.secret) ||
          !isStr(parsed.nodeId) ||
          !isStr(parsed.label) ||
          !isStr(parsed.platform) ||
          !isObj(parsed.catalog) ||
          !Array.isArray(parsed.catalog.groups) ||
          !parsed.catalog.groups.every(isCatalogGroup)
        ) {
          return fail('node hello requires nodeId, label, platform and catalog.groups')
        }
        return parsed as unknown as ActionServerToMasterMessage
      }
      if (role === 'remote' && parsed.screenId !== undefined && !isStr(parsed.screenId)) {
        return fail('Invalid screenId in remote hello')
      }
      if (role === 'remote' && parsed.client !== undefined && !isClientInfo(parsed.client)) {
        return fail('Invalid client in remote hello')
      }
      break
    }
    case 'install-plugin':
      if (!isStr(parsed.requestId) || !isObj(parsed.files)) return fail('Invalid install-plugin')
      break
    case 'plugin-secrets':
      if (
        !isStr(parsed.pluginId) ||
        !isStr(parsed.nodeId) ||
        !isObj(parsed.values) ||
        !Object.values(parsed.values).every((v) => v === null || isStr(v))
      )
        return fail('Invalid plugin-secrets')
      break
    case 'list-options':
      if (
        !isStr(parsed.requestId) ||
        !isStr(parsed.actionId) ||
        !isStr(parsed.field) ||
        (parsed.nodeId !== undefined && !isStr(parsed.nodeId)) ||
        (parsed.parameters !== undefined && !isObj(parsed.parameters))
      )
        return fail('Invalid list-options')
      break
    case 'test-plugin':
      if (!isStr(parsed.requestId) || !isStr(parsed.pluginId) || (parsed.nodeId !== undefined && !isStr(parsed.nodeId)))
        return fail('Invalid test-plugin')
      break
    case 'claim':
      if (!isStr(parsed.code)) return fail('Invalid claim')
      break
    case 'pair-request':
      if (!['editor', 'remote'].includes(String(parsed.role)) || !isStr(parsed.label) || parsed.label.length > 100)
        return fail('Invalid pair-request')
      break
    case 'pair-answer':
      if (!isStr(parsed.requestId) || !Number.isInteger(parsed.choice)) return fail('Invalid pair-answer')
      break
    case 'enroll':
      if (!isStr(parsed.token) || !isStr(parsed.nodeId) || !isStr(parsed.label)) return fail('Invalid enroll')
      break
    case 'pair-decision':
      if (!isStr(parsed.requestId) || typeof parsed.accept !== 'boolean') return fail('Invalid pair-decision')
      break
    case 'create-enrollment-token':
      if (parsed.label !== undefined && !isStr(parsed.label)) return fail('Invalid label')
      break
    case 'update-device': {
      if (!isStr(parsed.id) || (parsed.name !== undefined && (!isStr(parsed.name) || parsed.name.length > 100)))
        return fail('Invalid update-device')
      const settings = parsed.settings
      if (
        settings !== undefined &&
        (!isObj(settings) ||
          Object.entries(settings).some(([key, value]) => {
            if (value === null)
              return ![
                'defaultScreenId',
                'keepAwake',
                'attemptFullscreen',
                'orientation',
                'allowedScreenIds',
                'boundNodeId',
                'powerBehaviors',
              ].includes(key)
            if (key === 'defaultScreenId') return !isStr(value)
            if (key === 'keepAwake' || key === 'attemptFullscreen') return typeof value !== 'boolean'
            if (key === 'orientation') return !['any', 'portrait', 'landscape'].includes(String(value))
            if (key === 'allowedScreenIds') return !Array.isArray(value) || !value.every(isStr)
            if (key === 'boundNodeId') return !isStr(value)
            if (key === 'powerBehaviors') return !isPowerBehaviorChoices(value)
            return true
          }))
      )
        return fail('Invalid device settings')
      break
    }
    case 'revoke-device':
      if (!isStr(parsed.id)) return fail('Invalid revoke-device')
      break
    case 'quit':
    case 'pair-heartbeat':
    case 'resume-pairing':
      break
    case 'action-result':
      if (!isStr(parsed.requestId) || typeof parsed.ok !== 'boolean') {
        return fail('action-result requires requestId and ok')
      }
      break
    case 'run-steps':
      if (!isStr(parsed.requestId) || !isStr(parsed.runId) || !isStr(parsed.key)) return fail('Invalid run-steps')
      break
    case 'action-state':
      if (!Array.isArray(parsed.states) || !parsed.states.every((e) => isObj(e) && isStr(e.key))) {
        return fail('action-state requires states, each with a key')
      }
      break
    case 'power-state':
      if (!isReportedPowerState(parsed.state)) return fail('Invalid power-state')
      break
    case 'client-info':
      if (!isClientInfo(parsed.client)) return fail('Invalid client-info')
      break
    case 'macro-trigger':
      if (!isStr(parsed.requestId) || !isStr(parsed.macroId)) return fail('macro-trigger has no requestId or macroId')
      if (
        parsed.value !== undefined &&
        parsed.value !== null &&
        !['boolean', 'number', 'string'].includes(typeof parsed.value)
      )
        return fail('macro-trigger value must be a boolean, number, string or null')
      break
    case 'view-screen':
      if (!isStr(parsed.screenId) && parsed.screenId !== null) return fail('Invalid screenId in view-screen')
      break
    default: {
      if (!isStateCommand(parsed as { type: string })) return fail(`There is no message of type ${parsed.type}`)
      const problem = COMMAND_PROBLEMS[parsed.type as StateCommand['type']](parsed)
      if (problem) return fail(problem)
    }
  }
  return parsed as unknown as ClientToMasterMessage | ActionServerToMasterMessage
}
