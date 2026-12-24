/**
 * Whether this is a phone or tablet. A tablet may ask for desktop pages and hide what it is (iPadOS calls
 * itself a Mac, Chrome on Android a Linux computer), so a touchscreen as the main pointer counts too.
 */
export const isMobileDevice =
  /Android|iPhone|iPad|iPod|Mobile/.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 &&
    (/Macintosh/.test(navigator.userAgent) || window.matchMedia('(pointer: coarse)').matches))
