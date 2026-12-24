import { defineComponent, onMounted } from 'vue'
import type { PowerBehaviorProps } from '~/composables/usePowerBehaviors'

/**
 * Tells a program on this device the state. A page can't raise a system event,
 * but it can send a request to the machine it runs on.
 *
 * Sent as an image: the remote is on HTTPS, where WebKit blocks a `fetch` to an
 * `http:` address even on the device itself, but lets images from `localhost` through.
 */
export default defineComponent({
  props: ['state', 'prevState', 'settings'],
  setup(props: PowerBehaviorProps) {
    onMounted(() => {
      try {
        const url = new URL(String(props.settings.url))
        url.searchParams.set('state', props.state)
        new Image().src = url.href
      } catch (error) {
        console.warn(`[power] Not an address: ${props.settings.url}`, error)
      }
    })
    return () => null
  },
})
