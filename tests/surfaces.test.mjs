import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const componentsDir = new URL('../src/components/', import.meta.url)
const vueFiles = readdirSync(componentsDir).filter(name => name.endsWith('.vue'))

test('surfaces: 所有 Vue 组件不含 <a>、v-html、直连 fetch 与 window.open', () => {
  assert.ok(vueFiles.length >= 6)
  assert.ok(vueFiles.includes('RepoLinksSheet.vue'), '应包含 RepoLinksSheet.vue')
  for (const file of vueFiles) {
    const text = readFileSync(new URL(file, componentsDir), 'utf8')
    assert.ok(!text.includes('<a '), `${file} 不应包含 <a>`)
    assert.ok(!text.includes('v-html'), `${file} 不应包含 v-html`)
    assert.ok(!text.includes('window.open'), `${file} 不应包含 window.open`)
    assert.ok(!text.includes('fetch('), `${file} 不应直连 fetch(`)
    assert.ok(!/:global\([^)]*\)\s*\./.test(text), `${file} 不应使用 :global(x) .y`)
  }
})

test('surfaces: 4 个网址卡片简洁、保留 AI 辅助开关、包含双端 GitHub 仓库入口且无本地文档库', () => {
  const searchPage = readFileSync(new URL('SearchPage.vue', componentsDir), 'utf8')
  const repoSheet = readFileSync(new URL('RepoLinksSheet.vue', componentsDir), 'utf8')
  const settingsSheet = readFileSync(new URL('SettingsSheet.vue', componentsDir), 'utf8')

  assert.ok(!searchPage.includes('site-card-desc'), '不应显示网站介绍文字')
  assert.ok(!searchPage.includes('文档库里已有'), '手机端不应包含本地文档库')
  assert.ok(searchPage.includes('AI 辅助'), '搜索页应提供 AI 辅助快捷开关')
  assert.ok(searchPage.includes('open-repos'), '顶栏应包含项目 GitHub 入口按钮')
  assert.ok(settingsSheet.includes('AI 辅助搜索与排序'), '设置页应包含 AI 辅助配置区块')
  assert.ok(repoSheet.includes('AI-For-Studying'), '仓库弹层应包含电脑版 GitHub 地址')
  assert.ok(repoSheet.includes('AI-For-Studying-Mobile'), '仓库弹层应包含手机版 GitHub 地址')
  assert.ok(repoSheet.includes('/releases/latest'), '仓库弹层应包含最新版 Release 入口')
})
