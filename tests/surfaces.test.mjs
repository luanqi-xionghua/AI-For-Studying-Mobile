import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const componentsDir = new URL('../src/components/', import.meta.url)
const vueFiles = readdirSync(componentsDir).filter(name => name.endsWith('.vue'))

test('surfaces: 所有 Vue 组件不含 <a>、v-html、直连 fetch 与 window.open', () => {
  assert.ok(vueFiles.length >= 5)
  for (const file of vueFiles) {
    const text = readFileSync(new URL(file, componentsDir), 'utf8')
    assert.ok(!text.includes('<a '), `${file} 不应包含 <a>`)
    assert.ok(!text.includes('v-html'), `${file} 不应包含 v-html`)
    assert.ok(!text.includes('window.open'), `${file} 不应包含 window.open`)
    assert.ok(!text.includes('fetch('), `${file} 不应直连 fetch(`)
    assert.ok(!/:global\([^)]*\)\s*\./.test(text), `${file} 不应使用 :global(x) .y`)
  }
})

test('surfaces: 4 个网址卡片不包含冗长介绍文字，且不包含 AI 辅助或本地收藏', () => {
  const searchPage = readFileSync(new URL('SearchPage.vue', componentsDir), 'utf8')
  assert.ok(!searchPage.includes('site-card-desc'), '不应显示网站介绍文字')
  assert.ok(!searchPage.includes('AI 辅助'), '极简版不应包含 AI 辅助')
  assert.ok(!searchPage.includes('文档库里已有'), '手机端不应包含本地文档库')
})
