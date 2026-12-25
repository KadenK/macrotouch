<template>
  <header class="app-header">
    <NuxtLink to="/editor" class="brand-link" aria-label="MacroTouch">
      <Icon class="logo" name="mt:logo" size="2rem" />
      <span class="brand">MacroTouch</span>
    </NuxtLink>

    <NavTabs class="header-tabs" aria-label="Main">
      <NavTab to="/editor">Home</NavTab>
      <NavTab to="/editor/devices">Devices</NavTab>
      <NavTab to="/editor/settings">Settings</NavTab>
    </NavTabs>

    <div class="header-actions">
      <UpdateNotice />

      <button
        v-if="desktopApp"
        type="button"
        class="btn btn-secondary open-macropad"
        title="Open the MacroPad in its own window"
        @click="desktopApp.openMacroPad()"
      >
        <Icon name="mdi:tablet-dashboard" size="1.1rem" />
        MacroPad
      </button>

      <ConnectionStatus inline />
    </div>
  </header>
</template>

<script lang="ts" setup>
import ConnectionStatus from '~/components/ConnectionStatus.vue'
import UpdateNotice from '~/components/update/UpdateNotice.vue'
import NavTab from '~/components/ui/NavTab.vue'
import NavTabs from '~/components/ui/NavTabs.vue'

/** Only there in the desktop app. In a browser, `/remote` can be opened in a tab of its own instead. */
const desktopApp = window.electronAPI
</script>

<style scoped>
.app-header {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  height: 3.5rem;
  padding: 0 var(--space-6);
  background: var(--color-surface);
  border-bottom: var(--border-width) solid var(--color-border);
}

.brand-link {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

/* The icon's glyphs span 28px of its 32px box; 2.4rem puts the "M" cap height at that same 28px. */
.brand {
  font-size: 2.4rem;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.02em;
  color: var(--color-primary);
}

.header-tabs {
  margin-left: var(--space-8);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  margin-left: auto;
}

.open-macropad {
  white-space: nowrap;
  padding: 0.35rem 0.85rem;
}

@media (max-width: 720px) {
  .app-header {
    padding: 0 var(--space-3);
  }

  .brand {
    display: none;
  }

  .header-tabs {
    margin-left: var(--space-2);
  }
}
</style>
