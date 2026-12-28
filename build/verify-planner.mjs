/**
 * verify-planner.mjs —— 今日排班表（T1）小程序端端到端断言。
 *
 * 与 H5 scripts/verify-day-planner.mjs 同口径：
 *   - 首屏不构建排班 VM；打开后投影 / 可排池来自 core/game-core.js（与 H5 planCore 同源）；
 *   - 排班执行与手动逐次 doAction 在同存档同种子下 27 字段全等；
 *   - 逐步落盘、失败停步、照常过日子只复制不结算、阻塞态禁开。
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const mem = new Map()
global.wx = {
  setStorageSync: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  getStorageSync: k => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : ''),
  removeStorageSync: k => mem.delete(k),
}
const E = require(path.join(ROOT, 'utils/game-engine.js'))
const C = require(path.join(ROOT, 'core/game-core.js'))

let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error('  ✗', n, x) } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const installRng = seed => {
  let a = seed >>> 0
  Math.random = function () {
    a |= 0; a = a + 0x6D2B79F5 | 0
    let t = Math.imul(a ^ a >>> 15, 1 | a)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}
let vm = null
E.subscribe(v => { vm = v })
const waitPlanner = async (pred, ms = 4000) => {
  for (let i = 0; i < Math.ceil(ms / 15); i++) {
    if (vm.planner && pred(vm.planner)) return true
    await sleep(15)
  }
  return false
}
const inject = s => {
  E.togglePlanner(false)
  mem.set('hlg_main', JSON.parse(JSON.stringify(s)))
  E.init()
}
const poolKey = aid => (vm.planner.pool.find(x => x.actionId === aid) || {}).key

console.log('\n=== A 首屏与打开 ===')
E.init()
E.startCreate()
E.rollOrigin()
E.setStartCard('local')
E.confirmCreate()
const s0 = E.getState()
ok('首屏不构建排班 VM（零开销）', vm.planner === null)
E.togglePlanner(true)
ok('点「排班」打开并构建 VM', !!vm.planner && vm.planner.day === s0.day)
ok('初始家 Lv1 恰 4 项可排', vm.planner.pool.length === 4, String(vm.planner.pool.length))
ok('初始预算 AP 8/8 · 结束 07:00 · 预计 ¥0',
  vm.planner.budget.apLeft === 8 && vm.planner.budget.apMax === 8
  && vm.planner.budget.finishText === '07:00' && vm.planner.budget.moneyText === '预计 ¥0',
  `${vm.planner.budget.apText} · ${vm.planner.budget.finishText} · ${vm.planner.budget.moneyText}`)
ok('可排池与 core.planPool 同源',
  JSON.stringify(vm.planner.pool.map(x => x.actionId))
  === JSON.stringify(C.planPool(C.projectPlan(s0, []), s0.meta.actRuns).map(x => x.actionId)))

console.log('\n=== B 投影 / 移除 / 清空 ===')
const firstItem = vm.planner.pool[0]
E.plannerAdd(firstItem.key)
const proj1 = C.projectPlan(s0, [C.toRef(firstItem)])
const fmtM = n => {
  const a = Math.round(Math.abs(n) * 10) / 10
  return n === 0 ? '¥0' : `${n > 0 ? '+' : '−'}¥${Number.isInteger(a) ? a : String(Math.round(a * 10) / 10)}`
}
ok('加 1 步后预算与 projectPlan 一致',
  vm.planner.stepCount === 1 && vm.planner.budget.apLeft === proj1.apLeft
  && vm.planner.budget.finishText === proj1.finishLabel
  && vm.planner.budget.moneyText === `预计 ${fmtM(proj1.totals.money)}`,
  `${vm.planner.budget.apText} · ${vm.planner.budget.finishText} · ${vm.planner.budget.moneyText} vs ${proj1.finishLabel} · 预计 ${fmtM(proj1.totals.money)}`)
ok('投影步开始/结束时刻与 core 一致',
  vm.planner.slots.some(sl => sl.list.some(st => st.detailText === `${proj1.steps[0].startLabel}→${proj1.steps[0].finishLabel} · ${proj1.steps[0].ap === 0 ? '免费' : 'AP ' + proj1.steps[0].ap}`)))
E.plannerRemove(0)
ok('移除后回到 0 步与初始预算', vm.planner.stepCount === 0 && vm.planner.budget.apLeft === 8)
E.plannerAdd(firstItem.key)
E.plannerClear()
ok('清空归零', vm.planner.stepCount === 0 && vm.planner.budget.apUsed === 0)

console.log('\n=== C 阻塞态禁开 ===')
E.togglePlanner(false)
inject({ ...s0, pendingEvent: 'evt_01', pendingNarrative: null })
E.togglePlanner(true)
ok('有日程/叙事弹窗时禁开排班', vm.planner === null)

console.log('\n=== D 执行今天 ≡ 手动逐次 doAction（同种子） ===')
const OFFICE = {
  ...s0,
  day: 3, slot: 1, clock: 540, ap: 8, money: 5000, exp: 0, level: 10,
  company: 'liangkuo', place: 'office', interior: 'f3', routeToday: ['office'],
  pendingEvent: null, pendingNarrative: null, lastSettlement: null, chainState: null, ending: null,
  checkedInToday: false, lateToday: false, lateMinutes: 0, workedToday: false,
  mealsToday: [], doneTodayActs: [], doneSlotActs: [], roadActsToday: [],
  sideOrdersToday: 0, apRecoveredToday: 0, weeklyGoals: null, crossroad: null,
  relWang: 0, relChen: 0, relLin: 0, burn: 10, sleepDebt: 0, meaning: 0, rep: 0,
}
const PLAN = ['daily', 'weekly', 'addata', 'toilet', 'help-linfei']
const PLAN_NAMES = ['写日报', '写周报（今天的活）', '盯投放数据并复盘', '带薪如厕刷 15 分钟手机', '帮林菲搬活动物料']

inject(OFFICE)
installRng(20261224)
E.togglePlanner(true)
let allAdded = true
for (const aid of PLAN) {
  const k = poolKey(aid)
  if (!k) allAdded = false
  else E.plannerAdd(k)
}
ok('5 步全排进', allAdded && vm.planner.stepCount === 5, `${vm.planner.stepCount} 步`)
ok('预算 AP 8→4 · 结束 12:35',
  vm.planner.budget.apLeft === 4 && vm.planner.budget.finishText === '12:35',
  `${vm.planner.budget.apText} · ${vm.planner.budget.finishText}`)
E.plannerExec()
E.plannerFastForward()
const done = await waitPlanner(p => !p.running && p.footMsg.includes('共 5 步'))
ok('执行完成并提示步数、5 步全标 ✓', done && vm.planner.slots.reduce((n, s) => n + s.list.filter(x => x.done).length, 0) === 5)
const savePlan = mem.get('hlg_main')
ok('排班执行后逐步落盘（刷新不丢半天）',
  !!savePlan && savePlan.day === 3 && savePlan.clock === 755 && savePlan.ap === 4,
  `day ${savePlan?.day} clock ${savePlan?.clock} ap ${savePlan?.ap}`)

// 手动路径：同一存档 + 同一种子，逐张点同一组行动卡
inject(OFFICE)
installRng(20261224)
let clickedAll = true
for (const name of PLAN_NAMES) {
  const a = C.collectActivities(E.getState()).find(x => !x.isRoad && x.state === 'here'
    && x.action.name === name && x.placeId === E.getState().place)
  if (!a) { clickedAll = false; continue }
  E.doAction(a.placeId, a.interiorId, a.spotId, a.action.id)
}
ok('手动逐张点完同一组 5 张行动卡', clickedAll)
E.navigate('office')
const saveManual = mem.get('hlg_main')
const FIELDS = ['day', 'slot', 'clock', 'ap', 'money', 'exp', 'level', 'points', 'burn', 'sleepDebt', 'meaning', 'rep',
  'relWang', 'relChen', 'relLin', 'mealsToday', 'doneTodayActs', 'doneSlotActs', 'workedToday', 'checkedInToday',
  'lateToday', 'lateMinutes', 'sideOrdersToday', 'apRecoveredToday', 'skillBonusPaid', 'credit', 'skills']
const diffs = FIELDS.filter(k => JSON.stringify(savePlan[k]) !== JSON.stringify(saveManual?.[k]))
ok('排班终态与手动逐次 runAction 全字段一致（27 字段）',
  diffs.length === 0, diffs.length ? `不一致：${diffs.join(',')}` : '27/27 相同')
ok('meta.actRuns 与周目标进度同口径',
  JSON.stringify(savePlan.meta?.actRuns) === JSON.stringify(saveManual?.meta?.actRuns)
  && JSON.stringify(savePlan.weeklyGoals) === JSON.stringify(saveManual?.weeklyGoals))

console.log('\n=== E 照常过日子 ===')
inject({ ...OFFICE, day: 4, slot: 1, clock: 540, ap: 8, money: 5000 })
E.togglePlanner(true)
ok('读到上一次排班（第 3 天 · 5 步）',
  vm.planner.hasLast && vm.planner.lastText.includes('第 3 天') && vm.planner.lastText.includes('5 步'),
  vm.planner.lastText)
const baseBefore = E.getState()
E.plannerUseLast()
ok('照搬 5 步且不结算（仍需点执行）',
  vm.planner.stepCount === 5 && vm.planner.footMsg.includes('已照搬第 3 天')
  && E.getState().ap === baseBefore.ap && E.getState().clock === baseBefore.clock
  && E.getState().money === baseBefore.money)


console.log('\n=== F 自动排班（生成后可调整） ===')
inject({ ...s0, day: 1, slot: 0, clock: 420, ap: 8, place: 'home', interior: 'bedroom', company: 'liangkuo' })
E.togglePlanner(true)
ok('初始按钮文案为「自动排班」', vm.planner.autoText === '自动排班' && !vm.planner.autoDisabled)
E.plannerAuto()
const autoN = vm.planner.stepCount
const autoFree = vm.planner.slots.flatMap(sl => sl.list).filter(x => x.free)
ok('一键生成草稿（1–20 步）并提示可调整',
  autoN >= 2 && autoN <= 20 && vm.planner.footMsg.includes('已自动生成')
  && vm.planner.footMsg.includes('可继续用 + / ✕ 调整'), `${autoN} 步 · ${vm.planner.footMsg}`)
ok('含步行前往步骤（free 标 + 「步行 N 分」文案）',
  autoFree.length >= 1 && autoFree.every(x => x.name.startsWith('前往 · ') && /步行 \d+ 分/.test(x.detailText)),
  `${autoFree.length} 步 · ${autoFree[0]?.detailText || ''}`)
ok('生成后按钮变「重新自动排班」', vm.planner.autoText === '重新自动排班')
E.plannerRemove(vm.planner.slots.flatMap(sl => sl.list).slice(-1)[0].idx)
const afterDel = vm.planner.stepCount
const addKey = (vm.planner.pool.find(x => x.avail) || {}).key
if (addKey) E.plannerAdd(addKey)
ok('生成后可手动删一步 / 补一步', afterDel === autoN - 1 && vm.planner.stepCount >= autoN - 1,
  `${autoN}→${afterDel}→${vm.planner.stepCount}`)
E.plannerAuto()
ok('再次自动排班替换原草稿并提示', vm.planner.footMsg.includes('替换了原草稿')
  && vm.planner.stepCount >= 2, vm.planner.footMsg)
const autoPlanN = vm.planner.stepCount
E.plannerExec()
E.plannerFastForward()
let autoDone = false
for (let i = 0; i < 400; i++) {
  if (vm.planner && vm.planner.interrupt) E.decidePlannerInterrupt(vm.planner.interrupt.kind === 'boundary' ? 'push' : 'skip')
  if (vm.planner && vm.planner.running) E.plannerFastForward()
  if (vm.planner && !vm.planner.running && (vm.planner.footTone === 'ok' || vm.planner.footTone === 'bad')) { autoDone = true; break }
  await sleep(15)
}
ok('执行自动排班跑完（含步行步骤）', autoDone && vm.planner.footTone === 'ok', vm.planner.footMsg)
const autoSave = mem.get('hlg_main')
ok('执行后存档前进（时钟推进/地点变化）',
  !!autoSave && (autoSave.clock > 420 || autoSave.place !== 'home'),
  `clock ${autoSave?.clock} place ${autoSave?.place}`)
ok('自动排班步骤打勾数 = 步数',
  vm.planner.slots.reduce((n, s) => n + s.list.filter(x => x.done).length, 0) === autoPlanN,
  `${autoPlanN} 步`)
ok('照常过日子存下本次排班（含自由前往步骤）',
  !!(mem.get('hlg.dayPlanner.last')?.steps || []).some(r => r.actionId === C.FREE_TRAVEL_ID))


console.log('\n=== G 新档预置默认排班（照常过日子）===')
E.startCreate(); E.rollOrigin(); E.setStartCard('local'); E.confirmCreate()
const defaultLast = mem.get('hlg.dayPlanner.last')
ok('新档预置默认排班（第 1 天 · 13 步 · 4 步步行）',
  !!defaultLast && defaultLast.day === 1 && Array.isArray(defaultLast.steps)
  && defaultLast.steps.length === 13
  && defaultLast.steps.filter(r => r.actionId === C.FREE_TRAVEL_ID).length === 4
  && JSON.stringify(defaultLast) === JSON.stringify(C.DEFAULT_PLAN),
  `${defaultLast?.day} 天 · ${defaultLast?.steps?.length} 步`)
E.togglePlanner(true)
ok('面板「照常过日子」显示默认排班',
  vm.planner.hasLast && vm.planner.lastText.includes('第 1 天') && vm.planner.lastText.includes('13 步'),
  vm.planner.lastText)
E.plannerUseLast()
ok('照搬默认排班 13 步（只复制不结算）',
  vm.planner.stepCount === 13 && vm.planner.footMsg.includes('已照搬第 1 天的排班'),
  `${vm.planner.stepCount} 步 · ${vm.planner.footMsg}`)
E.plannerExec()
E.plannerFastForward()
let defDone = false
for (let i = 0; i < 400; i++) {
  if (vm.planner && vm.planner.interrupt) E.decidePlannerInterrupt(vm.planner.interrupt.kind === 'boundary' ? 'push' : 'skip')
  if (vm.planner && vm.planner.running) E.plannerFastForward()
  if (vm.planner && !vm.planner.running && (vm.planner.footTone === 'ok' || vm.planner.footTone === 'bad')) { defDone = true; break }
  await sleep(15)
}
ok('默认排班执行跑完（13 步全打勾）',
  defDone && vm.planner.footTone === 'ok'
  && vm.planner.slots.reduce((n, sl) => n + sl.list.filter(x => x.done).length, 0) === 13,
  vm.planner.footMsg)
ok('执行后上次排班保留 13 步（含步行）',
  (mem.get('hlg.dayPlanner.last')?.steps || []).length === 13
  && (mem.get('hlg.dayPlanner.last')?.steps || []).some(r => r.actionId === C.FREE_TRAVEL_ID))
E.startCreate(); E.rollOrigin(); E.setStartCard('study'); E.confirmCreate()
ok('重开档覆盖旧档排班（不会串档）',
  JSON.stringify(mem.get('hlg.dayPlanner.last')) === JSON.stringify(C.DEFAULT_PLAN))

console.log(`\n[verify-planner] ${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
