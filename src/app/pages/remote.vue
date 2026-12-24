<template>
  <div
    class="screen-page"
    :class="{ 'screen-page--rotated': rotated }"
    :style="{ backgroundColor: pageBackground }"
    @pointerdown="onSwipeStart"
    @pointermove="onSwipeMove"
    @pointerup="onSwipeEnd"
    @touchstart="onSwipeStart"
    @touchmove="onSwipeMove"
    @touchend="onSwipeEnd"
    @click.capture="onCaptureClick"
  >
    <Screen v-if="currentScreenId" :screen-id="currentScreenId" :editable="false" />
    <div v-else class="empty-state">
      {{ store.isReady ? 'No screens are shared with this device.' : 'Connecting to MacroTouch…' }}
    </div>

    <template v-if="!settings.swipeToChangeScreens && screenList.length > 1">
      <button class="nav-arrow nav-arrow--left" aria-label="Previous screen" @click.stop="cycleScreen(-1)">‹</button>
      <button class="nav-arrow nav-arrow--right" aria-label="Next screen" @click.stop="cycleScreen(1)">›</button>
    </template>

    <!-- Keeps the display awake where the Wake Lock API is missing. Only loaded while needed. -->
    <video
      v-if="showWakeVideo"
      ref="wakeVideo"
      class="wake-video"
      muted
      playsinline
      loop
      autoplay
      aria-hidden="true"
      tabindex="-1"
    >
      <source src="/wake.webm" type="video/webm" />
      <source src="/wake.mp4" type="video/mp4" />
    </video>

    <transition name="toast-fade">
      <div v-if="toastMessage" class="toast" role="status">{{ toastMessage }}</div>
    </transition>

    <div
      v-if="showFullscreenHint"
      class="fullscreen-hint"
      @pointerdown="onFullscreenHintGesture"
      @touchstart="onFullscreenHintGesture"
      @click="onFullscreenHintGesture"
    ></div>

    <PowerBehaviors />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useMacroStore } from '~/stores/macro'
import { useDevicesStore } from '~/stores/devices'
import Screen from '~/components/screen/screen.vue'
import PowerBehaviors from '~/components/remote/PowerBehaviors.vue'
import { wakeLockReleases } from '~/composables/usePowerBehaviors'
import { isMobileDevice } from '~/utils/isMobileDevice'
import { colorToHex } from '~~/packages/shared/types'

definePageMeta({
  layout: 'screen',
})

const store = useMacroStore()
const { settings } = storeToRefs(store)
const { device } = storeToRefs(useDevicesStore())

/** The desktop app's MacroPad window, which stays a window: fullscreen would hide the editor next to it. */
const route = useRoute()
const inDesktopWindow = computed(() => route.query.desktop === '1')

const currentScreenId = ref('')
const screenList = computed(() => store.getScreenList())

/** This device's default screen when it may see it, otherwise the first one. The master already hides the rest. */
const initialScreenId = () => {
  const wanted = device.value?.settings.defaultScreenId
  return screenList.value.find((s) => s.id === wanted)?.id ?? screenList.value[0]?.id ?? ''
}
const pageBackground = computed(() => {
  const screen = store.screens[currentScreenId.value]
  return screen ? colorToHex(screen.backgroundColor) : undefined
})

const toastMessage = ref('')
const showFullscreenHint = ref(false)
let toastTimeout: number | null = null
let removeFullscreenChangeListener: (() => void) | null = null

/**
 * A swipe along the rotated layout's horizontal runs down the real screen, so
 * map real movement onto what the user sees.
 */
const visualDelta = (dx: number, dy: number) => (rotated.value ? { x: dy, y: -dx } : { x: dx, y: dy })

let swipeStartX = 0
let swipeStartY = 0
let swipeStartTime = 0
let onSlider = false
const isSwiping = ref(false)

const showToast = (message: string, duration = 3000) => {
  toastMessage.value = message
  if (toastTimeout) {
    clearTimeout(toastTimeout)
  }
  toastTimeout = window.setTimeout(() => {
    toastMessage.value = ''
    toastTimeout = null
  }, duration)
}

const hideFullscreenHint = () => {
  showFullscreenHint.value = false
}

const cycleScreen = (direction: 1 | -1) => {
  if (!screenList.value.length) return
  if (!currentScreenId.value) {
    currentScreenId.value = screenList.value[0]?.id ?? ''
    return
  }

  const currentIndex = screenList.value.findIndex((s) => s.id === currentScreenId.value)
  if (currentIndex === -1) {
    currentScreenId.value = screenList.value[0]?.id ?? ''
    return
  }

  const nextIndex = (currentIndex + direction + screenList.value.length) % screenList.value.length
  const nextScreen = screenList.value[nextIndex]
  if (!nextScreen) return

  currentScreenId.value = nextScreen.id
  showToast(`Screen: ${nextScreen.name}`, 1000)
}

const onSwipeStart = (event: TouchEvent | PointerEvent) => {
  // Dragging a slider, a plugin's included, is not a swipe. Its element may be inside a shadow root.
  onSlider = event.composedPath().some((el) => el instanceof Element && el.getAttribute('role') === 'slider')
  if (event instanceof TouchEvent) {
    if (!event.touches.length) return
    const touch = event.touches[0]
    if (!touch) return
    swipeStartX = touch.clientX
    swipeStartY = touch.clientY
  } else {
    swipeStartX = event.clientX
    swipeStartY = event.clientY
  }
  swipeStartTime = Date.now()
  // A new gesture starts clean. Otherwise a drag that never completed a swipe
  // leaves the flag set and the next tap is swallowed.
  isSwiping.value = false
}

const onSwipeMove = (event: TouchEvent | PointerEvent) => {
  // A mouse also moves with no button down.
  if (swipeStartTime === 0 || onSlider) return
  let moveX = 0
  let moveY = 0

  if (event instanceof TouchEvent) {
    if (!event.touches.length) return
    const touch = event.touches[0]
    if (!touch) return
    moveX = touch.clientX
    moveY = touch.clientY
  } else {
    moveX = event.clientX
    moveY = event.clientY
  }

  const { x: deltaX, y: deltaY } = visualDelta(moveX - swipeStartX, moveY - swipeStartY)

  if (Math.abs(deltaX) > 10 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5) {
    isSwiping.value = true
  }
}

const onSwipeEnd = (event: TouchEvent | PointerEvent) => {
  if (swipeStartTime === 0 || onSlider) return

  let endX = 0
  let endY = 0

  if (event instanceof TouchEvent) {
    if (!event.changedTouches.length) return
    const touch = event.changedTouches[0]
    if (!touch) return
    endX = touch.clientX
    endY = touch.clientY
  } else {
    endX = event.clientX
    endY = event.clientY
  }

  const { x: deltaX, y: deltaY } = visualDelta(endX - swipeStartX, endY - swipeStartY)
  const deltaTime = Date.now() - swipeStartTime

  swipeStartTime = 0

  if (!settings.value.swipeToChangeScreens) return

  if (deltaTime > 600) return
  if (Math.abs(deltaX) < 60) return
  if (Math.abs(deltaX) <= Math.abs(deltaY) * 1.5) return

  if (deltaX < 0) {
    cycleScreen(1)
  } else {
    cycleScreen(-1)
  }

  setTimeout(() => {
    isSwiping.value = false
  }, 0)
}

/** Arrow keys change screens, unless something that has the focus uses them. */
const onKeydown = (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
  if (screenList.value.length < 2 || event.composedPath().some((el) => el instanceof HTMLInputElement)) return
  if (event.key === 'ArrowLeft') cycleScreen(-1)
  else if (event.key === 'ArrowRight') cycleScreen(1)
}

const onCaptureClick = (event: MouseEvent) => {
  // A click from the keyboard or a screen reader has no detail, and is never the end of a swipe.
  if (isSwiping.value && event.detail > 0) {
    event.preventDefault()
    event.stopImmediatePropagation()
    isSwiping.value = false
  }
}

const onFullscreenHintGesture = async () => {
  if (await tryEnterFullscreen()) toastMessage.value = ''
  // Refused too, or a browser that says it can and doesn't would never let a tap through to a macro.
  hideFullscreenHint()
}

const tryEnterFullscreen = async () => {
  if (!('fullscreenEnabled' in document) || !document.fullscreenEnabled) {
    return false
  }

  if (document.fullscreenElement) {
    return true
  }

  const request = async (el: Element) => {
    try {
      await el.requestFullscreen?.({ navigationUI: 'hide' })
      return true
    } catch {
      return false
    }
  }

  if (await request(document.documentElement)) {
    return true
  }

  if (await request(document.body)) {
    return true
  }

  return false
}

/** One tap can put both the document and its body in fullscreen, and each exit only undoes one. */
const leaveFullscreen = async () => {
  try {
    while (document.fullscreenElement) await document.exitFullscreen()
  } catch {
    // The browser refused, or is already out.
  }
}

const requestFullscreenOnGesture = () => {
  if (!('fullscreenEnabled' in document) || !document.fullscreenEnabled) {
    return
  }

  showFullscreenHint.value = true
  showToast('Tap anywhere to enter fullscreen')

  document.addEventListener('pointerdown', onUserGesture, { once: true, capture: true })
  document.addEventListener('touchstart', onUserGesture, { once: true, capture: true })
  document.addEventListener('click', onUserGesture, { once: true, capture: true })
}

const onUserGesture = async () => {
  if (await tryEnterFullscreen()) stopFullscreenRequest()
}

const stopFullscreenRequest = () => {
  if (showFullscreenHint.value) toastMessage.value = ''
  hideFullscreenHint()
  document.removeEventListener('pointerdown', onUserGesture, { capture: true })
  document.removeEventListener('touchstart', onUserGesture, { capture: true })
  document.removeEventListener('click', onUserGesture, { capture: true })
}

// --- This device's own settings, applied live as the master updates them ---

const keepAwake = computed(() => !wakeLockReleases.value && (device.value?.settings.keepAwake ?? false))
const orientation = computed(() => device.value?.settings.orientation ?? 'any')

// Keep awake: the Wake Lock API needs a secure context. Elsewhere (plain http
// on a LAN) a tiny muted looping video does the same job.
const wakeLockAvailable = () => window.isSecureContext && 'wakeLock' in navigator
const showWakeVideo = ref(false)
const wakeVideo = ref<HTMLVideoElement | null>(null)
let wakeLock: WakeLockSentinel | null = null
let mounted = true

const acquireWakeLock = async () => {
  if (wakeLock || document.visibilityState !== 'visible') return
  try {
    const lock = await navigator.wakeLock.request('screen')
    // Turned off, or the page left, while the browser was deciding.
    if (!keepAwake.value || !mounted) return void lock.release()
    wakeLock = lock
    showWakeVideo.value = false
    lock.addEventListener('release', () => (wakeLock = null))
  } catch {
    // Refused (low battery, no permission). The video may still do it, and the next visibility change asks again.
    if (keepAwake.value && mounted) await startWakeVideo()
  }
}

const releaseWakeLock = () => {
  void wakeLock?.release().catch(() => {})
  wakeLock = null
}

const playWakeVideo = () => {
  const video = wakeVideo.value
  if (!video) return
  video.muted = true
  video.play().catch(() => {
    // Autoplay is blocked until the first tap; onFirstTap tries again.
  })
}

const startWakeVideo = async () => {
  showWakeVideo.value = true
  await nextTick()
  playWakeVideo()
}

const onFirstTap = () => {
  if (showWakeVideo.value) playWakeVideo()
}

const onVisibilityChange = () => {
  if (!keepAwake.value) return
  if (wakeLockAvailable()) void acquireWakeLock()
  else playWakeVideo()
}

watch(
  keepAwake,
  async (on) => {
    if (on && wakeLockAvailable()) {
      showWakeVideo.value = false
      await acquireWakeLock()
    } else if (on) {
      await startWakeVideo()
    } else {
      showWakeVideo.value = false
      releaseWakeLock()
    }
  },
  { immediate: true },
)

/** Off until the master has sent this device's record, which may say no. */
const attemptFullscreen = computed(
  () => !!device.value && !inDesktopWindow.value && (device.value.settings.attemptFullscreen ?? isMobileDevice),
)

watch(
  attemptFullscreen,
  async (on, wasOn) => {
    if (on) {
      const entered = await tryEnterFullscreen()
      if (!entered && attemptFullscreen.value && mounted) requestFullscreenOnGesture()
    } else if (wasOn) {
      stopFullscreenRequest()
      await leaveFullscreen()
    }
  },
  { immediate: true },
)

// Orientation: lock it where the browser allows (mainly fullscreen on Android),
// otherwise rotate the layout when the viewport disagrees.
const viewportPortrait = ref(true)
const orientationLocked = ref(false)
const rotated = computed(
  () =>
    orientation.value !== 'any' &&
    !orientationLocked.value &&
    (orientation.value === 'portrait') !== viewportPortrait.value,
)

const updateViewport = () => {
  viewportPortrait.value = window.innerHeight >= window.innerWidth
}

const applyOrientation = async (setting: string) => {
  orientationLocked.value = false
  const lock = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }
  try {
    if (setting === 'any') lock?.unlock?.()
    else if (lock?.lock) {
      await lock.lock(setting)
      orientationLocked.value = true
    }
  } catch {
    // Not allowed here: the layout rotates instead.
  }
}

watch(orientation, (setting) => void applyOrientation(setting))

onMounted(() => {
  updateViewport()
  window.addEventListener('resize', updateViewport)
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('visibilitychange', onVisibilityChange)
  document.addEventListener('pointerdown', onFirstTap, { capture: true })
  void applyOrientation(orientation.value)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', updateViewport)
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  document.removeEventListener('pointerdown', onFirstTap, { capture: true })
  mounted = false
  stopFullscreenRequest()
  releaseWakeLock()
  if (orientationLocked.value) screen.orientation?.unlock?.()
})

onMounted(() => {
  if (!store.isReady) {
    const stop = watch(
      () => store.isReady,
      (ready) => {
        if (ready) {
          stop()
          if (screenList.value.length) {
            currentScreenId.value = initialScreenId()
          }
        }
      },
    )
  } else if (screenList.value.length) {
    currentScreenId.value = initialScreenId()
  }

  const onFullscreenChange = () => {
    if (document.fullscreenElement) {
      hideFullscreenHint()
      toastMessage.value = ''
    }
  }

  document.addEventListener('fullscreenchange', onFullscreenChange)
  removeFullscreenChangeListener = () => {
    document.removeEventListener('fullscreenchange', onFullscreenChange)
  }
})

onBeforeUnmount(() => {
  if (toastTimeout !== null) clearTimeout(toastTimeout)
  removeFullscreenChangeListener?.()
  store.setViewedScreen(null)
})

watch(
  () => store.actionError,
  (error) => {
    if (error) showToast(error.message)
  },
)

// Tells the master which screen's stateful actions to watch.
watch(currentScreenId, (id) => store.setViewedScreen(id || null), { immediate: true })

watch(screenList, (list) => {
  if (!list.some((screen) => screen.id === currentScreenId.value)) currentScreenId.value = initialScreenId()
})
</script>

<style scoped>
/* What the grid sizes itself to. */
.screen-page {
  --view-width: 100vw;
  --view-height: 100vh;
  width: 100%;
  height: 100%;
  max-width: 100%;
  touch-action: pan-y;
  max-height: 100%;
  padding: 0;
  box-sizing: border-box;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
}

.screen-page--rotated {
  --view-width: 100vh;
  --view-height: 100vw;
  position: fixed;
  top: 0;
  left: 0;
  width: 100vh;
  height: 100vw;
  max-width: none;
  max-height: none;
  transform-origin: top left;
  transform: translateX(100vw) rotate(90deg);
}

/* Without what a phone's address bar covers. */
@supports (height: 100dvh) {
  .screen-page {
    --view-height: 100dvh;
  }

  .screen-page--rotated {
    --view-width: 100dvh;
    --view-height: 100vw;
    width: 100dvh;
  }
}

/* Not display:none, which some browsers will not play. */
.wake-video {
  position: fixed;
  right: 0;
  bottom: 0;
  width: 2px;
  height: 2px;
  opacity: 0.01;
  pointer-events: none;
}

.empty-state {
  color: #6b7280;
}

.nav-arrow {
  position: fixed;
  top: 50%;
  transform: translateY(-50%);
  z-index: 100;
  background: rgba(0, 0, 0, 0.25);
  color: white;
  border: none;
  border-radius: 50%;
  width: 2.75rem;
  height: 2.75rem;
  font-size: 1.75rem;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.15s ease;

  &:hover {
    background: rgba(0, 0, 0, 0.45);
  }

  &:active {
    background: rgba(0, 0, 0, 0.6);
  }
}

.nav-arrow--left {
  left: 0.75rem;
}

.nav-arrow--right {
  right: 0.75rem;
}

.toast {
  position: fixed;
  left: 50%;
  bottom: 1.25rem;
  transform: translateX(-50%);
  max-width: 90vw;
  padding: 0.75rem 1.1rem;
  background: var(--color-surface);
  color: var(--color-text-strong);
  border: 1px solid var(--color-border-strong);
  border-radius: 1rem;
  overflow-wrap: anywhere;
  font-size: 0.9rem;
  text-align: center;
  z-index: 9999;
  pointer-events: none;
}

.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: opacity 180ms ease;
}

.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
}

.fullscreen-hint {
  position: fixed;
  inset: 0;
  z-index: 9998;
  background: transparent;
  touch-action: manipulation;
}
</style>
