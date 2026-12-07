<template>
  <div class="plain-layout">
    <slot />
  </div>
</template>

<style scoped>
/* For the pages before pairing: no header, and no connection to report on. */
.plain-layout {
  width: 100%;
  min-height: 100vh;
  box-sizing: border-box;
  background: var(--color-canvas);
  color: var(--color-ink);
}
</style>
