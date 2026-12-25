<template>
  <div v-if="update?.latest" class="update-notice">
    <button
      v-if="busy || update.notice"
      type="button"
      class="btn btn-primary open-update"
      :title="`MacroTouch ${update.latest.version} is available`"
      :aria-label="busy ? 'Updating…' : 'Update'"
      @click="dialogOpen = true"
    >
      <Icon name="mdi:download" size="1.1rem" />
      <span class="open-update-text">{{ busy ? 'Updating…' : 'Update' }}</span>
    </button>

    <Modal v-model="dialogOpen" :title="`MacroTouch ${update.latest.version} is available`">
      <div class="update-body">
        <p class="note">
          You have {{ update.current }}.
          <template v-if="update.canInstall">
            To update, MacroTouch closes and opens again. Running macros stop, and your devices reconnect by themselves.
          </template>
          <template v-else>This copy can't update itself, so you have to download the new version.</template>
        </p>

        <section v-for="release in update.latest.releases" :key="release.version" class="release">
          <h3 v-if="update.latest.releases.length > 1" class="release-title">
            {{ release.version }} <small>{{ new Date(release.date).toLocaleDateString() }}</small>
          </h3>
          <ReleaseNotes :text="release.notes" :base="`${release.url.replace('/releases/tag/', '/blob/')}/`" />
        </section>
      </div>

      <template #footer>
        <div v-if="busy" class="progress">
          <div class="progress-text">
            <span role="status">{{ statusText }}</span>
            <span v-if="update.status === 'downloading'">{{ update.progress }}%</span>
          </div>
          <progress
            :value="update.status === 'downloading' ? update.progress : undefined"
            max="100"
            :aria-label="statusText"
          />
        </div>
        <p v-else-if="update.error" class="error" role="alert">{{ update.error }}</p>

        <div class="actions">
          <button
            v-if="update.status === 'downloading'"
            type="button"
            class="btn btn-secondary"
            @click="desktopApp?.cancelUpdate()"
          >
            Cancel
          </button>
          <template v-else-if="!busy">
            <button type="button" class="btn btn-secondary skip" @click="dismiss('skipUpdate')">
              Skip this version
            </button>
            <button type="button" class="btn btn-secondary" @click="dismiss('postponeUpdate')">Later</button>
            <button v-if="update.canInstall" type="button" class="btn btn-primary" @click="desktopApp?.installUpdate()">
              {{ update.error ? 'Try again' : 'Update and restart' }}
            </button>
            <a v-else class="btn btn-primary" :href="update.latest.url" target="_blank" rel="noreferrer">Download</a>
          </template>
        </div>
      </template>
    </Modal>
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import Modal from '~/components/ui/Modal.vue'
import ReleaseNotes from '~/components/update/ReleaseNotes.vue'
import { useUpdate } from '~/composables/useUpdate'

const { update, dialogOpen, desktopApp } = useUpdate()

// The tray menu opens the editor with this.
if ('update' in useRoute().query) dialogOpen.value = true

const STATUS_TEXT = {
  idle: '',
  downloading: 'Downloading…',
  installing: 'Installing… Your system may ask for your password.',
  restarting: 'Restarting…',
}
const statusText = computed(() => STATUS_TEXT[update.value?.status ?? 'idle'])
const busy = computed(() => !!statusText.value)

function dismiss(choice: 'skipUpdate' | 'postponeUpdate') {
  dialogOpen.value = false
  desktopApp?.[choice]()
}
</script>

<style scoped>
.open-update {
  white-space: nowrap;
  padding: 0.35rem 0.85rem;
}

/* The smallest window has no room for it beside the other buttons. */
@media (max-width: 920px) {
  .open-update-text {
    display: none;
  }
}

.update-body {
  padding: 0 1.5rem;
}

.note {
  margin-bottom: var(--space-3);
  color: var(--color-text-subtle);
  font-size: var(--text-sm);
}

.release {
  padding: var(--space-4);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-canvas);
}

.release + .release {
  margin-top: var(--space-3);
}

.release-title {
  margin-bottom: var(--space-3);
  font-size: var(--text-base);

  small {
    color: var(--color-text-subtle);
    font-weight: 400;
  }
}

.progress {
  margin-bottom: var(--space-3);
  font-size: var(--text-sm);

  progress {
    width: 100%;
    accent-color: var(--color-primary);
  }
}

.progress-text {
  display: flex;
  justify-content: space-between;
}

.error {
  margin-bottom: var(--space-3);
  color: var(--color-danger-text);
  font-size: var(--text-sm);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}

.skip {
  margin-right: auto;
}
</style>
