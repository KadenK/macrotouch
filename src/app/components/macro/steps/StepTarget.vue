<template>
  <div class="target">
    <NodeSelect v-model="nodeId" />
    <div class="form-group">
      <label>{{ label }}</label>
      <ActionPicker v-model="actionId" :groups="groups" />
      <small v-if="warning" class="note">
        {{ warning.message }}<template v-if="warning.hint"> — {{ warning.hint }}</template>
      </small>
    </div>
  </div>
  <MacroBody
    v-if="action?.settings.length"
    :key="action.actionId"
    :model-value="modelValue.parameters ?? {}"
    :action="action"
    :node-id="modelValue.nodeId"
    @update:model-value="emit('update:modelValue', { ...modelValue, parameters: $event })"
  />
</template>

<script lang="ts" setup>
import { computed } from 'vue'
import { useMacroStore } from '~/stores/macro'
import { ActionType, startingParameters } from '~~/packages/shared/types/action'
import type { ActionDescriptor } from '~~/packages/shared/types/node'
import type { ActionTarget } from '~~/packages/shared/types/steps'
import ActionPicker from '../ActionPicker.vue'
import MacroBody from '../MacroBody.vue'
import NodeSelect from '../NodeSelect.vue'

/** Picks an action on any computer and edits its settings: the action of a step, or the one a condition checks. */
const props = defineProps<{
  modelValue: ActionTarget
  label: string
  /** Offer only these actions. */
  filter?: (action: ActionDescriptor) => boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: ActionTarget] }>()
const store = useMacroStore()

/** Steps can't hold steps of their own: an If branch already nests, and a loop could never end. */
const holdsSteps = (action: ActionDescriptor) =>
  action.settings.some((setting) => 'type' in setting && setting.type === ActionType.Steps)
const groups = computed(() =>
  store
    .actionGroupsOn(props.modelValue.nodeId)
    .map((group) => ({
      ...group,
      actions: group.actions.filter((action) => !holdsSteps(action) && (props.filter?.(action) ?? true)),
    }))
    .filter((group) => group.actions.length),
)
const action = computed(() => store.findAction(props.modelValue.actionId, props.modelValue.nodeId))
const warning = computed(() => store.actionWarning(props.modelValue.actionId, props.modelValue.nodeId))

const nodeId = computed({
  get: () => props.modelValue.nodeId ?? store.localNode?.nodeId ?? '',
  // The local computer is saved as none, as it is on a macro.
  set: (id) =>
    emit('update:modelValue', {
      ...props.modelValue,
      nodeId: id && id !== store.localNode?.nodeId ? id : undefined,
    }),
})
const actionId = computed({
  get: () => props.modelValue.actionId ?? '',
  set: (id) =>
    emit('update:modelValue', {
      nodeId: props.modelValue.nodeId,
      actionId: id || undefined,
      parameters: startingParameters(
        store.findAction(id, props.modelValue.nodeId)?.settings ?? [],
        props.modelValue.parameters,
      ),
    }),
})
</script>

<style scoped>
.target {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: 1rem;
}

.note {
  color: var(--color-text-subtle);
}
</style>
