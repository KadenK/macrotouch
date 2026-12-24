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
 * Turns a raw socket frame into a typed message, or says why it can't.
 *
 * The types in `shared/protocol` are erased at build; nothing checks a message
 * that actually arrives off the network. This is that check.
 */

const fail = (message: string, details?: unknown): ProtocolError => ({
  code: 'invalid-message',
  message,
  ...(details === undefined ? {} : { details }),
})

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isStr = (v: unknown): v is string => typeof v === 'string'
const isPos = (v: unknown): boolean => isObj(v) && typeof v.row === 'number' && typeof v.column === 'number'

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

/** A macro/screen is checked for the fields the store actually dereferences. */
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
  typeof (v.size as Record<string, unknown>).rows === 'number' &&
  typeof (v.size as Record<string, unknown>).columns === 'number' &&
  Array.isArray(v.macroRows)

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

function validateCommand(m: Record<string, unknown>): StateCommand | ProtocolError {
  switch (m.type) {
    case 'update-plugin':
      if (
        !isStr(m.pluginId) ||
        (m.enabled !== undefined && typeof m.enabled !== 'boolean') ||
        (m.settings !== undefined && !isObj(m.settings))
      )
        return fail('Invalid update-plugin')
      return m as unknown as StateCommand
    case 'delete-plugin':
      if (!isStr(m.pluginId)) return fail('Invalid delete-plugin')
      return m as unknown as StateCommand
    case 'upsert-macro':
      if (!isMacro(m.macro)) return fail('upsert-macro requires a macro with an id')
      if (m.placement !== undefined) {
        const p = m.placement
        if (!isObj(p) || !isStr(p.screenId) || !isPos(p.position)) {
          return fail('upsert-macro placement requires screenId and position')
        }
      }
      return m as unknown as StateCommand
    case 'delete-macro':
      if (!isStr(m.screenId) || !isPos(m.position)) return fail('delete-macro requires screenId and position')
      return m as unknown as StateCommand
    case 'move-macro':
      if (!isStr(m.screenId) || !isPos(m.from) || !isPos(m.to)) {
        return fail('move-macro requires screenId, from and to')
      }
      return m as unknown as StateCommand
    case 'resize-macro':
      if (!isStr(m.screenId) || !isPos(m.position) || !isSpan(m.span) || (m.anchor !== undefined && !isPos(m.anchor))) {
        return fail('resize-macro requires screenId, position and a span of whole rows and columns')
      }
      return m as unknown as StateCommand
    case 'upsert-screen':
      if (!isScreen(m.screen)) return fail('upsert-screen requires a screen with id, size and macroRows')
      return m as unknown as StateCommand
    case 'delete-screen':
      if (!isStr(m.screenId)) return fail('delete-screen requires screenId')
      return m as unknown as StateCommand
    case 'update-settings':
      if (!isObj(m.settings)) return fail('update-settings requires a settings object')
      return m as unknown as StateCommand
    default:
      return fail(`Unknown message type: ${String(m.type)}`)
  }
}

export function parseClientMessage(raw: string): ClientToMasterMessage | ActionServerToMasterMessage | ProtocolError {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return fail('Message is not valid JSON')
  }

  if (!isObj(parsed)) return fail('Message is not an object')
  if (!isStr(parsed.type)) return fail('Message has no type')

  switch (parsed.type) {
    case 'hello': {
      if (typeof parsed.protocolVersion !== 'number') return fail('hello requires a numeric protocolVersion')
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
        return fail('remote hello screenId must be a string when present')
      }
      if (role === 'remote' && parsed.client !== undefined && !isClientInfo(parsed.client)) {
        return fail('Invalid client in remote hello')
      }
      return parsed as unknown as ClientToMasterMessage
    }
    case 'install-plugin':
      if (!isStr(parsed.requestId) || !isObj(parsed.files)) return fail('Invalid install-plugin')
      return parsed as unknown as ClientToMasterMessage
    case 'plugin-secrets':
      if (
        !isStr(parsed.pluginId) ||
        !isStr(parsed.nodeId) ||
        !isObj(parsed.values) ||
        !Object.values(parsed.values).every((v) => v === null || isStr(v))
      )
        return fail('Invalid plugin-secrets')
      return parsed as unknown as ClientToMasterMessage
    case 'list-options':
      if (
        !isStr(parsed.requestId) ||
        !isStr(parsed.actionId) ||
        !isStr(parsed.field) ||
        (parsed.nodeId !== undefined && !isStr(parsed.nodeId)) ||
        (parsed.parameters !== undefined && !isObj(parsed.parameters))
      )
        return fail('Invalid list-options')
      return parsed as unknown as ClientToMasterMessage
    case 'test-plugin':
      if (!isStr(parsed.requestId) || !isStr(parsed.pluginId) || (parsed.nodeId !== undefined && !isStr(parsed.nodeId)))
        return fail('Invalid test-plugin')
      return parsed as unknown as ClientToMasterMessage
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
                'orientation',
                'allowedScreenIds',
                'boundNodeId',
                'powerBehaviors',
              ].includes(key)
            if (key === 'defaultScreenId') return !isStr(value)
            if (key === 'keepAwake') return typeof value !== 'boolean'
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
      return parsed as unknown as ActionServerToMasterMessage
    case 'run-steps':
      if (!isStr(parsed.requestId) || !isStr(parsed.runId) || !isStr(parsed.key)) return fail('Invalid run-steps')
      return parsed as unknown as ActionServerToMasterMessage
    case 'action-state':
      if (!Array.isArray(parsed.states) || !parsed.states.every((e) => isObj(e) && isStr(e.key))) {
        return fail('action-state requires states, each with a key')
      }
      return parsed as unknown as ActionServerToMasterMessage
    case 'power-state':
      if (!isReportedPowerState(parsed.state)) return fail('Invalid power-state')
      return parsed as unknown as ActionServerToMasterMessage
    case 'client-info':
      if (!isClientInfo(parsed.client)) return fail('Invalid client-info')
      return parsed as unknown as ClientToMasterMessage
    case 'macro-trigger':
      if (!isStr(parsed.requestId)) return fail('macro-trigger requires requestId')
      if (!isStr(parsed.macroId)) return fail('macro-trigger requires macroId')
      if (
        parsed.value !== undefined &&
        parsed.value !== null &&
        !['boolean', 'number', 'string'].includes(typeof parsed.value)
      )
        return fail('macro-trigger value must be a boolean, number, string or null')
      return parsed as unknown as ClientToMasterMessage
    case 'view-screen':
      if (parsed.screenId !== null && !isStr(parsed.screenId)) {
        return fail('view-screen requires screenId as a string or null')
      }
      return parsed as unknown as ClientToMasterMessage
    default:
      return validateCommand(parsed) as ClientToMasterMessage | ProtocolError
  }
  return parsed as unknown as ClientToMasterMessage | ActionServerToMasterMessage
}
