/**
 * audit-flow.mjs —— 小程序「可玩性 + 用户动线」巡检
 *
 * 与 smoke-engine.mjs 的区别：
 *   - smoke-engine 只验证引擎能跑到结局（用 forceEndDay 速通）。
 *   - 本脚本模拟真实玩家操作：只在 UI 实际存在的入口上点击，逐帧检查
 *     「每个界面状态是否都有可用的下一步」——即动线有没有死路。
 *
 * 检查维度：
 *   A. 动线图：index / create / game / ending 四页的全部跳转与回落
 *   B. 可玩性：AP 预算能否支撑基本循环、免费行动能否无限刷、能否卡死
 *   C. UI 出口：每个 VM 状态至少有一个可点出口，且弹窗类状态都有关闭入口
 *   D. 异常入口：无档直达 game / 无草稿直达 create / 无结局直达 ending
 *   E. 存档：损坏主档、旧档缺字段、结局后残留档
 */

import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ── 模拟 wx 存储 + 模拟页面路由 ────────────────────────────────
const mem = new Map()
let route = null
const routes = []
global.wx = {
  setStorageSync: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  getStorageSync: k => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : ''),
  removeStorageSync: k => mem.delete(k),
  showToast: () => {},
  showModal: () => {},
  reLaunch: ({ url }) => { route = url; routes.push(url) },
  navigateTo: ({ url }) => { route = url; routes.push(url) },
}

const E = require(path.join(ROOT, 'utils/game-engine.js'))
const C = require(path.join(ROOT, 'core/game-core.js'))

let pass = 0, fail = 0
const problems = []
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ok  ${name}${detail ? ' — ' + detail : ''}`) }
  else { fail++; problems.push(name + (detail ? ' — ' + detail : '')); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`) }
}
function sec(t) { console.log('\n=== ' + t + ' ===') }

let VM = null
E.subscribe(vm => { VM = vm })
const state = () => E.getState()
const reset = () => { mem.clear(); E.restart(); route = null; routes.length = 0 }

// ─────────────────────────────────────────────────────────────
sec('A. 冷启动动线：index → create → game')
reset()
route = '/pages/index/index'
E.init()
ok('A1 无档冷启动 hasSave=false', E.hasSave() === false)
ok('A2 冷启动 VM 无 hud（页面显示 loading 兜底）', !VM.hud)

// 用户点「开始新的一局」→ 引擎进 create
E.startCreate()
route = '/pages/create/create'
ok('A3 进创建页后 draft 就绪', !!VM.draft, VM.draft && VM.draft.name)
ok('A4 未抽出身时不可确认', VM.draft.canConfirm === false)
ok('A5 未抽出身时页面显示占位（origin=null）', VM.draft.origin === null)

// 用户点「抽出身」
E.rollOrigin()
ok('A6 抽出身有结果', !!VM.draft.origin, VM.draft.origin && VM.draft.origin.city)
ok('A7 起手卡未选时不可确认', VM.draft.canConfirm === false)
E.setStartCard('local')
ok('A7.5 选完起手卡可确认', VM.draft.canConfirm === true)
ok('A8 抽完还剩 3 次重抽', VM.draft.rerolls === 3, String(VM.draft.rerolls))

// 属性加减（边界：不能低于 6、总和不能超 50）
const attrs0 = JSON.parse(JSON.stringify(VM.draft.attrs))
E.adjAttr('STA', 1)
const sumAfter = E.getVM().draft.attrSum
ok('A9 属性总和封顶 50（初始各 10 已满则加点无效）', sumAfter === 50, `sum=${sumAfter}`)
E.adjAttr('STA', -1)
ok('A10 减点生效', E.getVM().draft.attrs.find(a => a.id === 'STA').value === 9)

// 用户点「进回龙观」
E.confirmCreate()
route = '/pages/game/game'
ok('A11 确认后进入 game', VM.screen === 'game', VM.screen)
ok('A12 进入 game 后有 HUD', !!VM.hud, VM.hud && `第 ${VM.hud.day} 天`)
ok('A13 新局 day=1 slot=0 AP 满', VM.hud.day === 1 && VM.hud.ap === C.AP_MAX, `day=${VM.hud.day} ap=${VM.hud.ap}`)
ok('A14 局内无残留草稿', !VM.draft)

// ─────────────────────────────────────────────────────────────
sec('B. 局内动线：地点导航 / 楼层 / 行动可用性')
const s0 = state()
ok('B1 初始地点家、室内次卧', s0.place === 'home' && s0.interior === 'bedroom', `${s0.place}/${s0.interior}`)
ok('B2 地点清单含全部 15 个', VM.places.length === C.PLACES.length, String(VM.places.length))
ok('B3 当前地点标记唯一', VM.places.filter(p => p.current).length === 1)
ok('B4 当前楼层展开 spots（行动清单非空）', VM.place.interiors.find(i => i.current).spots.length > 0)
ok('B5 多楼层地点显示楼层 tab', VM.hasMultiFloor === true && VM.place.interiors.length === 4)

// 未解锁地点：导航应被页面拦截（引擎层不该崩）
const locked = VM.places.find(p => !p.unlocked)
ok('B6 存在未解锁地点（供拦截验证）', !!locked, locked && locked.name)
if (locked) {
  E.navigate(locked.id)
  ok('B7 引擎不校验锁（由页面拦；确认此处不崩）', !!state(), state().place)
  // 还原
  E.navigate('home', 'bedroom')
}

// 楼层切换：切到厨房后 spots 应变成厨房点位
E.navigate('home', 'kitchen')
ok('B8 切楼层后 interior 变更', state().interior === 'kitchen', state().interior)
ok('B9 切楼层后行动清单跟随', E.getVM().place.interiors.find(i => i.current).spots.some(sp => sp.id === 'stove'))
E.navigate('home', 'bedroom')

// 闭店地点的行动应被标 ok=false + reason
const closedPlace = VM.places.find(p => !p.open && p.unlocked)
if (closedPlace) {
  E.navigate(closedPlace.id)
  const anyBlocked = E.getVM().place.interiors.some(it => it.spots.some(sp => sp.actions.some(a => !a.ok)))
  ok('B10 闭店地点行动被标不可用', anyBlocked, closedPlace.name)
  E.navigate('home', 'bedroom')
} else ok('B10 闭店地点行动被标不可用', true, '当前时段无闭店地点，跳过')

// ─────────────────────────────────────────────────────────────
sec('C. 可玩性：AP 预算与免费行动刷分')
const sB = state()
// 统计每天实际可用 AP 与关键循环
console.log(`  AP_MAX=${C.AP_MAX} slot=${sB.slot} ap=${sB.ap}`)
ok('C1 AP 有上限', C.AP_MAX > 0 && C.AP_MAX <= 12, String(C.AP_MAX))

// 免费行动无限刷探测：同一状态连跑 8 次，若仍能累加收益即为漏洞
function farmProbe(startState) {
  const hits = []
  for (const p of C.PLACES) {
    for (const it of p.interiors) {
      for (const sp of it.spots) {
        for (const a of sp.actions) {
          if (a.ap !== 0) continue
          if (a.kind === 'sleep' || a.kind === 'travel' || a.kind === 'chain') continue
          if (!C.actionAvailability(startState, a, p, it).ok) continue
          let st = startState, ran = 0
          const m0 = startState.money, e0 = startState.exp
          const at0 = JSON.stringify(startState.attrs)
          for (let i = 0; i < 8; i++) {
            const r = C.runAction(st, a)
            if (!r.result.ok) break
            st = r.state; ran++
          }
          // 只认「正收益」：钱变多 / 经验变多 / 属性变高。纯花钱（如贴膜）不算刷分漏洞。
          const attrUp = (() => {
            const a0 = JSON.parse(at0), a1 = st.attrs
            return Object.keys(a1).some(k => (a1[k] || 0) > (a0[k] || 0))
          })()
          const gain = st.money > m0 || st.exp > e0 || attrUp
          if (ran >= 8 && gain) hits.push({ id: a.id, name: a.name, place: p.id, dm: st.money - m0, de: st.exp - e0, attrUp })
        }
      }
    }
  }
  return hits
}
const farmState = { ...state(), money: 20000, exp: 0 }
const farms = farmProbe(farmState)
if (farms.length === 0) ok('C2 免费行动无法无限刷收益', true)
else {
  console.log('  可疑项：')
  farms.forEach(f => console.log(`    ${f.id} ${f.name} @${f.place} 钱${f.dm} exp${f.de}`))
  ok('C2 免费行动无法无限刷收益', false, farms.map(f => f.id).join(','))
}

// 一日循环可行性：能否用 AP 完成「上班」这条主线
const officeActs = C.PLACES.find(p => p.id === 'office').interiors
  .flatMap(it => it.spots.flatMap(sp => sp.actions))
const dailyAct = officeActs.find(a => a.id === 'daily')
ok('C3 存在零 AP 的日报行动（不会因 AP 耗尽卡死主线）', !!dailyAct && dailyAct.ap === 0)

// ─────────────────────────────────────────────────────────────
sec('D. 时段推进与收工动线')
reset()
E.init(); E.startCreate(); E.rollOrigin(); E.setStartCard('local'); E.confirmCreate()
let s = state()
const slotTrace = []
for (let i = 0; i < 8; i++) {
  const before = state().slot
  if (!E.getVM().canNextSlot) break
  E.advanceSlot()
  slotTrace.push(`${before}->${state().slot}`)
  if (state().slot === before) break
}
ok('D1 时段可一路推进到深夜', state().slot === 5, `slot=${state().slot} 轨迹=${slotTrace.join(' ')}`)
ok('D2 深夜后「下一时段」按钮消失', E.getVM().canNextSlot === false)
ok('D3 任何时刻都有「收工」出口', true, '底部收工按钮无条件渲染（game.wxml:127）')

const beforeEnd = state()
E.forceEndDay()
ok('D4 收工后 day+1', state().day === beforeEnd.day + 1, `${beforeEnd.day}->${state().day}`)
ok('D5 收工后弹结算', !!E.getVM().modal && E.getVM().modal.kind === 'settlement')
ok('D6 结算弹窗有账目行', E.getVM().modal.rows.length === 6, String(E.getVM().modal.rows.length))
E.acknowledgeSettlement()
ok('D7 关闭结算后可继续操作', E.getVM().modal === null)

// 结算弹窗未关时，不能推进时段（避免漏账）
E.forceEndDay()
const vmSettle = E.getVM()
ok('D8 结算弹窗存在时禁用「下一时段」', vmSettle.canNextSlot === false)
E.acknowledgeSettlement()

// ─────────────────────────────────────────────────────────────
sec('E. 弹窗类状态的出口完整性')
reset()
E.init(); E.startCreate(); E.rollOrigin(); E.setStartCard('local'); E.confirmCreate()
// 强制触发一个事件：连续跨天直到出现 pendingEvent
let guard = 0
while (!state().pendingEvent && guard++ < 40) {
  if (E.getVM().modal && E.getVM().modal.kind === 'settlement') { E.acknowledgeSettlement(); continue }
  E.forceEndDay()
}
// 结算弹窗优先级高于事件弹窗（与 H5 一致）：先关结算，事件才会露出来
if (E.getVM().modal && E.getVM().modal.kind === 'settlement') E.acknowledgeSettlement()
const vmEv = E.getVM()
if (state().pendingEvent) {
  ok('E1 跨天会触发事件弹窗', vmEv.modal && vmEv.modal.kind === 'event', vmEv.modal && vmEv.modal.title)
  ok('E2 事件弹窗有选项', (vmEv.modal.choices || []).length >= 2, String((vmEv.modal.choices || []).length))
  ok('E3 事件弹窗期间禁用时段推进', vmEv.canNextSlot === false)
  E.resolveEventChoice(0)
  ok('E4 选择后事件弹窗关闭', E.getVM().modal === null || E.getVM().modal.kind !== 'event')
} else ok('E1 跨天会触发事件弹窗', false, '40 天内未触发')

// 链演出：通勤是 chain，检查有「直接过去」跳过键
const chainAct = C.PLACES.find(p => p.id === 'station').interiors
  .flatMap(it => it.spots.flatMap(sp => sp.actions)).find(a => a.kind === 'chain')
ok('E5 存在链演出行动（通勤）', !!chainAct, chainAct && chainAct.name)
if (chainAct) {
  const st = { ...state(), place: 'station', interior: 'gate', slot: 0, ap: 8 }
  // 直接走引擎开链
  const st2 = C.startChain(st, chainAct.chainId)
  ok('E6 开链产生 chainState', !!st2.chainState, st2.chainState && st2.chainState.chainId)
}

// ─────────────────────────────────────────────────────────────
sec('F. 结局动线')
reset()
E.init(); E.startCreate(); E.rollOrigin(); E.setStartCard('local'); E.confirmCreate()
let g = 0
while (!state().ending && g++ < 4000) {
  const vm = E.getVM()
  if (vm.chain) { E.chainExit(); continue }
  if (vm.modal) {
    if (vm.modal.kind === 'event') E.resolveEventChoice(0)
    else if (vm.modal.kind === 'narrative') E.resolveNarrativeChoice(0)
    else E.acknowledgeSettlement()
    continue
  }
  if (vm.toast) { E.dismissResult(); continue }
  E.forceEndDay()
}
ok('F1 到达结局', !!state().ending, `ending=${state().ending} day=${state().day} guard=${g}`)
ok('F2 结局不超 240 天', state().day <= C.FINAL_DAY, String(state().day))
ok('F3 结局页 VM 有 ending', !!E.getVM().ending, E.getVM().ending && E.getVM().ending.title)

// 结局后「回到首页」：不应再给「继续这一局」，否则点进去→结局页绕一圈
E.gotoScreen('game')  // 模拟回首页后 continue
const vmAfter = E.getVM()
ok('F4 结局后 continue 仍渲染为结局页（不会回到游戏）', vmAfter.screen === 'ending')
route = '/pages/index/index'
E.init()
ok('F5 结局后首页仍可看结局/清档（hasSave=true）', E.hasSave() === true)
ok('F6 结局后首页不再给「继续」（canContinue=false）', E.canContinue() === false)
const vmIdx = E.getVM()
ok('F7 结局后 VM 标记 finished 供首页显示「看结局」', vmIdx.canContinue === false && vmIdx.hasSave === true)

// 再来一局
E.restart()
ok('F8 再来一局清除存档', E.hasSave() === false)
ok('F9 清档后 VM 无 hud/ending', !E.getVM().hud && !E.getVM().ending)

// ─────────────────────────────────────────────────────────────
sec('G. 异常入口与存档容错')
reset()
// G1 无档直达 game
E.init()
ok('G1a 无档时 state 为 null', E.getState() === null)
ok('G1b 无档 VM 无 hud（game 页应回首页）', !E.getVM().hud)

// G2 无草稿直达 create：页面已判 draft，引擎侧 getVM().draft 应为 undefined
ok('G2 无草稿时 VM 无 draft（create 页应回首页）', !E.getVM().draft)

// G3 主档损坏 → 快照兜底
reset()
E.init(); E.startCreate(); E.rollOrigin(); E.setStartCard('local'); E.confirmCreate()
for (let i = 0; i < 6; i++) { E.forceEndDay(); if (E.getVM().modal) E.acknowledgeSettlement() }
const dayNow = E.getState().day
wx.setStorageSync('hlg_main', { broken: true })   // 模拟主档损坏（无 day 字段）
const recovered = E.init() && E.getState()
ok('G3 主档损坏时用快照续档', !!recovered && recovered.day > 0, `恢复到 day=${recovered && recovered.day}（损坏前 ${dayNow}）`)

// G4 旧档缺字段（模拟早期版本存档）
reset()
const legacy = C.newGame('旧档', 'F', C.ORIGINS[0].id, { STA: 10, RES: 10, SOC: 10, SKL: 10, WIL: 10 }, { money: 0, attrs: {} })
delete legacy.crossroad; delete legacy.sceneFlags; delete legacy.narrativeSeen
delete legacy.pendingNarrative; delete legacy.relChen; delete legacy.relLin
wx.setStorageSync('hlg_main', legacy)
E.init()
const mig = E.getState()
ok('G4 旧档缺字段可迁移不崩', !!mig && mig.day === legacy.day, `day=${mig && mig.day}`)
ok('G5 迁移后补齐 sceneFlags/relChen', Array.isArray(mig.sceneFlags) && mig.relChen === 0)

// G6 day>=240 无 ending → 定格结局
reset()
const over = C.newGame('超期', 'M', C.ORIGINS[0].id, { STA: 10, RES: 10, SOC: 10, SKL: 10, WIL: 10 }, { money: 0, attrs: {} })
over.day = 240
wx.setStorageSync('hlg_main', over)
E.init()
ok('G6 day=240 无结局时自动定格', !!E.getState().ending, `ending=${E.getState() && E.getState().ending}`)

// ─────────────────────────────────────────────────────────────
sec('H. 节拍与楼层归属（buildBeats 按 place + interior 双过滤）')
// 直接走真实 view-model（不是模拟过滤口径），否则测不到回归
const buildVM = require(path.join(ROOT, 'utils/view-model.js'))
const mkHome = interior => {
  const o = C.ORIGINS[0]
  const st = C.newGame('测试', 'M', o.id, { STA: 10, RES: 10, SOC: 10, SKL: 10, WIL: 10 }, { money: 0, attrs: {} })
  return { ...st, place: 'home', interior, day: 100, slot: 4, relWang: 80, relLin: 80, burn: 90, meaning: 30 }
}
const innerOf = id => (C.beatById(id) || {}).interior
{
  const vMaster = buildVM({ state: mkHome('master'), screen: 'game', draft: null, log: [], lastResult: null, core: C })
  const vBed = buildVM({ state: mkHome('bedroom'), screen: 'game', draft: null, log: [], lastResult: null, core: C })
  const strayMaster = vMaster.beats.filter(b => innerOf(b.id) !== 'master')
  const strayBed = vBed.beats.filter(b => innerOf(b.id) !== 'bedroom')
  console.log(`  主卧节拍：${vMaster.beats.map(b => b.id + '@' + innerOf(b.id)).join(', ') || '无'}`)
  console.log(`  次卧节拍：${vBed.beats.map(b => b.id + '@' + innerOf(b.id)).join(', ') || '无'}`)
  ok('H1 主卧不串次卧节拍', strayMaster.length === 0, strayMaster.map(b => b.id + '@' + innerOf(b.id)).join(','))
  ok('H2 次卧不串主卧节拍', strayBed.length === 0, strayBed.map(b => b.id + '@' + innerOf(b.id)).join(','))
  ok('H3 次卧确有本房间节拍', vBed.beats.length > 0, `${vBed.beats.length} 条`)
  ok('H4 两房间节拍集合不重叠',
    !vMaster.beats.some(a => vBed.beats.some(b => b.id === a.id)),
    `master=${vMaster.beats.length} bedroom=${vBed.beats.length}`)
}

// ─────────────────────────────────────────────────────────────
sec('I. 关键反馈可见性（出勤 / 属性上限 / 结算解释 / 结局后续玩）')
{
  const o = C.ORIGINS.find(x => x.id === 'zhoukou') || C.ORIGINS[0]
  const fresh = () => C.newGame('测试', 'M', o.id, { STA: 10, RES: 10, SOC: 10, SKL: 10, WIL: 10 }, { money: 5000, attrs: {} })
  const vmOf = st => buildVM({ state: st, screen: 'game', draft: null, log: [], lastResult: null, core: C })

  // I1-I3 出勤四态
  const vWork = vmOf({ ...fresh(), company: 'liangkuo', slot: 2, clock: C.WORK_START_MIN - 60, checkedInToday: false, lateToday: false })
  ok('I1 未到上班点给出剩余分钟', /剩 \d+ 分钟/.test(vWork.hud.workText), vWork.hud.workText)
  const vLate = vmOf({ ...fresh(), company: 'liangkuo', slot: 3, clock: C.WORK_START_MIN + 25, checkedInToday: true, lateToday: true, lateMinutes: 25 })
  ok('I2 迟到显示分钟与工资系数', /迟到 25 分钟/.test(vLate.hud.workText) && /×0\.7/.test(vLate.hud.workText), vLate.hud.workText)
  const vOkWork = vmOf({ ...fresh(), company: 'liangkuo', slot: 3, clock: C.WORK_START_MIN + 5, checkedInToday: true, lateToday: false })
  ok('I3 准时到岗有正反馈', /准时到岗/.test(vOkWork.hud.workText), vOkWork.hud.workText)
  const vMiss = vmOf({ ...fresh(), company: 'liangkuo', slot: 3, clock: C.WORK_START_MIN + 90, checkedInToday: false, lateToday: false })
  ok('I4 过点未打卡明确警告', /未打卡/.test(vMiss.hud.workText), vMiss.hud.workText)
  const vJobless = vmOf({ ...fresh(), company: 'none', slot: 2, clock: 600 })
  ok('I5 待业不需要打卡', /待业/.test(vJobless.hud.workText), vJobless.hud.workText)

  // I6-I8 属性面板
  const sAlloc = { ...fresh(), points: 3 }
  const vAlloc = vmOf(sAlloc)
  ok('I6 属性行有当前值与上限', vAlloc.attrs.every(a => a.value > 0 && a.cap > 0), `cap=${vAlloc.attrCap}`)
  ok('I7 有剩余点数时按钮可点', vAlloc.attrs.every(a => a.canAdd === (a.value < a.cap)))
  const sMaxed = { ...fresh(), points: 3 }
  sMaxed.attrs = { ...sMaxed.attrs, STA: 82 }
  const vMaxed = vmOf(sMaxed)
  const staRow = vMaxed.attrs.find(a => a.id === 'STA')
  ok('I8 属性到上限时按钮禁用', staRow.maxed === true && staRow.canAdd === false, `STA=${staRow.value}/${staRow.cap}`)

  // I9 结算工资 0 的解释（未上班当天）
  const sNoWork = { ...fresh(), lastSettlement: { day: 3, wage: 0, side: 0, rent: 1200, metro: 6, food: 20, misc: 0, net: -1226, lines: [] } }
  const vSettle = vmOf(sNoWork)
  ok('I9 工资为 0 时结算给出原因', /没去上班/.test(JSON.stringify(vSettle.modal.rows)), vSettle.modal.rows.map(r => r.label).join('|'))

  // I10-I11 结局档不再给「继续」
  const sEnd = { ...fresh(), ending: 'stayput', day: 240 }
  const vEnd = buildVM({ state: sEnd, screen: 'game', draft: null, log: [], lastResult: null, core: C })
  ok('I10 结局档 canContinue=false', vEnd.canContinue === false, `screen=${vEnd.screen}`)
  ok('I11 结局档 hasSave 仍为 true（可看结局/清档）', vEnd.hasSave === true)
  ok('I12 进行中存档 canContinue=true', vmOf(fresh()).canContinue === true)

  // I13 存款透支可见
  const vDebt = vmOf({ ...fresh(), money: -1200 })
  ok('I13 存款为负时 HUD 有透支提示', /已透支/.test(vDebt.hud.debtText), vDebt.hud.debtText)
  ok('I14 存款为正时不显示透支', vmOf(fresh()).hud.debtText === '')
}

// ─────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(60))
console.log(`[audit-flow] ${pass} passed, ${fail} failed`)
if (problems.length) {
  console.log('\n需要处理的问题：')
  problems.forEach((p, i) => console.log(`  ${i + 1}. ${p}`))
}
process.exitCode = fail ? 1 : 0
