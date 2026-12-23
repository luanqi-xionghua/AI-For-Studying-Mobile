<script setup lang="ts">
const props = withDefaults(defineProps<{
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
}>(), { cancelLabel: '取消', danger: false })

const emit = defineEmits<{ confirm: []; cancel: [] }>()
</script>

<template>
  <div class="dialog-backdrop" @click.self="emit('cancel')">
    <section class="confirm-dialog" role="alertdialog" aria-modal="true" :aria-label="props.title">
      <h2>{{ props.title }}</h2>
      <p>{{ props.message }}</p>
      <div class="dialog-actions">
        <button type="button" @click="emit('cancel')">{{ props.cancelLabel }}</button>
        <button type="button" :class="{ 'danger-button': props.danger }" @click="emit('confirm')">
          {{ props.confirmLabel }}
        </button>
      </div>
    </section>
  </div>
</template>
