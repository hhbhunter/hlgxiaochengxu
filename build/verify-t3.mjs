/**
 * verify-t3.mjs —— 对话树前移 + 打断卡（T3）小程序端端到端断言。
 *
 * 与 H5 scripts/core-t3-sim.mjs / verify-t3.mjs / verify-t3-manual.mjs 同口径：
 *   - core 解释器 + 3 棵树同源、validateDialogue 零错误、解锁判据 ≡ dialogueStart；
 *   - 活动中心「有话要说」入口、对话终点一次性 applyEffect 结算、中途关闭不结算；
 *   - 手动路径时段边界对话卡（聊聊 / 先干活、1 次/日、不弹数值预警）；
 *   - 排班路径时段边界打断卡（数值边界替换首张卡 burn/meaning/sleepDebt、对话卡聊聊后续跑）；
 *   - 1 次/日共用 wx storage 锁、页面层事件转发。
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
const I = require(path.join(ROOT, 'utils/interrupt.js'))

let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error('  ✗', n, x) } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const waitFor = async (pred, ms = 6000) => {
  for (let t = 0; t < ms; t += 15) { if (pred()) return true; await sleep(15) }
  return false
}
let vm = null
E.subscribe(v => { vm = v })
const baseNew = () => C.newGame('T3测试', 'M', 'chengdu',
  { STA: 10, RES: 10, SOC: 10, SKL: 10, WIL: 10 }, { money: 0, attrs: {} })
const office = (patch = {}) => ({
  ...baseNew(), day: 3, slot: 1, clock: 540, ap: 8, money: 5000, level: 10,
  company: 'liangkuo', place: 'office', interior: 'f3', routeToday: ['office'],
  relWang: 0, relChen: 0, relLin: 0, burn: 10, sleepDebt: 0, meaning: 0, rep: 0,
  ...patch,
})
const clearInterrupt = () => { mem.delete('hlg.dayPlanner.dialogue'); mem.delete('hlg.dayPlanner.last') }
const inject = s => {
  E.restart()
  clearInterrupt()
  mem.set('hlg_main', JSON.parse(JSON.stringify(s)))
  E.init()
}
/** 同日注入干净存档但保留 1 次/日锁（对齐 H5「不清打断记录」口径） */
const injectKeepMark = s => {
  const keep = readMark()
  E.restart()
  clearInterrupt()
  mem.set('hlg_main', JSON.parse(JSON.stringify(s)))
  if (keep) mem.set('hlg.dayPlanner.dialogue', JSON.stringify(keep))
  E.init()
}
const readSave = () => mem.get('hlg_main')
const readMark = () => {
  const raw = mem.get('hlg.dayPlanner.dialogue')
  return raw ? JSON.parse(raw) : null
}
const finishDialogue = () => {
  let steps = 0
  while (vm.dialogue && !vm.dialogue.done && steps++ < 24) E.chooseDialogue(0)
  if (!vm.dialogue || !vm.dialogue.done) return false
  const settled = vm.dialogue.settled
  E.closeDialogue()
  return settled
}
const plan5 = ['daily', 'weekly', 'addata', 'toilet', 'help-linfei']
const poolKey = aid => (vm.planner && vm.planner.pool.find(x => x.actionId === aid) || {}).key
const addPlan = aids => {
  E.togglePlanner(true)
  for (const aid of aids) {
    const k = poolKey(aid)
    if (!k) return false
    E.plannerAdd(k)
  }
  return vm.planner && vm.planner.stepCount === aids.length
}
const loadPage = p => {
  let def = null
  global.Page = d => { def = d }
  require(path.join(ROOT, p))
  global.Page = null
  return def
}
const gamePage = loadPage('pages/game/game.js')

console.log('\n=== A core 同源与解锁判据 ===')
E.init()
ok('3 棵树顺序与 H5 DIALOGUE_TREES 同源且静态校验零错误',
  C.DIALOGUE_TREES.map(t => t.id).join(',') === 'wang_birthday,linfei_overtime,laochen_stall'
  && C.DIALOGUE_TREES.every(t => C.validateDialogue(t).length === 0))
const sDay1 = office({ day: 1, relWang: 32 })
ok('第 1 天 relWang=32 仍无解锁树（day >= 2 门槛）',
  I.unlockedDialogues(sDay1).length === 0 && C.dialogueStart(C.dialogueById('wang_birthday'), sDay1) === null)
const sDay3 = office({ relWang: 32 })
ok('解锁判据 ≡ dialogueStart（第 3 天仅王姐树）',
  I.unlockedDialogues(sDay3).map(e => e.id).join(',') === 'wang_birthday'
  && C.dialogueStart(C.dialogueById('wang_birthday'), sDay3)?.nodeId === 'wj_01')
const sThree = office({ day: 7, level: 5, relWang: 32, relChen: 20, relLin: 20 })
ok('三树全解锁顺序与 DIALOGUE_TREES 一致',
  I.unlockedDialogues(sThree).map(e => e.id).join(',') === 'wang_birthday,linfei_overtime,laochen_stall')

console.log('\n=== B 活动中心入口与对话树结算 ===')
inject(sDay3)
E.togglePanel('activity', true)
ok('活动中心显示「有话要说」且仅王姐树',
  vm.activity.dialogues.length === 1 && vm.activity.dialogues[0].id === 'wang_birthday')
E.openActivityDialogue('wang_birthday')
ok('活动入口直达对话树且关闭活动面板',
  !!vm.dialogue && vm.dialogue.treeId === 'wang_birthday' && vm.dialogue.nodeId === 'wj_01'
  && vm.panels.activity === false)
const beforeClose = readSave()
E.closeDialogue()
ok('中途关闭不结算、不改 GameState',
  vm.dialogue === null
  && readSave().relWang === beforeClose.relWang && readSave().eventsSeen.length === beforeClose.eventsSeen.length)
E.togglePanel('activity', true)
E.openActivityDialogue('wang_birthday')
const beforeDlg = readSave()
ok('走完对话树终点一次性 applyEffect 结算并落盘（含 runStats）',
  finishDialogue() === true
  && readSave().relWang !== beforeDlg.relWang
  && readSave().runStats && vm.log[0].text === '锅里给你留着呢',
  `relWang ${beforeDlg.relWang}→${readSave().relWang}`)
ok('终点结算后 relWang 与 C.applyEffect 同源',
  (() => {
    const tree = C.dialogueById('wang_birthday')
    let view = C.dialogueStart(tree, beforeDlg)
    let guard = 0
    while (view && !view.done && guard++ < 24) view = C.dialogueAdvance(tree, beforeDlg, view, 0)
    const expect = C.applyEffect(beforeDlg, view.effects)
    return readSave().relWang === expect.relWang && readSave().money === expect.money
  })())

console.log('\n=== C 手动路径时段边界对话卡 ===')
inject(office({ relWang: 32 }))
const manualActs = ['daily', 'weekly', 'addata', 'toilet']
const clickInAct = aid => {
  if (!vm.panels.activity) E.togglePanel('activity', true)
  const a = vm.activity.hereCards.find(x => x.act === aid)
  if (!a) return false
  E.doAction(a.placeId, a.interiorId, a.spotId, a.act)
  E.closePanels()
  return true
}
let manualOk = true
for (const aid of manualActs) if (!clickInAct(aid)) manualOk = false
ok('活动中心就地逐张点 4 步跨 12:00 弹手动对话卡',
  manualOk && vm.manualInterrupt && vm.manualInterrupt.id === 'wang_birthday',
  `mi=${vm.manualInterrupt && vm.manualInterrupt.id}`)
ok('弹卡时存档已落第 4 步（clock 725 / ap 5）且非数值预警卡',
  readSave().clock === 725 && readSave().ap === 5
  && (readMark() && readMark().ids[0] === 'wang_birthday'))
E.decideManualInterrupt('skip')
E.togglePanel('activity', true)
ok('「先干活」不结算、解锁保留、卡消失',
  vm.manualInterrupt === null
  && readSave().relWang === 32
  && vm.activity.dialogues.some(e => e.id === 'wang_birthday'))
E.closePanels()
// 同日注入可跨时段存档，保留 1 次/日锁（与 H5 verify-t3-manual C 段同口径）
injectKeepMark(office({ day: 3, slot: 1, clock: 660, ap: 4, relWang: 32 }))
ok('同日手动再跨时段不弹卡（1 次/日上限）',
  clickInAct('addata') && vm.manualInterrupt === null && readSave().clock === 750,
  `clock=${readSave().clock} mi=${vm.manualInterrupt && vm.manualInterrupt.id}`)
E.closePanels()
injectKeepMark(office({ relWang: 32 }))
const sharedOk = addPlan(plan5)
E.plannerExec()
const sharedDone = await waitFor(() => vm.planner && !vm.planner.running, 6000)
ok('手动已弹过之后，同日排班跨时段也不再弹打断卡（共用锁）',
  sharedOk && sharedDone && vm.planner.interrupt === null && readMark().ids[0] === 'wang_birthday',
  `add=${sharedOk} done=${sharedDone} int=${vm.planner && vm.planner.interrupt && vm.planner.interrupt.id} mark=${readMark() && readMark().ids.join(',')}`)
E.togglePlanner(false)

inject(office({ relWang: 32, day: 4 }))
for (const aid of manualActs) if (!clickInAct(aid)) manualOk = false
ok('跨天清锁后弹卡；点「聊聊」打开对话树',
  vm.manualInterrupt && vm.manualInterrupt.id === 'wang_birthday'
  && E.decideManualInterrupt('chat') === undefined
  && vm.manualInterrupt === null && vm.dialogue && vm.dialogue.treeId === 'wang_birthday')
const beforeChat = readSave().relWang
ok('手动「聊聊」走完对话后效果落盘',
  finishDialogue() && readSave().relWang !== beforeChat,
  `relWang ${beforeChat}→${readSave().relWang}`)

inject(office({ relWang: 32, burn: 85, sleepDebt: 6 }))
for (const aid of manualActs) if (!clickInAct(aid)) manualOk = false
ok('手动路径只走对话树、不弹数值预警卡、不写 boundary: 记录',
  !!vm.manualInterrupt && vm.manualInterrupt.id === 'wang_birthday'
  && !(readMark() && readMark().ids.join(',').includes('boundary:'))
  && readSave().clock === 725,
  `mi=${vm.manualInterrupt && vm.manualInterrupt.id} clock=${readSave().clock}`)

console.log('\n=== D 排班路径数值边界卡与对话卡 ===')
inject(office({ day: 5, burn: 85, relWang: 32 }))
ok('排 5 步 burning 85 存档', addPlan(plan5))
E.plannerExec()
ok('第 4 步跨 12:00 弹 burn 数值预警卡（停一下/继续撑）',
  await waitFor(() => vm.planner && vm.planner.interrupt, 6000)
  && vm.planner.interrupt.kind === 'boundary' && vm.planner.interrupt.warnKey === 'burn'
  && vm.planner.interrupt.title === '你先停一下',
  `kind=${vm.planner.interrupt && vm.planner.interrupt.kind} warn=${vm.planner.interrupt && vm.planner.interrupt.warnKey}`)
E.decidePlannerInterrupt('push')
ok('「继续撑」后续跑完 5 步落盘 day5·clock755·ap4，记 boundary:burn',
  await waitFor(() => vm.planner && !vm.planner.running && vm.planner.footMsg.includes('执行完毕'), 6000)
  && readSave().day === 5 && readSave().clock === 755 && readSave().ap === 4
  && readMark().ids[0] === 'boundary:burn',
  `day=${readSave().day} clock=${readSave().clock} ap=${readSave().ap}`)
E.togglePlanner(false)
injectKeepMark(office({ day: 5, burn: 85, relWang: 32 }))
const sameAdd = addPlan(plan5)
E.plannerExec()
const sameDone = await waitFor(() => vm.planner && !vm.planner.running, 6000)
ok('排班路径同日再排不弹卡（1 次/日上限）',
  sameAdd && sameDone && vm.planner.interrupt === null && readMark().ids[0] === 'boundary:burn',
  `add=${sameAdd} done=${sameDone} int=${vm.planner && vm.planner.interrupt && vm.planner.interrupt.id} mark=${readMark() && readMark().ids.join(',')}`)

inject(office({ day: 6, burn: 85, relWang: 32 }))
ok('burn 85 + 已解锁王姐树：数值边界替换首张对话卡',
  addPlan(plan5) && (E.plannerExec(), true)
  && await waitFor(() => vm.planner && vm.planner.interrupt, 6000)
  && vm.planner.interrupt.kind === 'boundary' && vm.planner.interrupt.id === 'boundary:burn')
E.decidePlannerInterrupt('pause')
await waitFor(() => vm.planner && !vm.planner.running, 6000)

inject(office({ day: 7, burn: 10, meaning: 0, relWang: 32 }))
ok('第 7 天 meaning 0 不触发预警（第一周门槛 day > 7）',
  I.boundaryWarnings(readSave()).length === 0)

inject(office({ day: 9, burn: 10, meaning: 4, relWang: 32 }))
ok('第 9 天 meaning 4 触发 meaning 预警',
  I.boundaryWarnings(readSave()).map(w => w.key).join(',') === 'meaning')
ok('排班第 9 天弹 meaning 预警卡',
  addPlan(plan5) && (E.plannerExec(), true)
  && await waitFor(() => vm.planner && vm.planner.interrupt, 6000)
  && vm.planner.interrupt.warnKey === 'meaning')
E.decidePlannerInterrupt('push')
await waitFor(() => vm.planner && !vm.planner.running, 6000)

inject(office({ day: 10, burn: 10, meaning: 10, sleepDebt: 6, relWang: 32 }))
ok('第 10 天 sleepDebt 6 触发 sleepDebt 预警卡',
  I.boundaryWarnings(readSave()).map(w => w.key).join(',') === 'sleepDebt'
  && addPlan(plan5) && (E.plannerExec(), true)
  && await waitFor(() => vm.planner && vm.planner.interrupt, 6000)
  && vm.planner.interrupt.warnKey === 'sleepDebt')
E.decidePlannerInterrupt('push')
await waitFor(() => vm.planner && !vm.planner.running, 6000)

inject(office({ relWang: 32, day: 3 }))
ok('无数值越界时排班时段边界弹对话卡（聊聊/先干活）',
  addPlan(plan5) && (E.plannerExec(), true)
  && await waitFor(() => vm.planner && vm.planner.interrupt, 6000)
  && vm.planner.interrupt.kind === 'dialogue' && vm.planner.interrupt.id === 'wang_birthday')
const beforePlannerChat = readSave().relWang
E.decidePlannerInterrupt('chat')
ok('排班「聊聊」打开对话弹窗，排班暂停',
  vm.dialogue && vm.dialogue.treeId === 'wang_birthday'
  && vm.planner && vm.planner.running && vm.planner.interrupt === null)
ok('对话终点结算并收起后排班续跑至 5 步完成',
  finishDialogue()
  && await waitFor(() => vm.planner && !vm.planner.running && vm.planner.footMsg.includes('执行完毕'), 6000)
  && readSave().relWang !== beforePlannerChat
  && readSave().day === 3 && readSave().clock === 755 && readSave().ap === 4,
  `relWang ${beforePlannerChat}→${readSave().relWang} clock=${readSave().clock}`)

console.log('\n=== E 页面层事件转发 ===')
ok('game.js data 与 T3 事件方法齐全',
  'dialogue' in gamePage.data && 'manualInterrupt' in gamePage.data
  && ['onOpenActivityDialogue', 'onDialogueChoice', 'onCloseDialogue', 'onManualChat',
      'onManualSkip', 'onPlannerChat', 'onPlannerSkip', 'onPlannerPause', 'onPlannerPush']
    .every(k => typeof gamePage[k] === 'function'))
E.togglePlanner(false)
inject(office({ relWang: 32 }))
for (const aid of manualActs) if (!clickInAct(aid)) manualOk = false
gamePage.onManualChat()
ok('页面 onManualChat 转发到对话弹窗', !!vm.dialogue && vm.dialogue.treeId === 'wang_birthday')
const node0 = vm.dialogue && vm.dialogue.nodeId
gamePage.onDialogueChoice({ currentTarget: { dataset: { idx: 0 } } })
ok('页面 onDialogueChoice 推进节点', !!vm.dialogue && (vm.dialogue.nodeId !== node0 || vm.dialogue.done))
gamePage.onCloseDialogue()
ok('页面 onCloseDialogue 收起对话', vm.dialogue === null)

console.log(`\n[verify-t3] ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
