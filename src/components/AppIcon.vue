<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 18 })

const paths: Record<string, string> = {
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z M16 16l5 5',
  close: 'M6 6l12 12 M18 6 6 18',
  reset: 'M3 12a9 9 0 1 0 3-6.7 M3 4v5h5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',
  external: 'M14 3h7v7 M21 3 11 13 M10 3H3v18h18v-7',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 2v2 M12 20v2 M2 12h2 M20 12h2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20.5 14a9 9 0 0 1-10.5-10.5A9 9 0 1 0 20.5 14z',
  check: 'm5 12 4 4 10-10',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  down: 'm6 9 6 6 6-6',
  file: 'M14 3H5v18h14V8z M14 3v5h5 M8 13h8 M8 17h6',
  sparkle: 'm12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3z',
}
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name] || paths.file" />
  </svg>
</template>
