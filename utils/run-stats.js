/**
 * 整局累计流水（T2 结局账单卡）—— 小程序编排层维护，core 规则零改动。
 *
 * 与 H5 src/store/runStats.ts 逐行同口径：
 *   - 每次 before → after 的状态迁移只记「钱从哪来、到哪去」，不改 after 的玩法数值；
 *   - 日结 lastSettlement 变化时拆毛收入（wage+side）与毛支出（rent+metro+food+misc）；
 *   - 其余 money 差额（行动收支、老家月度滴灌、积分消费等）按正负分别入账；
 *   - 老档没有 runStats 时从升级点起记，并标 legacy=true，账单卡如实说明「非全程」。
 * 小程序在 utils/game-engine.js 的 commit() 统一包一次，覆盖全部状态迁移点。
 */

const emptyRunStats = () => ({ income: 0, expense: 0, maxBurn: 0, actions: 0 })

function withRunStats(before, after, opts = {}) {
  if (!after) return after
  const legacy = Boolean(before && !before.runStats && !after.runStats)
  const stats = after.runStats || (before && before.runStats) || emptyRunStats()
  const delta = before ? after.money - before.money : 0
  const settled = after.lastSettlement && after.lastSettlement !== (before && before.lastSettlement)
    ? after.lastSettlement : null
  const gross = settled ? settled.wage + settled.side : 0
  const spend = settled ? settled.rent + settled.metro + settled.food + settled.misc : 0
  const other = delta - (settled ? settled.net : 0)
  return {
    ...after,
    runStats: {
      income: stats.income + gross + Math.max(0, other),
      expense: stats.expense + spend + Math.max(0, -other),
      maxBurn: Math.max(stats.maxBurn, before ? before.burn : 0, after.burn),
      actions: stats.actions + (opts.action ? 1 : 0),
      legacy: stats.legacy || legacy || undefined,
    },
  }
}

module.exports = { emptyRunStats, withRunStats }
