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

function subscribe(fn) { listeners.push(fn); return () => { listeners = listeners.filter(x => x !== fn) } }
function emit() {
  const vm = buildVM({ state, screen, draft, log, lastResult, core: C,
                       panels, creditTab, activityTab, showLocked })
  listeners.forEach(fn => fn(vm))
}

function commit(next, opts = {}) {
  if (next) state = next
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
  draft = { name: randomName('M'), gender: 'M', origin: null, rerolls: 3, rolled: false,
            attrs: { STA: 10, RES: 10, SOC: 10, SKL: 10, WIL: 10 } }
  log = []; lastResult = null
  commit(null, { screen: 'create', save: false, clearLog: true })
}
function setName(n) { if (draft) { draft.name = n; commit(null, { save: false }) } }
function setGender(g) { if (draft) { draft.gender = g; if (!draft.name || draft.name.length < 2) draft.name = randomName(g); commit(null, { save: false }) } }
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
  if (!draft || !draft.origin || !draft.name.trim()) return
  state = C.newGame(draft.name.trim(), draft.gender, draft.origin.id, draft.attrs,
                    { money: draft.origin.moneyMod, attrs: draft.origin.attrMods })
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
  commit(st, {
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
  commit(st, {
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
  const p = C.findPlace(placeId)
  commit(C.pushRoute({ ...s, place: placeId, interior: interiorId || p.interiors[0].id }, placeId))
}
function dismissResult() { commit(null, { result: null, save: false }) }
function acknowledgeSettlement() { if (state) commit({ ...state, lastSettlement: null }) }
function toast(text, note) { commit(null, { result: { text, note }, save: false }) }
function continueGame() { if (state) commit(null, { screen: 'game', save: false }) }
function gotoScreen(sc) { commit(null, { screen: sc, save: false }) }
function restart() {
  clearSave(); state = null; log = []; lastResult = null
  panels = { credit: false, activity: false }; creditTab = 'recharge'; activityTab = 'acts'; showLocked = false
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
  if (kind === 'credit' && next) creditTab = 'recharge'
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

module.exports = {
  init, hasSave, canContinue, subscribe,
  getVM: () => buildVM({ state, screen, draft, log, lastResult, core: C,
                         panels, creditTab, activityTab, showLocked }),
  startCreate, setName, setGender, rollOrigin, adjAttr, confirmCreate,
  doAction, doRoadAct, resolveEventChoice, resolveNarrativeChoice, resolveStoryBeatChoice,
  chainStep, chainExit, advanceSlot, forceEndDay, allocPoint, navigate,
  dismissResult, acknowledgeSettlement, continueGame, gotoScreen, restart,
  togglePanel, closePanels, setCreditTab, setActivityTab, toggleLocked,
  doRecharge, doRedeem, claimWeeklyGoal,
  getState: () => state,
}
