<template>
  <div class="app-shell">
    <AppHeader />
    <NotPaired />
    <main class="app-main">
      <slot />
    </main>
  </div>
</template>

<script lang="ts" setup>
import AppHeader from '~/components/layout/AppHeader.vue'
import NotPaired from '~/components/NotPaired.vue'
</script>

<style scoped>
.app-shell {
  display: flex;
  flex-direction: column;
  height: 100vh;
}

/* Without what a phone's address bar covers. */
@supports (height: 100dvh) {
  .app-shell {
    height: 100dvh;
  }
}

.app-main {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-6);
}
</style>
