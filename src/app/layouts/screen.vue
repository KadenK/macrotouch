<template>
  <main class="screen-layout">
    <ConnectionStatus />
    <NotPaired />
    <slot />
  </main>
</template>

<script lang="ts" setup></script>

<style lang="postcss" scoped>
.screen-layout {
  width: 100vw;
  height: 100vh;
  max-width: 100vw;
  max-height: 100vh;
  box-sizing: border-box;
  overflow: hidden;
  position: relative;
}

/* Without what a phone's address bar covers. */
@supports (height: 100dvh) {
  .screen-layout {
    height: 100dvh;
    max-height: 100dvh;
  }
}
</style>
