/**
 * interrupt.js —— T3 打断判定纯层（小程序移植，与 H5 src/dialogue/interrupt.ts 同口径）
 *
 * 解锁判据与解释器同源（dialogueEntries → evalCond(tree.when)）；
 * 排班路径用 pickInterruptCard（数值边界优先替换首张卡，其次已解锁对话树），
 * 手动路径只用 pickInterrupt（不弹数值预警卡）；两者共享 1 次/日锁。
 * 存储用 wx.getStorageSync / wx.setStorageSync（与 H5 浏览器存储环境隔离，键名一致）。
 */
const C = require('../core/game-core.js')

const LS_DIALOGUE_INTERRUPT = 'hlg.dayPlanner.dialogue'
const BOUNDARY_LIMITS = { burn: 80, meaning: 5, sleepDebt: 5 }
const MEANING_WARN_AFTER_WEEK = 7

function unlockedDialogues(s) {
  return C.dialogueEntries(s).filter(e => e.unlocked)
}

function isSlotBoundary(before, after, stepSlot, nextSlot) {
  return before.slot !== after.slot || (nextSlot !== null && nextSlot !== stepSlot)
}

function pickInterrupt(s, dismissed) {
  if (dismissed.length > 0) return null
  return unlockedDialogues(s)[0] || null
}

/** 当前越过哪些数值边界（burn → meaning → sleepDebt；空数组 = 未越界） */
function boundaryWarnings(s) {
  if (!s) return []
  const out = []
  if (s.burn >= BOUNDARY_LIMITS.burn) out.push({
    key: 'burn', title: '你先停一下', valueLabel: `燃尽 ${s.burn}/100`,
    text: '连着太久没睡过整觉。再往上就不是还能撑，是硬扛。',
  })
  if (s.day > MEANING_WARN_AFTER_WEEK && s.meaning <= BOUNDARY_LIMITS.meaning) out.push({
    key: 'meaning', title: '今天有点空', valueLabel: `意义感 ${s.meaning}`,
    text: '你有点想不起来当初为什么留在这座城。做点不为钱的事，比再刷一格 AP 有用。',
  })
  if (s.sleepDebt >= BOUNDARY_LIMITS.sleepDebt) out.push({
    key: 'sleepDebt', title: '欠了一身觉', valueLabel: `睡眠债 ${s.sleepDebt}`,
    text: '明天全属性按欠账打折。欠的觉，迟早要还。',
  })
  return out
}

/** 统一打断卡入口：当日未用 → 数值预警替换首张卡；否则取第一棵解锁树 */
function pickInterruptCard(s, dismissed) {
  if (dismissed.length > 0) return null
  const warns = boundaryWarnings(s)
  if (warns.length) return {
    kind: 'boundary',
    id: 'boundary:' + warns.map(w => w.key).join('+'),
    title: warns[0].title,
    warnings: warns,
  }
  const d = unlockedDialogues(s)[0] || null
  return d ? { kind: 'dialogue', id: d.id, title: d.title, nodeCount: d.nodeCount } : null
}

function readDismissed(day) {
  try {
    const raw = wx.getStorageSync(LS_DIALOGUE_INTERRUPT)
    if (!raw) return { day, ids: [] }
    const m = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!m || m.day !== day || !Array.isArray(m.ids)) return { day, ids: [] }
    return { day, ids: m.ids.filter(x => typeof x === 'string') }
  } catch (e) { return { day, ids: [] } }
}

function markInterrupted(day, id) {
  const cur = readDismissed(day)
  const next = cur.ids.length ? cur : { day, ids: [id] }
  try { wx.setStorageSync(LS_DIALOGUE_INTERRUPT, JSON.stringify(next)) } catch (e) { /* 存不下仅失去当日去重 */ }
  return next
}

module.exports = {
  LS_DIALOGUE_INTERRUPT, BOUNDARY_LIMITS, MEANING_WARN_AFTER_WEEK,
  unlockedDialogues, isSlotBoundary, pickInterrupt,
  boundaryWarnings, pickInterruptCard, readDismissed, markInterrupted,
}
