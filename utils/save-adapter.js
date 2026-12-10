/**
 * 存档适配器（小程序），与 H5 src/save/adapter.ts 同构。
 *
 * 契约为同步签名（load/save/clear/has，均带 userId），因为编排层 game-engine.js 全同步。
 * 云端 / 自建后端实现通过 setAdapter 注入，实现方需自行预取并把状态缓存到本地后注入，
 * 这样页面层与编排层零改动，离线时仍走本地兜底。
 *
 * 键名规则（重要）：
 *  - 未登录沿用历史键 hlg_main / hlg_snap0..2，老存档零迁移、既有回归不受影响；
 *  - 登录后用 u:<userId>:main / u:<userId>:snapN 按账号隔离；
 *  - clear 只删当前 userId 的 4 个键，不误删其它账号。
 */
const Account = require('./account.js')

const scope = u => (u ? `u:${u}:` : 'hlg_')
const keyMain = u => `${scope(u)}main`
const keySnap = (u, i) => `${scope(u)}snap${i}`

const local = {
  keysFor(u) {
    return { main: keyMain(u), snaps: [0, 1, 2].map(i => keySnap(u, i)) }
  },
  load(userId) {
    try {
      const main = wx.getStorageSync(keyMain(userId))
      if (main && main.day) return main
      // 主档损坏 → 取 day 最大的快照
      const snaps = [0, 1, 2].map(i => wx.getStorageSync(keySnap(userId, i))).filter(x => x && x.day)
      return snaps.sort((a, b) => b.day - a.day)[0] || null
    } catch (e) { return null }
  },
  save(userId, s) {
    try {
      wx.setStorageSync(keyMain(userId), s)
      wx.setStorageSync(keySnap(userId, s.day % 3), s)   // 轮转快照，主档损坏时兜底
    } catch (e) { console.warn('[save] 存档写入失败', e) }
  },
  clear(userId) {
    try {
      wx.removeStorageSync(keyMain(userId))
      for (let i = 0; i < 3; i++) wx.removeStorageSync(keySnap(userId, i))
    } catch (e) { /* fail-silent */ }
  },
  has(userId) {
    try { const m = wx.getStorageSync(keyMain(userId)); return !!(m && m.day) } catch (e) { return false }
  },
}

let custom = null

/** 注入云端 / 自建后端实现（同样同步签名）；传 null 回退纯本地。 */
function setAdapter(impl) { custom = impl || null }

/** 只有「已注入实现 + 已登录」才走注入实现，否则本地兜底。 */
function getAdapter() {
  const u = userId()
  return custom && u ? custom : local
}

function userId() { return Account.currentUserIdSync() }
function hasCustomAdapter() { return !!custom }

module.exports = { local, setAdapter, getAdapter, userId, hasCustomAdapter, keyMain, keySnap }
