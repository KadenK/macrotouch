import {
  PLUGIN_API_VERSION,
  isFaceManifest,
  isPluginPowerBehaviorManifest,
  isPortablePluginPath,
  isSafePluginPath,
  validatePluginFiles,
  type PluginFiles,
  type PluginManifest,
} from './types/plugin'

/** Where a plugin's server code is when its manifest doesn't say. */
export const DEFAULT_SERVER_ENTRY = 'server.mjs'

const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const strings = (x: unknown): boolean => Array.isArray(x) && x.every((v) => typeof v === 'string')
const platforms = (x: unknown): boolean =>
  strings(x) && (x as string[]).every((v) => ['linux', 'darwin', 'win32'].includes(v))

const perOS = (value: unknown): boolean => {
  const scalar = (v: unknown): boolean => typeof v === 'string' || strings(v)
  return (
    scalar(value) ||
    (object(value) &&
      Object.entries(value).every(([key, v]) => ['linux', 'darwin', 'win32', 'default'].includes(key) && scalar(v)))
  )
}
const check = (value: unknown): boolean => {
  if (
    !object(value) ||
    (value.message !== undefined && typeof value.message !== 'string') ||
    (value.hint !== undefined && typeof value.hint !== 'string')
  )
    return false
  if ('anyOf' in value) return Array.isArray(value.anyOf) && value.anyOf.every(check)
  if ('allOf' in value) return Array.isArray(value.allOf) && value.allOf.every(check)
  if ('not' in value) return check(value.not)
  switch (value.type) {
    case 'command':
      return (
        perOS(value.name) &&
        (value.args === undefined || strings(value.args)) &&
        (value.exitCode === undefined || typeof value.exitCode === 'number') &&
        (value.outputMatches === undefined || typeof value.outputMatches === 'string')
      )
    case 'file':
    case 'dir':
      return perOS(value.path)
    case 'process':
      return perOS(value.name)
    case 'env':
      return typeof value.name === 'string'
    case 'registry':
      return typeof value.key === 'string' && (value.value === undefined || typeof value.value === 'string')
    case 'http':
      return (
        typeof value.url === 'string' &&
        (value.status === undefined || typeof value.status === 'number') &&
        (value.timeoutMs === undefined || typeof value.timeoutMs === 'number')
      )
    case 'setting':
      return typeof value.key === 'string'
    default:
      return false
  }
}
const ref = (value: unknown): boolean => typeof value === 'string' || check(value)

/** Reject malformed package metadata before it reaches the host. */
export function readManifest(pkg: unknown): PluginManifest {
  if (!object(pkg) || typeof pkg.name !== 'string' || typeof pkg.version !== 'string' || !object(pkg.macrotouch))
    throw new Error('Invalid plugin package: name, version and macrotouch are required')
  const m = pkg.macrotouch
  const fail = (field: string): never => {
    throw new Error(`Invalid plugin manifest: ${field}`)
  }
  if (typeof m.id !== 'string' || !/^[a-z0-9-]+$/.test(m.id)) fail('id')
  if (typeof m.label !== 'string') fail('label')
  if (!Number.isInteger(m.apiVersion) || Number(m.apiVersion) < 1) fail('apiVersion')
  if (Number(m.apiVersion) > PLUGIN_API_VERSION)
    throw new Error(
      `This plugin needs a newer MacroTouch (plugin API ${m.apiVersion}, this one has ${PLUGIN_API_VERSION})`,
    )
  for (const key of ['server', 'ui', 'icon']) if (m[key] !== undefined && typeof m[key] !== 'string') fail(key)
  if (m.platforms !== undefined && !platforms(m.platforms)) fail('platforms')
  for (const key of ['requires', 'ready'])
    if (m[key] !== undefined && (!Array.isArray(m[key]) || !(m[key] as unknown[]).every((v) => ref(v)))) fail(key)
  if (m.checks !== undefined && (!object(m.checks) || !Object.values(m.checks).every(check))) fail('checks')
  if (m.actions !== undefined) {
    if (!object(m.actions)) fail('actions')
    for (const action of Object.values(m.actions as Record<string, unknown>)) {
      if (!object(action)) return fail('actions')
      if (action.platforms !== undefined && !platforms(action.platforms)) fail('action platforms')
      for (const key of ['group', 'description', 'icon'])
        if (action[key] !== undefined && typeof action[key] !== 'string') fail(`action ${key}`)
      for (const key of ['requires', 'ready'])
        if (
          action[key] !== undefined &&
          (!Array.isArray(action[key]) || !(action[key] as unknown[]).every((v) => ref(v)))
        )
          fail(`action ${key}`)
    }
  }
  if (
    m.settings !== undefined &&
    (!Array.isArray(m.settings) ||
      !m.settings.every(
        (s: unknown) =>
          object(s) &&
          typeof s.key === 'string' &&
          typeof s.label === 'string' &&
          ['string', 'enum', 'boolean', 'number'].includes(s.type as string) &&
          (s.options === undefined || strings(s.options)) &&
          (s.secret === undefined || typeof s.secret === 'boolean') &&
          (s.required === undefined || typeof s.required === 'boolean'),
      ))
  )
    fail('settings')
  if (m.faces !== undefined && (!Array.isArray(m.faces) || !m.faces.every(isFaceManifest))) fail('faces')
  if (
    m.powerBehaviors !== undefined &&
    (!Array.isArray(m.powerBehaviors) || !m.powerBehaviors.every(isPluginPowerBehaviorManifest))
  )
    fail('powerBehaviors')
  return { ...m, version: pkg.version } as unknown as PluginManifest
}

/**
 * The server entry of a plugin, or undefined when it has only a UI (faces, power behaviors) and no server code.
 * `has` says whether the plugin has a file. Throws when an entry is missing.
 */
export function serverEntry(manifest: PluginManifest, has: (file: string) => boolean): string | undefined {
  const server = manifest.server ?? DEFAULT_SERVER_ENTRY
  if (!isSafePluginPath(server)) throw new Error('Invalid plugin server path')
  if (has(server)) return server
  if (manifest.ui && !manifest.server) return undefined
  throw new Error(`Missing plugin server entry: ${server}`)
}

/**
 * Everything that decides whether a package can be used. The master (before saying "installed") and each action
 * server (before unpacking) both ask here, so they never disagree. Throws with the reason.
 */
export function readPackage(files: PluginFiles): PluginManifest {
  const validation = validatePluginFiles(files)
  if (!validation.ok) throw new Error(validation.error)
  const manifest = readManifest(JSON.parse(Buffer.from(files['package.json']!, 'base64').toString('utf8')))
  if (manifest.id.startsWith('core-')) throw new Error('Plugin ids starting with core- are reserved')
  const has = (file: string) => Object.hasOwn(files, file)
  serverEntry(manifest, has)
  if (manifest.ui && (!isSafePluginPath(manifest.ui) || !has(manifest.ui)))
    throw new Error(`Missing plugin UI entry: ${manifest.ui}`)
  return manifest
}

/**
 * As `readPackage`, for one that is being packed or installed: also refuses names that Windows can't have.
 * Packages installed before that was checked, and those in older backups, go on working where they can.
 */
export function readNewPackage(files: PluginFiles): PluginManifest {
  const manifest = readPackage(files)
  for (const name of [manifest.id, ...Object.keys(files)])
    if (!isPortablePluginPath(name)) throw new Error(`Windows can't have a file or folder named ${name}`)
  return manifest
}
