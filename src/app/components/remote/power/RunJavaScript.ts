import { defineComponent, onMounted } from 'vue'
import { errorText } from '~~/packages/shared/errors'
import type { PowerBehaviorProps } from '~/composables/usePowerBehaviors'
import { useMacroStore } from '~/stores/macro'

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
  ...args: string[]
) => (state: string, prevState: string | undefined) => Promise<unknown>

/** Runs the user's code once, e.g. to call a kiosk browser's own screen controls. */
export default defineComponent({
  props: ['state', 'prevState', 'settings'],
  setup(props: PowerBehaviorProps) {
    const store = useMacroStore()
    onMounted(async () => {
      try {
        await new AsyncFunction('state', 'prevState', String(props.settings.code ?? ''))(props.state, props.prevState)
      } catch (error) {
        console.error('[power] JavaScript failed', error)
        store.reportActionError(`Power JavaScript failed: ${errorText(error)}`)
      }
    })
    return () => null
  },
})
