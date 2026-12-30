/**
 * verify-window-panel.mjs —— 小程序窗户活动内容弹层（对齐 H5 §5 第 1 项）
 *
 * 断言：
 *  1) 主清单 / 活动中心点窗户行动卡 → 只弹「窗户 · 活动内容」，不进引擎（时钟/AP 不变）
 *  2) 浮层展示行动名 / 成本 / 描述 / 效果预览（复用 VM 字段）
 *  3) 点遮罩 / × / 收起按钮收起；再点可重现
 *  4) 点条目才发 E.doAction('home','bedroom','window','window-look')，时钟 +10 分、AP 不变、浮层收起
 *  5) oncePer:'slot' 锁住时条目灰显，点击不执行
 *  6) 活动中心入口执行后关闭活动中心；非窗户行动卡不受影响，仍单击直接执行
 *  7) WXML/WXSS 静态口径：弹层层级高于对话树、不污染 .overlay 计数
 *
 * 跑法：node build/verify-window-panel.mjs
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const mem = new Map()
let toasts = []
global.wx = {
  setStorageSync: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  getStorageSync: k => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : ''),
  removeStorageSync: k => mem.delete(k),
  showToast: o => toasts.push(o && o.title),
  reLaunch: () => {},
  navigateTo: () => {},
}
let PAGE = null
global.Page = cfg => { PAGE = cfg }

const E = require(path.join(ROOT, 'utils/game-engine.js'))
require(path.join(ROOT, 'pages/game/game.js'))

let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error('  ✗', n, x) } }
const dataset = d => ({ currentTarget: { dataset: d } })
const winAct = (place, interior, spot, act) =>
  dataset({ place: place || 'home', interior: interior || 'bedroom', spot: spot || 'window', act: act || 'window-look' })

// 建号落盘后载入页面（page.onLoad 会 E.init + 订阅 applyVM）
E.init(); E.startCreate(); E.rollOrigin(); E.setStartCard('local'); E.confirmCreate()
E.closePanels(); E.dismissResult()
const page = Object.assign({}, PAGE, {
  data: JSON.parse(JSON.stringify(PAGE.data)),
  setData(patch) { Object.assign(this.data, patch) },
})
page.onLoad()
page.applyVM(E.getVM())
const st = () => E.getState()
const panel = () => page.data.spotPanel
const winCard = () => {
  const it = page.data.place.interiors.find(x => x.id === 'bedroom')
  const sp = it.spots.find(x => x.id === 'window')
  return sp.actions.find(x => x.id === 'window-look')
}
const clearModal = () => {
  if (!page.data.modal) return
  try { E.resolveEventChoice(0) } catch {}
  try { E.resolveNarrativeChoice(0) } catch {}
  try { E.acknowledgeSettlement() } catch {}
}

console.log('\n=== A 主清单单击窗户：只弹层不执行 ===')
const t0 = st().clock, ap0 = st().ap
ok('初始第 1 天 07:00 / AP 8', t0 === 420 && ap0 === 8, `clock=${t0} AP=${ap0}`)
ok('窗户行动卡当前可执行', winCard() && winCard().ok === true)
page.onAct(winAct())
const p1 = panel()
ok('A1 单击窗户弹出「窗户 · 活动内容」浮层',
  !!p1 && p1.spot === 'window' && p1.title === '窗户 · 活动内容' && p1.items.length === 1
  && p1.items[0].id === 'window-look' && p1.items[0].name === '看窗外',
  p1 && `${p1.title} · ${p1.items.map(x => x.id).join(',')}`)
ok('A2 浮层展示成本 / 描述 / 效果预览（复用 VM 字段）',
  !!p1 && p1.items[0].apText === '免费' && p1.items[0].durText.includes('10')
  && p1.items[0].desc.includes('对面楼还有三户亮着灯') && p1.items[0].effText.includes('意义感+1'),
  p1 && `${p1.items[0].apText} / ${p1.items[0].durText} / ${p1.items[0].effText}`)
ok('A3 单击不进引擎：时钟与 AP 未变', st().clock === t0 && st().ap === ap0, `clock=${st().clock} AP=${st().ap}`)

console.log('\n=== B 关闭方式 ===')
page.onCloseSpotPanel()
ok('B1 点遮罩 / × / 收起按钮收起浮层', !panel())
page.onAct(winAct())
ok('B2 再点窗户可重现浮层', !!panel())
page.onCloseSpotPanel()

console.log('\n=== C 点条目才执行 ===')
page.onAct(winAct())
page.onSpotPanelAct(dataset({ idx: 0 }))
ok('C1 点条目后浮层收起', !panel())
ok('C2 主游戏真实执行 window-look（时钟 +10 分、AP 不变）',
  st().clock === t0 + 10 && st().ap === ap0, `clock=${st().clock} AP=${st().ap}`)

console.log('\n=== D 限次锁定：灰显不执行 ===')
clearModal()
page.applyVM(E.getVM())
const lockedCard = winCard()
ok('D1 oncePer:\'slot\' 锁住后 VM 标为不可执行', !!lockedCard && lockedCard.ok === false, lockedCard && lockedCard.reason)
const tLocked = st().clock
page.onAct(winAct())
const p2 = panel()
ok('D2 锁定时仍弹浮层但条目灰显', !!p2 && p2.items[0].ok === false, p2 && String(p2.items[0].ok))
page.onSpotPanelAct(dataset({ idx: 0 }))
ok('D3 灰显条目点击不执行（时钟不变）', st().clock === tLocked && !!panel(), `clock=${st().clock}`)
page.onCloseSpotPanel()

console.log('\n=== E 活动中心入口与非窗户行动 ===')
// 换到下一时段解除 oncePer:'slot'，再走活动中心入口
E.advanceSlot()
clearModal()
page.applyVM(E.getVM())
E.togglePanel('activity', true)
page.applyVM(E.getVM())
const hereLook = page.data.activity.hereCards.find(x => x.act === 'window-look')
ok('E1 活动中心有窗户行动卡', !!hereLook && hereLook.ok === true)
const tAct = st().clock
page.onActHere(winAct())
const p3 = panel()
ok('E2 活动中心点窗户也先弹浮层、不直接执行',
  !!p3 && p3.fromActivity === true && p3.items[0].id === 'window-look' && st().clock === tAct,
  p3 && `fromActivity=${p3.fromActivity} clock=${st().clock}`)
page.onSpotPanelAct(dataset({ idx: 0 }))
ok('E3 点条目执行并关闭活动中心',
  st().clock === tAct + 10 && !panel() && !page.data.panels.activity,
  `clock=${st().clock} activity=${page.data.panels.activity}`)
clearModal()
// 非窗户行动直接执行、不弹浮层
page.applyVM(E.getVM())
E.navigate('home', 'kitchen')
page.applyVM(E.getVM())
const tOther = st().clock
page.onAct(dataset({ place: 'home', interior: 'kitchen', spot: 'stove', act: 'cook-noodle' }))
ok('E4 非窗户行动单击直接执行、不弹浮层',
  !panel() && st().clock > tOther, `clock ${tOther}→${st().clock}`)

console.log('\n=== F WXML / WXSS 静态口径 ===')
const wxml = fs.readFileSync(path.join(ROOT, 'pages/game/game.wxml'), 'utf8')
const wxss = fs.readFileSync(path.join(ROOT, 'pages/game/game.wxss'), 'utf8')
const overlays = [...wxml.matchAll(/<view class="overlay"[^>]*>/g)]
ok('F1 窗户弹层不走 .overlay，既有 4 层遮罩断言不变',
  overlays.length === 4 && wxml.includes('class="spot-act-mask" wx:if="{{spotPanel}}" bindtap="onCloseSpotPanel"')
  && wxml.includes('bindtap="onSpotPanelAct"'))
ok('F2 弹层层级高于对话树（z-index 80 > 70）',
  /\.spot-act-mask\s*\{[^}]*z-index:\s*80/.test(wxss) && /\.dlg-overlay\s*\{[^}]*z-index:\s*70/.test(wxss))

console.log(`\n[verify-window-panel] ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
