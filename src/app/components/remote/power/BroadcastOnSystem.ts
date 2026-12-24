import { defineComponent, onBeforeUnmount, onMounted } from 'vue'
import type { PowerBehaviorProps } from '~/composables/usePowerBehaviors'

/** The gaps between tries, about a minute in all: at startup the browser may well be up before the helper. */
const RETRY_MS = [1000, 2000, 4000, 8000, 16_000, 32_000]

/**
 * Tells a program on this device the state. A page can't raise a system event,
 * but it can send a request to the machine it runs on.
 */
export default defineComponent({
  props: ['state', 'prevState', 'settings'],
  setup(props: PowerBehaviorProps) {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let retries = 0

    async function send() {
      const url = String(props.settings.url)
      try {
        // `no-cors`: the answer isn't needed, so the helper needn't allow this page to read it.
        await fetch(url, {
          method: 'POST',
          mode: 'no-cors',
          body: JSON.stringify({ state: props.state }),
          signal: abort.signal,
        })
      } catch (error) {
        if (abort.signal.aborted) return
        const delay = RETRY_MS[retries++]
        if (delay !== undefined) timer = setTimeout(send, delay)
        // Nothing is listening. The next state gets a fresh start.
        else console.warn(`[power] Could not reach ${url}, giving up until the state changes`, error)
      }
    }

    onMounted(send)
    onBeforeUnmount(() => {
      abort.abort()
      clearTimeout(timer)
    })
    return () => null
  },
})
