import { computed, defineComponent, h, markRaw, ref, shallowRef, type Component } from 'vue'
import { version } from '~~/package.json'
import { ActionType } from '~~/packages/shared/types/action'
import type { InstalledPlugin } from '~~/packages/shared/types/plugin'
import { AWAY_STATES, type ClientInfo, type PowerBehaviorInfo, type PowerState } from '~~/packages/shared/types/power'
import PluginElement from '~/components/macro/PluginElement.vue'
import BlankScreen from '~/components/remote/power/BlankScreen.vue'
import BroadcastOnSystem from '~/components/remote/power/BroadcastOnSystem'
import ReleaseWakeLock from '~/components/remote/power/ReleaseWakeLock'
import RunJavaScript from '~/components/remote/power/RunJavaScript'
import { isMobileDevice } from '~/utils/isMobileDevice'

/**
 * What this web client can do when the computer it follows changes state: its
 * own behaviors, and those of plugins whose `ui.mjs` has loaded.
 *
 * Each is a component that does its work while it is mounted: on mounting for
 * a `change` behavior, until unmounting for a `held` one.
 */
export interface PowerBehavior extends PowerBehaviorInfo {
  component: Component<PowerBehaviorProps>
}
export interface PowerBehaviorProps {
  state: PowerState
  /** Undefined for the first state since the page loaded or began following the computer. */
  prevState?: PowerState
  settings: Record<string, unknown>
}

const standardBehaviors: PowerBehavior[] = [
  {
    id: 'blank-screen',
    label: 'Blank screen',
    description: 'Goes black. A tap shows the screen for 30 seconds.',
    defaultStates: [...AWAY_STATES],
    component: BlankScreen,
  },
  {
    id: 'release-wake-lock',
    label: 'Release wake lock',
    description: 'Pauses Keep awake, so the device can turn its own display off.',
    defaultStates: [...AWAY_STATES],
    component: ReleaseWakeLock,
  },
  {
    id: 'broadcast-on-system',
    label: 'Broadcast on system',
    description: 'Sends each new state to a helper program on the device.',
    mode: 'change',
    settings: [
      {
        key: 'url',
        label: 'Address',
        type: ActionType.String,
        // Not 127.0.0.1, which some WebKit versions block from an HTTPS page.
        default: 'http://localhost:4330/',
        hint: 'Gets ?state= with active, screen-off, asleep or offline',
      },
    ],
    component: BroadcastOnSystem,
  },
  {
    id: 'run-javascript',
    label: 'Run JavaScript',
    description: 'Runs your code in the page with each new state.',
    mode: 'change',
    settings: [
      {
        key: 'code',
        label: 'Code',
        type: ActionType.String,
        multiline: true,
        prefix: [
          "const state = … // 'active' | 'screen-off' | 'asleep' | 'offline'",
          'const prevState = … // the previous state, or undefined if unknown',
        ].join('\n'),
      },
    ],
    component: RunJavaScript,
  },
]
const pluginBehaviors = shallowRef<PowerBehavior[]>([])
/**
 * The component of each plugin behavior, by plugin version and element. The same one is used again when only
 * a plugin's settings change, since a new one would remount, and so rerun, a behavior in effect.
 */
const behaviorComponents = new Map<string, Component<PowerBehaviorProps>>()

function behaviorComponent(plugin: InstalledPlugin, element: string) {
  const key = `${plugin.id}@${plugin.sha256}/${element}`
  let component = behaviorComponents.get(key)
  if (!component) {
    component = markRaw(
      defineComponent({
        props: ['state', 'prevState', 'settings'],
        setup: (props) => () => h(PluginElement, { tag: element, properties: { ...props } }),
      }),
    )
    behaviorComponents.set(key, component)
  }
  return component
}

export const powerBehaviors = computed(() => [...standardBehaviors, ...pluginBehaviors.value])

/** Register the behaviors of plugins whose `ui.mjs` has loaded. */
export function setPluginPowerBehaviors(plugins: InstalledPlugin[]) {
  pluginBehaviors.value = plugins.flatMap((plugin) =>
    (plugin.powerBehaviors ?? []).map(({ element, ...info }) => ({
      ...info,
      id: `${plugin.id}/${info.id}`,
      label: `${info.label} (${plugin.label})`,
      component: behaviorComponent(plugin, element),
    })),
  )
}

/** What this client tells the master about itself. */
export const clientInfo = computed<ClientInfo>(() => ({
  type: 'web',
  version,
  mobile: isMobileDevice,
  powerBehaviors: powerBehaviors.value.map(({ component: _component, ...info }) => info),
}))

/** How many mounted behaviors want the display free to turn off, whatever Keep awake says. */
export const wakeLockReleases = ref(0)
