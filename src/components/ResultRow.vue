<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import { SOURCE_LABELS } from '../materials/types.ts'
import type { MaterialHit, MaterialLink } from '../materials/types.ts'

const props = withDefaults(defineProps<{
  hit: MaterialHit
  reason?: string
}>(), {
  reason: '',
})

const emit = defineEmits<{
  open: [link: MaterialLink]
  copy: [url: string]
}>()

const primary = computed<MaterialLink>(() => {
  if (props.hit.links.length) return props.hit.links[0]
  const host: MaterialLink['host'] = props.hit.url.startsWith('https://pan.baidu.com/')
    ? 'pan.baidu.com'
    : (props.hit.url.startsWith('https://arxiv.jaison.ink/') ? 'arxiv.jaison.ink' : 'github.com')
  return {
    id: props.hit.id,
    source: props.hit.source,
    label: SOURCE_LABELS[props.hit.source],
    host,
  }
})

const openLabel = computed(() => {
  if (primary.value.host === 'github.com') return '在 GitHub 打开'
  if (primary.value.host === 'pan.baidu.com') return '在百度网盘打开'
  return '在破壁计划打开'
})

const sizeText = computed(() => {
  const size = props.hit.size || 0
  if (!size) return ''
  return size > 1_048_576 ? `${(size / 1_048_576).toFixed(1)} MB` : `${Math.round(size / 1024)} KB`
})

const categoryText = computed(() => {
  const text = props.hit.category || ''
  return text.length > 44 ? `${text.slice(0, 44)}…` : text
})

const metaLine = computed(() => [
  props.hit.course,
  categoryText.value,
  sizeText.value,
  props.hit.year ? String(props.hit.year) : '',
  `来源：${primary.value.label}`,
].filter(Boolean).join(' · '))
</script>

<template>
  <li class="material-row material-row-card">
    <div class="material-main">
      <span class="material-format" :data-ext="hit.ext">
        {{ hit.format }}{{ hit.count > 1 ? ` ×${hit.count}` : '' }}
      </span>
      <button type="button" class="material-title" @click="emit('open', primary)">
        {{ hit.title }}
      </button>
    </div>

    <p class="material-meta">{{ metaLine }}</p>

    <p v-if="reason" class="material-reason">
      <AppIcon name="sparkle" :size="13" />
      <span>{{ reason }}</span>
    </p>

    <div class="material-actions">
      <button type="button" class="material-open" :aria-label="`${openLabel}：${hit.title}`" @click="emit('open', primary)">
        <AppIcon name="external" :size="14" />{{ openLabel }}
      </button>
      <button type="button" class="material-copy" aria-label="复制链接" @click="emit('copy', hit.url)">
        <AppIcon name="copy" :size="14" />复制链接
      </button>
    </div>
  </li>
</template>

<style scoped>
.material-row {
  padding: 13px 2px 14px;
  border-bottom: 1px solid var(--hairline);
}
.material-row:last-child { border-bottom: 0; }

.material-main {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.material-format {
  flex: none;
  margin-top: 2px;
  padding: 1px 7px;
  border-radius: var(--r-xs);
  background: var(--fill-2);
  color: var(--secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: .02em;
}

.material-title {
  flex: 1;
  min-width: 0;
  border: 0;
  padding: 0;
  background: none;
  color: var(--ink);
  font-size: 14.5px;
  font-weight: 600;
  text-align: left;
  line-height: 1.48;
  word-break: break-word;
  cursor: pointer;
}

.material-title:active { color: var(--accent); }

.material-meta {
  margin: 6px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
}

.material-reason {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 6px 0 0;
  padding: 5px 9px;
  border-radius: var(--r-sm);
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}

.material-reason :deep(svg) {
  flex: none;
  margin-top: 2px;
}

.material-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  flex-wrap: wrap;
}

.material-open, .material-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-control);
  background: var(--frost);
  color: var(--control-ink);
  font-size: 12.5px;
  cursor: pointer;
}

.material-open {
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 600;
}

.material-copy {
  color: var(--secondary);
}

.material-open:active, .material-copy:active {
  background: var(--frost-hover);
  transform: scale(.97);
}
</style>
