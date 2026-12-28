/**
 * game-engine.js —— 小程序侧编排层（复刻 H5 的 zustand store，但零框架）。
 *
 * 职责边界：
 *   - 只做「编排」：状态迁移、跨天事件、月度滴灌、结算弹窗、存档、视图模型派生。
 *   - 所有玩法规则来自 core/game-core.js（由 sync-core.mjs 从 H5 打包），此处不复制规则。
 *   - 存档用 wx.setStorageSync，复刻 H5 IndexedDB 的「主档 + 3 快照轮转」语义。
 *
 * 与 H5 store 的口径一致性（逐条对齐 src/store/gameStore.ts）：
 *   - originTick / noteOriginInSettlement / withDayEvent：月度滴灌与跨天事件
 *   - doAction / doRoadAct / forceEndDay：行动编排、dm 金额变化、结算优先不弹 toast
 *   - resolveEventChoice / resolveNarrativeChoice / resolveStoryBeatChoice：弹窗结算落盘
 *   - chainStep / chainExit / advanceSlot / allocPoint / navigate：其余动作
 *   - hydrate：旧档迁移（20+ 字段补默认值）、day>=240 无 ending 直接定格
 */
const C = require('../core/game-core.js')
const buildVM = require('./view-model.js')
const buildPlannerVM = require('./planner-view.js')
const { withRunStats, emptyRunStats } = require('./run-stats.js')
const I = require('./interrupt.js')
const A = require('./save-adapter.js')

// ── 存档层：转交 adapter（按统一 userId 隔离，未登录时键名与历史一致）──
function saveGame(s) { A.getAdapter().save(A.userId(), s) }
function loadGame() { return A.getAdapter().load(A.userId()) }
function clearSave() { A.getAdapter().clear(A.userId()) }
function hasSave() { return A.getAdapter().has(A.userId()) }
/** 能继续 = 有档且尚未结局（结局档点「继续」会游戏页→结局页绕一圈） */
function canContinue() {
  return !!(state && !state.ending)
}

/** 旧档迁移：与 store.goto 的 hydrated 逐字段对齐 */
function hydrate(saved) {
  const s = {
    ...saved,
    company: saved.company ?? 'liangkuo',
    pendingOffer: saved.pendingOffer ?? null,
    routeToday: saved.routeToday ?? [saved.place],
    mealsToday: saved.mealsToday ?? [],
    roadActsToday: saved.roadActsToday ?? [],
    clock: saved.clock ?? C.SLOT_START_MIN[0],
    checkedInToday: saved.checkedInToday ?? false,
    lateToday: saved.lateToday ?? false,
    lateMinutes: saved.lateMinutes ?? 0,
    chainState: saved.chainState ?? null,
    relChen: saved.relChen ?? 0,
    relLin: saved.relLin ?? 0,
    crossroad: saved.crossroad ?? null,
    pendingEvent: saved.pendingEvent ?? null,
    eventsSeen: saved.eventsSeen ?? [],
    pendingNarrative: saved.pendingNarrative ?? null,
    narrativeSeen: saved.narrativeSeen ?? [],
    sceneFlags: saved.sceneFlags ?? [],
    lastSettlement: null,
  }
  return saved.day >= C.FINAL_DAY && !saved.ending ? C.finalizeEnding(s) : s
}

// ── 编排辅助（纯函数，与 store 同名同义） ──────────────────────
const NAME_SURNAMES = ['陈', '李', '王', '张', '刘', '杨', '赵', '黄', '周', '吴', '徐', '孙', '马', '朱', '胡', '郭', '何', '林', '罗', '郑']
const NAME_M = ['嘉树', '一帆', '远航', '明磊', '书宇', '成蹊', '向北', '长安', '青野', '砚舟', '照野', '明川', '之恒', '立冬', '敬亭', '望舒']
const NAME_F = ['知夏', '雨桐', '若楠', '清越', '沐禾', '小满', '南星', '叶蓁', '闻笛', '念安', '云舒', '岁岁', '疏影', '栖迟', '栖梧', '其华']

function pickOrigin() {
  const total = C.ORIGINS.reduce((s, o) => s + o.weight, 0)
  let r = Math.random() * total
  for (const o of C.ORIGINS) { r -= o.weight; if (r <= 0) return o }
  return C.ORIGINS[0]
}
function randomName(gender) {
  const pick = a => a[Math.floor(Math.random() * a.length)]
  return pick(NAME_SURNAMES) + pick(gender === 'F' ? NAME_F : NAME_M)
}

/** 月度滴灌（origins.json 的 attr_per_month / money_per_month），防重闸 lastOriginTick */
function originTick(s) {
  const o = C.ORIGINS.find(x => x.id === s.meta.originId)
  if (!o || s.day % 30 !== 0 || s.meta.lastOriginTick === s.day) return { st: s, om: 0 }
  const attrs = { ...s.attrs }
  for (const k of Object.keys(o.attrPerMonth)) attrs[k] = attrs[k] + (o.attrPerMonth[k] ?? 0)
  const st = { ...s, attrs, money: s.money + o.moneyPerMonth, meta: { ...s.meta, lastOriginTick: s.day } }
  return { st, om: o.moneyPerMonth }
}
/** 结算弹窗里补一行月度滴灌，避免「买煎饼 −¥8 却少 150」的糊涂账 */
function noteOriginInSettlement(st, om) {
  if (om === 0 || !st.lastSettlement) return st
  const line = om < 0
    ? `给老家寄了生活费 −¥${Math.abs(om).toLocaleString()}（每月固定）`
    : `老家寄钱来了 +¥${om.toLocaleString()}（每月固定）`
  return { ...st, lastSettlement: { ...st.lastSettlement, lines: [...st.lastSettlement.lines, line] } }
}
/** 跨天挂日程事件（第 210 天分歧强制插队由 core.beginDayEvent 处理） */
function withDayEvent(st, beforeDay) {
  return st.day !== beforeDay ? C.beginDayEvent(st) : st
}

// ── 引擎主体：内存态 + 订阅 ───────────────────────────────────
let state = null
let screen = 'start'          // start | create | game | ending
let draft = null
let log = []
let lastResult = null
let listeners = []
// 纯 UI 面板态（与 H5 zustand 的 creditOpen/activityOpen 对齐，不落盘、不进 GameState）
let panels = { credit: false, activity: false }
let creditTab = 'recharge'
let activityTab = 'acts'
let showLocked = false
// T1 今日排班表：纯 UI 态（不落盘到 GameState，仅「上次排班」存 wx storage 便利键）
const LS_PLANNER_LAST = 'hlg.dayPlanner.last'
const STEP_DELAY = 420
const FAST_DELAY = 40
let plannerOpen = false
let plannerSteps = []       // PlanStepRef[]
let plannerRun = null       // { base, plan, done, status, msg } | null
let plannerFast = false
let plannerMsg = null
let plannerLast = null
let plannerTimer = null
let plannerAlive = false
// T3：纯 UI 态（不进 GameState / 存档）；对话树、手动路径卡、排班打断卡与续跑回调
let dialogue = null            // { treeId, view, settled }
let manualInterrupt = null     // { id, title, nodeCount }
let plannerInterrupt = null    // InterruptCard | null
let plannerDecision = null     // (v: 'chat'|'skip'|'pause'|'push') => void
let plannerAfterDialogue = null

function loadLastPlan() {
  try {
    const p = wx.getStorageSync(LS_PLANNER_LAST)
    if (!p || !Array.isArray(p.steps) || typeof p.day !== 'number') return null
    const steps = p.steps.filter(s => s && typeof s.placeId === 'string' && typeof s.interiorId === 'string'
      && typeof s.spotId === 'string' && typeof s.actionId === 'string').slice(0, 20)
    return steps.length ? { day: p.day, steps } : null
  } catch (e) { return null }
}
function storeLastPlan(p) {
  try { wx.setStorageSync(LS_PLANNER_LAST, p) } catch (e) { /* 便利功能，存不进就算了 */ }
}
function resetPlanner() {
  plannerAlive = false
  if (plannerTimer) { clearTimeout(plannerTimer); plannerTimer = null }
  plannerOpen = false; plannerSteps = []; plannerRun = null
  plannerFast = false; plannerMsg = null
  plannerInterrupt = null; plannerDecision = null; plannerAfterDialogue = null
}

/** 手动路径时段边界对话卡：只走对话树，不碰数值边界；跨天/结局/事件/叙事弹窗优先 */
function manualDialogueCard(before, after) {
  if (before.day !== after.day || after.ending || after.pendingEvent || after.pendingNarrative) return null
  if (before.slot === after.slot) return null
  const d = I.pickInterrupt(after, I.readDismissed(after.day).ids)
  if (!d) return null
  I.markInterrupted(after.day, d.id)
  return { id: d.id, title: d.title, nodeCount: d.nodeCount }
}

function subscribe(fn) { listeners.push(fn); return () => { listeners = listeners.filter(x => x !== fn) } }
function emit() {
  const vm = buildVM({ state, screen, draft, log, lastResult, core: C,
                       panels, creditTab, activityTab, showLocked, dialogue, manualInterrupt })
  vm.planner = plannerOpen && state
    ? buildPlannerVM({ state, steps: plannerSteps, run: plannerRun, fast: plannerFast,
                       msg: plannerMsg, lastPlan: plannerLast, core: C,
                       busy: C.activityBusyLabel(state), interrupt: plannerInterrupt })
    : null
  listeners.forEach(fn => fn(vm))
}

function commit(next, opts = {}) {
  // T2 整局流水：所有状态迁移统一在这里记账，与 H5 17 处 withRunStats 同口径
  if (next) {
    const before = state
    state = withRunStats(before, next, { action: !!opts.action })
  }
  if (opts.save !== false) saveGame(state)
  if (opts.log) log = [...opts.log, ...log].slice(0, 60)
  if (opts.result !== undefined) lastResult = opts.result
  if (opts.screen) screen = opts.screen
  if (opts.clearLog) log = []
  emit()
}

function init() {
  const saved = loadGame()
  if (saved) state = hydrate(saved)
  emit()
  return { hasSave: !!saved }
}

// ── 创建流 ────────────────────────────────────────────────────
function startCreate() {
  draft = { name: randomName('M'), gender: 'M', origin: null, startCard: null, rerolls: 3, rolled: false,
            attrs: { STA: 10, RES: 10, SOC: 10, SKL: 10, WIL: 10 } }
  log = []; lastResult = null
  commit(null, { screen: 'create', save: false, clearLog: true })
}
function setName(n) { if (draft) { draft.name = n; commit(null, { save: false }) } }
function setGender(g) { if (draft) { draft.gender = g; if (!draft.name || draft.name.length < 2) draft.name = randomName(g); commit(null, { save: false }) } }
function setStartCard(id) {
  if (!draft || !C.startCardById(id)) return
  draft.startCard = id
  commit(null, { save: false })
}
function rollOrigin() {
  if (!draft) return
  if (draft.rolled && draft.rerolls <= 0) return
  draft.origin = pickOrigin()
  draft.rerolls = draft.rolled ? draft.rerolls - 1 : draft.rerolls
  draft.rolled = true
  commit(null, { save: false })
}
function adjAttr(a, delta) {
  if (!draft) return
  const attrs = { ...draft.attrs }
  const v = attrs[a] + delta
  if (v < 6 || v > 16) return
  if (delta > 0 && Object.keys(attrs).reduce((s, k) => s + attrs[k], 0) >= 50) return
  attrs[a] = v
  draft.attrs = attrs
  commit(null, { save: false })
}
function confirmCreate() {
  if (!draft || !draft.origin || !draft.startCard || !draft.name.trim()) return
  resetPlanner()
  let st = C.newGame(draft.name.trim(), draft.gender, draft.origin.id, draft.attrs,
                     { money: draft.origin.moneyMod, attrs: draft.origin.attrMods })
  st = C.applyStartCard(st, draft.startCard)
  st = { ...st, runStats: { ...emptyRunStats(), maxBurn: st.burn } }
  state = st
  // 新档预置默认排班到「照常过日子」；重开档覆盖旧档排班，避免串档
  storeLastPlan(C.DEFAULT_PLAN)
  commit(null, { screen: 'game' })
}

// ── 行动编排（与 store.doAction 对齐） ───────────────────────────
function findAct(placeId, interiorId, spotId, actionId) {
  const p = C.findPlace(placeId)
  itLoop: for (const it of p.interiors) {
    if (interiorId && it.id !== interiorId) continue
    for (const sp of it.spots) {
      if (spotId && sp.id !== spotId) continue
      for (const a of sp.actions) if (a.id === actionId) return { place: p, interior: it, spot: sp, act: a }
    }
  }
  return null
}

function doAction(placeId, interiorId, spotId, actionId) {
  const s = state
  if (!s || s.ending) return
  const found = findAct(placeId, interiorId, spotId, actionId)
  if (!found) return
  const { place, interior, act } = found
  // 位置与时间必须对得上（对齐 store 的两道闸）
  if (place.id !== s.place) { toast('你不在那儿。', '先走过去，再动手。'); return }
  if (!C.isPlaceOpen(place, s.slot)) {
    toast(`${place.name}已闭店。`, `营业 ${C.hoursText(place)}，现在是 ${C.minToHHMM(s.clock)}（${C.SLOTS[s.slot]}）。`)
    return
  }
  // 微行动链：开链后由链演出页推进
  if (act.kind === 'chain' && act.chainId) {
    const st = C.startChain(s, act.chainId)
    if (st !== s) commit(st)
    return
  }
  const before = s
  const { state: r, result } = C.runAction(s, act)
  const tick = originTick(r)
  let st = withDayEvent(noteOriginInSettlement(tick.st, tick.om), before.day)
  const slept = r.lastSettlement !== before.lastSettlement
  const dm = st.money - before.money - tick.om
  const line = { day: before.day, text: result.text, note: result.note, ok: result.ok, dm }
  const extra = tick.om !== 0
    ? [{ day: before.day, text: tick.om < 0 ? '给老家寄了生活费。' : '老家寄钱来了。',
         note: `每月固定 ${tick.om > 0 ? '+' : '−'}¥${Math.abs(tick.om).toLocaleString()}`, ok: true }] : []
  if (result.ok && !plannerOpen && !manualInterrupt) {
    const card = manualDialogueCard(before, st)
    if (card) manualInterrupt = card
  }
  commit(st, {
    action: result.ok,
    log: [line, ...extra],
    result: result.ok && !slept ? { text: result.text, note: result.note, p: result.p, dm, after: before.money + dm, om: tick.om } : null,
  })
}

function doRoadAct(roadId, actionId) {
  const s = state
  if (!s || s.ending) return
  const road = C.ROAD_ACTS.find(r => r.id === roadId)
  const act = road && road.acts.find(a => a.id === actionId)
  if (!act) return
  const before = s
  const { state: r, result } = C.runAction(s, act)
  const tick = originTick(r)
  const st = withDayEvent(tick.st, before.day)
  const dm = st.money - before.money - tick.om
  if (result.ok && !plannerOpen && !manualInterrupt) {
    const card = manualDialogueCard(before, st)
    if (card) manualInterrupt = card
  }
  commit(st, {
    action: result.ok,
    log: [{ day: before.day, text: result.text, note: result.note, ok: result.ok, dm }],
    result: result.ok ? { text: result.text, note: result.note, dm, after: before.money + dm, om: tick.om } : null,
  })
}

// ── 弹窗结算 ──────────────────────────────────────────────────
function resolveEventChoice(idx) {
  const s = state
  if (!s || !s.pendingEvent) return
  const before = s
  const { state: st, result } = C.resolveEvent(s, idx)
  const dm = st.money - before.money
  commit(st, { log: [{ day: before.day, text: result.text, note: result.note, ok: result.ok, dm }],
               result: { text: result.text, note: result.note, dm, after: st.money } })
}
function resolveNarrativeChoice(idx) {
  const s = state
  if (!s || !s.pendingNarrative) return
  const before = s
  const { state: st, result } = C.resolveNarrative(s, idx)
  const dm = st.money - before.money
  commit(st, { log: [{ day: before.day, text: result.text, note: result.note, ok: result.ok, dm }],
               result: { text: result.text, note: result.note, dm, after: st.money } })
}
function resolveStoryBeatChoice(beatId, idx) {
  const s = state
  if (!s || s.ending) return
  const before = s
  const { state: st, result } = C.resolveStoryBeat(s, beatId, idx)
  if (!result.ok) return
  const dm = st.money - before.money
  commit(st, { log: [{ day: before.day, text: result.text, note: result.note, ok: true, dm }],
               result: { text: result.text, note: result.note, dm, after: st.money } })
}

// ── 链 / 时段 / 收工 / 属性 / 导航 ──────────────────────────────
function chainStep(choiceIdx) {
  const s = state
  if (!s || !s.chainState) return
  const r = C.chainAdvance(s, choiceIdx === undefined ? null : choiceIdx)
  if (r.state === s) return
  commit(r.state, { result: r.done ? { text: '你到了。', note: '一天的班，就这样开始了。' } : null })
}
function chainExit() {
  const s = state
  if (!s || !s.chainState) return
  const st = C.chainFinish(s)
  commit(st, { log: [{ day: st.day, text: '动线（直接过去）', ok: true }],
               result: { text: '你到了。', note: '有些日子，路就是路，不是戏。' } })
}
function advanceSlot() { if (state) commit(C.nextSlot(state)) }
function forceEndDay() {
  const s = state
  if (!s || s.ending) return
  const before = s
  const { state: r } = C.endDay(s, s.slot)
  const tick = originTick(r)
  const st = withDayEvent(noteOriginInSettlement(tick.st, tick.om), before.day)
  commit(st, { log: [{ day: before.day, text: `第 ${before.day} 天结束`, note: '收工了。回家的路比来时更长一点。', ok: true }], result: null })
}
function allocPoint(a) { if (state) commit(C.spendPoint(state, a)) }
function navigate(placeId, interiorId) {
  const s = state
  if (!s) return
  // 自由前往（2026-12-27）：任意地点之间直接走、不限起点，只按步行距离推进时钟。
  // 规则（同地点不耗时 / 到公司按到达时刻打卡 / 跨时段翻 slot）全在 core.travelTo，与 H5 同源。
  const st = C.travelTo(s, placeId, interiorId)
  if (st === s) return
  commit(st)
}
function dismissResult() { commit(null, { result: null, save: false }) }
function acknowledgeSettlement() { if (state) commit({ ...state, lastSettlement: null }) }
function toast(text, note) { commit(null, { result: { text, note }, save: false }) }
function continueGame() { if (state) commit(null, { screen: 'game', save: false }) }
function gotoScreen(sc) {
  if (sc !== 'game') { resetPlanner(); dialogue = null; manualInterrupt = null }
  commit(null, { screen: sc, save: false })
}
function restart() {
  clearSave(); state = null; log = []; lastResult = null
  panels = { credit: false, activity: false }; creditTab = 'recharge'; activityTab = 'acts'; showLocked = false
  resetPlanner(); dialogue = null; manualInterrupt = null
  commit(null, { screen: 'start', save: false, clearLog: true })
}

// ── 积分与活动中心（与 H5 gameStore / ActivityPanel / CreditPanel 同口径） ──
function togglePanel(kind, v) {
  const next = v === undefined ? !panels[kind] : !!v
  if (kind === 'activity' && next && state) {
    const busy = C.activityBusyLabel(state)
    if (busy) { toast(busy, '当前仅可查看，不能执行。'); return }
    activityTab = 'acts'; showLocked = false
  }
  // 积分面板重开保留上次 tab（与 H5 CreditPanel 一致）；活动面板每次打开重置「可做」
  panels = { ...panels, [kind]: next }
  commit(null, { save: false })
}
function closePanels() {
  if (!panels.credit && !panels.activity) return
  panels = { credit: false, activity: false }
  commit(null, { save: false })
}
function setCreditTab(tab) { creditTab = tab; commit(null, { save: false }) }
function setActivityTab(tab) { activityTab = tab; commit(null, { save: false }) }
function toggleLocked() { showLocked = !showLocked; commit(null, { save: false }) }

/** 模拟充值：纯函数发分 + 落盘；只改 credit/creditLedger，绝不触碰天数/分支/结局 */
function doRecharge(tierId) {
  const s = state
  if (!s) return
  const r = C.recharge(s, tierId)
  if (!r.ok) { toast(r.msg); return }
  commit(r.state, { result: { text: r.msg } })
}
/** 兑换 AP / 技能 / 道具：规则全在 credits.ts */
function doRedeem(itemId) {
  const s = state
  if (!s) return
  const r = C.redeem(s, itemId)
  if (!r.ok) { toast(r.msg); return }
  commit(r.state, { result: { text: r.msg } })
}
/** 领取周目标：纯函数给积分 + 落盘；失败只提示，不改状态 */
function claimWeeklyGoal(goalId) {
  const s = state
  if (!s) return
  const r = C.claimWeekly(s, goalId)
  if (!r.ok) { toast(r.msg); return }
  commit(r.state, { result: { text: r.msg } })
}

// ── 今日排班表（T1，与 H5 DayPlanner 同口径；T3 打断卡暂不接入） ──
function togglePlanner(v) {
  const next = v === undefined ? !plannerOpen : !!v
  if (!next && plannerRun && plannerRun.status === 'running') return
  if (!next) { plannerInterrupt = null; plannerDecision = null; plannerAfterDialogue = null }
  if (next && state) {
    const busy = C.activityBusyLabel(state)
    if (busy) { toast(busy, '当前仅可查看，不能执行。'); return }
    plannerSteps = []; plannerRun = null; plannerFast = false; plannerMsg = null
    plannerLast = loadLastPlan()
  }
  plannerOpen = next
  commit(null, { save: false })
}
function plannerAdd(key) {
  if (!state || plannerRun) return
  const proj = C.projectPlan(state, plannerSteps)
  const pool = C.planPool(proj, state.meta && state.meta.actRuns)
  const it = pool.find(x => x.key === key)
  if (!it) return
  const ref = C.toRef(it)
  const chk = C.canAppend(proj, ref)
  if (!chk.ok) { plannerMsg = `「${it.name}」排不进去：${chk.reason}`; commit(null, { save: false }); return }
  plannerSteps = [...plannerSteps, ref]
  plannerMsg = null
  commit(null, { save: false })
}
function plannerRemove(idx) {
  if (plannerRun) return
  plannerSteps = plannerSteps.filter((_, i) => i !== idx)
  plannerMsg = null
  commit(null, { save: false })
}
function plannerClear() {
  if (plannerRun) return
  plannerSteps = []; plannerMsg = null
  commit(null, { save: false })
}
/** 自动排班（与 H5 DayPlanner 同源）：按当前状态生成草稿，仍可手动增删调整后再执行 */
function plannerAuto() {
  if (!state || plannerRun) return
  const busy = C.activityBusyLabel(state)
  if (busy) { plannerMsg = `${busy}。先处理完再排班。`; commit(null, { save: false }); return }
  const refs = C.autoPlan(state)
  if (!refs.length) {
    plannerMsg = '当前状态下没有可自动排的步骤，手动排几步或换个时段再试。'
    commit(null, { save: false })
    return
  }
  const replaced = plannerSteps.length > 0
  plannerSteps = refs
  const nFree = refs.filter(C.isFreeTravelRef).length
  plannerMsg = `已自动生成 ${refs.length} 步${nFree > 0 ? `（含 ${nFree} 步步行前往）` : ''}${replaced ? '，替换了原草稿' : ''}；可继续用 + / ✕ 调整。`
  commit(null, { save: false })
}
/** 照常过日子：逐条重放上次排班，能排几步填几步（不结算，仍需点执行） */
function plannerUseLast() {
  if (plannerRun || !plannerLast || !state) return
  let cur = [...plannerSteps]
  let applied = 0
  for (const ref of plannerLast.steps) {
    const p = C.projectPlan(state, [...cur, ref])
    if (p.blockedAt !== null || p.steps.length !== cur.length + 1) break
    cur = [...cur, ref]
    applied++
  }
  plannerSteps = cur
  const total = plannerLast.steps.length
  plannerMsg = applied === 0
    ? `第 ${plannerLast.day} 天的排班，现在一步都排不进去（条件/时段/AP 已变）。`
    : applied < total
      ? `已照搬 ${applied}/${total} 步，其余现在排不进；点「执行今天」才会结算。`
      : `已照搬第 ${plannerLast.day} 天的排班（${applied} 步）；点「执行今天」才会结算。`
  commit(null, { save: false })
}
function plannerStop(plan, base, i, reason) {
  if (!plannerAlive) return
  plannerRun = { base, plan, done: i, status: 'stopped', msg: reason }
  commit(null, { save: false })
}
function plannerFinish(plan, base) {
  if (!plannerAlive) return
  const saved = { day: base.day, steps: plan.map(r => ({ ...r })) }
  storeLastPlan(saved)
  plannerLast = saved
  plannerRun = { ...plannerRun, status: 'done', done: plan.length }
  commit(null, { save: false })
}
/** 执行今天：按序走与手动点击完全相同的 doAction → runAction 链路，每步落盘，失败停步 */
function plannerExec() {
  if (!state || plannerRun || plannerSteps.length === 0) return
  const busy = C.activityBusyLabel(state)
  if (busy) return
  const plan = plannerSteps.map(r => ({ ...r }))
  const base = state
  const pre = C.projectPlan(base, plan)
  if (pre.blockedAt !== null) {
    plannerMsg = `第 ${pre.blockedAt + 1} 步排不进：${pre.blockReason}`
    commit(null, { save: false })
    return
  }
  plannerFast = false
  plannerMsg = null
  plannerRun = { base, plan, done: 0, status: 'running', msg: '' }
  plannerAlive = true
  commit(null, { save: false })

  const scheduleNext = k => {
    if (!plannerAlive || !plannerOpen) return
    plannerTimer = setTimeout(() => step(k), plannerFast ? FAST_DELAY : STEP_DELAY)
  }
  const resumeAfter = i => {
    if (i + 1 < plan.length) scheduleNext(i + 1)
    else plannerFinish(plan, base)
  }
  // T3：时段边界 → 打断卡（数值边界替换首张卡，其次已解锁对话树；1 次/日，不改 GameState、不消耗随机数）
  const maybeInterrupt = (cur, after, i) => {
    const dismissed = I.readDismissed(after.day)
    const stepSlot = pre.steps[i] ? pre.steps[i].slot : cur.slot
    const nextSlot = i + 1 < plan.length ? (pre.steps[i + 1] ? pre.steps[i + 1].slot : null) : null
    if (!I.isSlotBoundary(cur, after, stepSlot, nextSlot)) return false
    const card = I.pickInterruptCard(after, dismissed.ids)
    if (!card) return false
    I.markInterrupted(after.day, card.id)
    plannerInterrupt = card
    plannerDecision = decision => {
      if (!plannerAlive || !plannerOpen) return
      if (card.kind === 'dialogue' && decision === 'chat') {
        openDialogue(card.id)
        plannerAfterDialogue = () => resumeAfter(i)
      } else {
        resumeAfter(i)
      }
    }
    commit(null, { save: false })
    return true
  }
  const step = i => {
    if (!plannerAlive || !plannerOpen) return
    const ref = plan[i]
    const cur = state
    if (!cur) return
    if (cur.ending) { plannerStop(plan, base, i, '这一局已经结束了，排班停止。'); return }
    if (C.isFreeTravelRef(ref)) {
      // 自由前往步骤：与活动中心「前往」同一条 navigate → core.travelTo 链路（步行耗时、不扣 AP）
      const chkF = C.checkFreeTravelStep(cur, ref)
      const destName = C.findPlace(ref.placeId).name
      if (!chkF.ok) { plannerStop(plan, base, i, `第 ${i + 1} 步「前往 · ${destName}」做不了：${chkF.reason}`); return }
      navigate(ref.placeId, ref.interiorId)
      const afterF = state
      if (!afterF || afterF === cur || afterF.place !== ref.placeId) {
        plannerStop(plan, base, i, `第 ${i + 1} 步「前往 · ${destName}」没有走成。`); return
      }
      plannerRun = { ...plannerRun, done: i + 1 }
      commit(null, { save: false })
      resumeAfter(i)
      return
    }
    const r = C.resolveRef(cur, ref)
    if (!r) { plannerStop(plan, base, i, `第 ${i + 1} 步的行动已不存在。`); return }
    const chk = C.checkStep(cur, r)
    if (!chk.ok) { plannerStop(plan, base, i, `第 ${i + 1} 步「${r.act.name}」做不了：${chk.reason}`); return }

    doAction(r.place.id, r.interior.id, ref.spotId, r.act.id)
    const after = state
    const log0 = log[0]
    if (after === cur || !log0 || log0.ok !== true) {
      plannerStop(plan, base, i,
        `第 ${i + 1} 步「${r.act.name}」没有做成${lastResult && lastResult.text ? '：' + lastResult.text : '。'}`)
      return
    }
    plannerRun = { ...plannerRun, done: i + 1 }
    commit(null, { save: false })
    if (after.day !== base.day || after.ending) {
      plannerRun = { ...plannerRun, status: 'done', done: i + 1 }
      commit(null, { save: false })
      if (after.ending) return
      plannerFinish(plan, base)
      return
    }
    if (maybeInterrupt(cur, after, i)) return
    resumeAfter(i)
  }
  plannerTimer = setTimeout(() => step(0), 16)
}
function plannerFastForward() {
  if (!plannerRun || plannerRun.status !== 'running') return
  plannerFast = true
  commit(null, { save: false })
}
function plannerReplan() {
  if (plannerRun && plannerRun.status === 'running') return
  plannerRun = null; plannerSteps = []; plannerMsg = null
  commit(null, { save: false })
}

// ── T3 对话树与打断卡（纯 UI 态；终点一次性 applyEffect 结算，中途关闭不结算） ──
function openDialogue(treeId) {
  const s = state
  const tree = C.dialogueById(treeId)
  if (!s || !tree) return
  const view = C.dialogueStart(tree, s)
  if (!view) return
  dialogue = { treeId, view, settled: false }
  emit()
}
function chooseDialogue(idx) {
  const s = state
  if (!s || !dialogue || dialogue.view.done) return
  const tree = C.dialogueById(dialogue.treeId)
  if (!tree) return
  const view = C.dialogueAdvance(tree, s, dialogue.view, idx)
  if (!view) return
  if (!view.done) { dialogue = { ...dialogue, view }; emit(); return }
  // 终点：走 gameCore.applyEffect 的同一套数值闸（等级缩放 / clamp / sceneFlags 幂等）
  const before = s
  const st = C.applyEffect(s, view.effects)
  const dm = st.money - before.money
  dialogue = { ...dialogue, view, settled: true }
  commit(st, {
    log: [{ day: before.day, text: tree.title, note: view.text, ok: true, dm }],
    result: { text: tree.title, note: view.text, dm, after: st.money, ok: true },
  })
}
function closeDialogue() {
  dialogue = null
  const cb = plannerAfterDialogue
  plannerAfterDialogue = null
  emit()
  if (cb) cb()
}
function decideManualInterrupt(v) {
  const card = manualInterrupt
  if (!card) return
  manualInterrupt = null
  emit()
  if (v === 'chat') openDialogue(card.id)
}
function decidePlannerInterrupt(v) {
  const fn = plannerDecision
  plannerDecision = null
  plannerInterrupt = null
  emit()
  if (fn) fn(v)
}
function openActivityDialogue(treeId) {
  closePanels()
  openDialogue(treeId)
}

module.exports = {
  init, hasSave, canContinue, subscribe,
  getVM: () => buildVM({ state, screen, draft, log, lastResult, core: C,
                         panels, creditTab, activityTab, showLocked, dialogue, manualInterrupt }),
  startCreate, setName, setGender, setStartCard, rollOrigin, adjAttr, confirmCreate,
  doAction, doRoadAct, resolveEventChoice, resolveNarrativeChoice, resolveStoryBeatChoice,
  chainStep, chainExit, advanceSlot, forceEndDay, allocPoint, navigate,
  dismissResult, acknowledgeSettlement, continueGame, gotoScreen, restart,
  togglePanel, closePanels, setCreditTab, setActivityTab, toggleLocked,
  doRecharge, doRedeem, claimWeeklyGoal,
  togglePlanner, plannerAdd, plannerRemove, plannerClear, plannerUseLast, plannerAuto,
  plannerExec, plannerFastForward, plannerReplan,
  openDialogue, chooseDialogue, closeDialogue, decideManualInterrupt,
  decidePlannerInterrupt, openActivityDialogue,
  getState: () => state,
}
