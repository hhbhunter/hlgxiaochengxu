/**
 * smoke-engine.mjs —— 在 Node 端用 wx stub 跑通小程序编排引擎完整一局。
 * 验证：存档（wx.setStorageSync/stub）、创建流、行动、事件、结算、跨天、HUD/VM 派生。
 * 不依赖微信开发者工具，纯逻辑回归。
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

// ── wx 存储 stub（映射 wx.setStorageSync / getStorageSync / removeStorageSync） ──
const mem = new Map()
global.wx = {
  setStorageSync: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  getStorageSync: k => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : ''),
  removeStorageSync: k => mem.delete(k),
}

const E = require(path.join(ROOT, 'utils/game-engine.js'))
const C = require(path.join(ROOT, 'core/game-core.js'))

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; } else { fail++; console.error('  ✗', name, extra) } }

// 订阅 VM
let lastVM = null
E.subscribe(vm => { lastVM = vm })

// 1. 初始：无存档
E.init()
ok('初始 screen=start', lastVM.screen === 'start', lastVM.screen)
ok('初始无存档', lastVM.hasSave === false)

// 2. 创建流
E.startCreate()
ok('进入 create', lastVM.screen === 'create')
ok('创建草稿带默认名', !!lastVM.draft.name && lastVM.draft.name.length >= 2, lastVM.draft.name)
ok('初始属性总和 50', lastVM.draft.attrSum === 50, String(lastVM.draft.attrSum))
E.rollOrigin()
ok('抽到出身', !!lastVM.draft.origin, JSON.stringify(lastVM.draft.origin))
ok('未选起手卡时 canConfirm=false', lastVM.draft.canConfirm === false)
E.setStartCard('local')
ok('选完起手卡 canConfirm=true', lastVM.draft.canConfirm === true)
const originId = E.getState() ? null : null
E.confirmCreate()
ok('进入 game', lastVM.screen === 'game', lastVM.screen)
ok('HUD day=1', lastVM.hud.day === 1, String(lastVM.hud.day))
ok('HUD ap=8', lastVM.hud.ap === 8, String(lastVM.hud.ap))
ok('存档已写入', mem.has('hlg_main'))
ok('地点列表非空', lastVM.places.length === C.PLACES.length)

// 3. 跑行动：找当前地点第一个可做的普通行动
function firstDoable(vm) {
  for (const it of vm.place.interiors) for (const sp of it.spots) for (const a of sp.actions) {
    if (a.ok && !a.isChain && !a.isNarrative) return { interiorId: it.id, spotId: sp.id, actionId: a.id, act: a }
  }
  return null
}
let acted = 0
for (let i = 0; i < 12; i++) {
  const vm = lastVM
  if (vm.modal) {
    if (vm.modal.kind === 'event') E.resolveEventChoice(0)
    else if (vm.modal.kind === 'narrative') E.resolveNarrativeChoice(0)
    else if (vm.modal.kind === 'settlement') E.acknowledgeSettlement()
    else if (vm.modal.okText === '开始新的一天') E.acknowledgeSettlement()
    continue
  }
  if (vm.chain) { E.chainStep(null); continue }
  if (vm.toast) E.dismissResult()
  const d = firstDoable(vm)
  if (!d) { E.advanceSlot(); continue }
  E.doAction(vm.place.id, d.interiorId, d.spotId, d.actionId)
  acted++
}
ok('成功执行多个行动', acted >= 3, `acted=${acted}`)
ok('日志累积', lastVM.log.length > 0, `log=${lastVM.log.length}`)
ok('VM 始终有 hud', !!lastVM.hud, JSON.stringify(Object.keys(lastVM)))

// 4. 存档往返：重新 init 应能续档（init 只读档、不改 screen，跳转由页面决定）
const dayBefore = lastVM.hud.day
E.init()
ok('续档恢复 state', !!E.getState() && E.getState().day === dayBefore, `before=${dayBefore} after=${E.getState() && E.getState().day}`)
ok('续档 hasSave=true', lastVM.hasSave === true)

// 5. 强制推进到结局：按 modal.kind 正确分派（event 要 resolveEventChoice，settlement 才 ack）
E.continueGame()
let guard = 0
while (!E.getState().ending && guard++ < 1500) {
  const vm = lastVM
  if (vm.chain) { E.chainStep(null); continue }
  if (vm.modal) {
    if (vm.modal.kind === 'event') E.resolveEventChoice(0)
    else if (vm.modal.kind === 'narrative') E.resolveNarrativeChoice(0)
    else E.acknowledgeSettlement()   // settlement
    continue
  }
  if (vm.toast) { E.dismissResult(); continue }
  E.forceEndDay()
}
const fin = E.getState()
ok('到达终局', !!fin.ending, `ending=${fin.ending} day=${fin.day} guard=${guard}`)
ok('终局不超 240 天', fin.day <= C.FINAL_DAY, String(fin.day))
ok('结局 VM 派生', lastVM.screen === 'ending' && !!lastVM.ending, `${lastVM.screen} / ${JSON.stringify(lastVM.ending)}`)

// 6. 重启清档
E.restart()
ok('重启回到 start', lastVM.screen === 'start' && !lastVM.hasSave)
ok('清档后主档为空', !mem.has('hlg_main'))

console.log(`\n[smoke-engine] ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
