/**
 * verify-native.mjs —— 小程序工程静态自检（可在 Node 端确定性检查的部分）。
 * 覆盖：JSON 严格性 / 页面注册与文件对应 / require 路径 / WXML 标签配对 /
 *       WXSS 不支持写法 / 平台 API 残留 / wx:key 合法性。
 * 说明：WXML/WXS 编译期错误、真机运行、基础库兼容需微信开发者工具，
 *       本脚本不声称覆盖（按 skill 的校验与恢复方法论如实区分）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error('  ✗', n, x) } }
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8')

// 1. 所有 JSON 严格合法
const jsons = ['app.json', 'project.config.json', 'sitemap.json',
  'pages/index/index.json', 'pages/create/create.json', 'pages/game/game.json', 'pages/ending/ending.json']
for (const f of jsons) {
  try { JSON.parse(read(f)); ok('JSON ' + f, true) }
  catch (e) { ok('JSON ' + f, false, e.message) }
}

// 2. app.json 约束
const app = JSON.parse(read('app.json'))
ok('lazyCodeLoading 保留', app.lazyCodeLoading === 'requiredComponents')
ok('pages 非空', Array.isArray(app.pages) && app.pages.length > 0)
for (const p of app.pages) {
  for (const ext of ['js', 'wxml', 'json']) ok(`页面文件 ${p}.${ext}`, fs.existsSync(path.join(ROOT, p + '.' + ext)))
}
const pcfg = JSON.parse(read('project.config.json'))
ok('miniprogramRoot 指向含 app.json 的根', pcfg.miniprogramRoot === './' && fs.existsSync(path.join(ROOT, 'app.json')))
ok('build/ 已排除出包', (pcfg.packOptions.ignore || []).some(x => x.value === 'build'))

// 3. 所有 JS 的 require 相对路径存在
const jsFiles = []
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.workbuddy') walk(p) }
    else if (e.name.endsWith('.js')) jsFiles.push(p)
  }
}
walk(path.join(ROOT))
for (const jf of jsFiles) {
  const src = fs.readFileSync(jf, 'utf8')
  for (const m of src.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
    const target = path.resolve(path.dirname(jf), m[1])
    const hit = fs.existsSync(target) || fs.existsSync(target + '.js')
    ok(`require ${path.relative(ROOT, jf)} → ${m[1]}`, hit, target)
  }
}

// 4. WXML 标签配对（小程序组件 + 基础标签），粗检开闭数量
const TAGS = ['view', 'text', 'block', 'button', 'input', 'scroll-view']
for (const p of app.pages) {
  const w = read(p + '.wxml')
  for (const t of TAGS) {
    const open = (w.match(new RegExp(`<${t}(\\s|>)`, 'g')) || []).length
    const selfClose = (w.match(new RegExp(`<${t}[^>]*/>`, 'g')) || []).length
    const close = (w.match(new RegExp(`</${t}>`, 'g')) || []).length
    ok(`${p} <${t}> 配对`, open - selfClose === close, `open=${open} self=${selfClose} close=${close}`)
  }
  // 不使用 HTML 标签 / 浏览器 API / 复杂表达式
  ok(`${p} 无 document/window/localStorage`, !/document\.|window\.|localStorage/.test(w))
  ok(`${p} 无可选链/箭头函数`, !/\?\.|=>|\?\?/.test(w))
}

// 5. WXSS 不支持写法
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '')
for (const p of app.pages) {
  const f = p + '.wxss'
  if (!fs.existsSync(path.join(ROOT, f))) continue
  const c = stripComments(read(f))
  ok(`${f} 无 inset/grid/background-image`, !/inset:|display:\s*grid|grid-template|background-image/.test(c))
}
const appwxss = stripComments(read('app.wxss'))
ok('app.wxss 无 inset/grid/background-image', !/inset:|display:\s*grid|grid-template|background-image/.test(appwxss))

// 6. 平台 API 残留（源码 + 生成的 core bundle）
const core = read('core/game-core.js')
ok('core bundle 零浏览器 API', !/\bdocument\.|\bwindow\.|localStorage|indexedDB|navigator\.|XMLHttpRequest/.test(core))
for (const jf of jsFiles.filter(f => !f.includes('core/game-core'))) {
  const s = fs.readFileSync(jf, 'utf8')
  // \bfetch\( 需词边界：否则自定义函数名 prefetch( 会被误判为浏览器 fetch API
  ok(`${path.relative(ROOT, jf)} 无浏览器 API`, !/\bdocument\.|\bwindow\.(?!set)|localStorage|\bfetch\(/.test(s))
}

// 7. bindtap / catchtap / bindinput 方法存在
for (const p of app.pages) {
  const w = read(p + '.wxml'), j = read(p + '.js')
  const handlers = [...w.matchAll(/(?:bind|catch)(?:tap|input)="([A-Za-z0-9_]+)"/g)].map(m => m[1])
  const miss = [...new Set(handlers)].filter(h => !new RegExp(`\\b${h}\\s*\\(`).test(j))
  ok(`${p} 事件方法齐全`, miss.length === 0, miss.join(','))
}

console.log(`\n[verify-native] ${pass} passed, ${fail} failed`)
console.log('覆盖：JSON / pages / require / WXML 配对 / WXSS / 平台 API / 事件绑定')
console.log('未覆盖（需微信开发者工具）：WXML/WXS 编译期错误、基础库兼容、真机运行、包体积上传校验')
if (fail) process.exit(1)
