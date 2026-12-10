/**
 * 云存档 adapter（小程序侧），与 H5 src/save/cloudAdapter.ts 语义同构。
 *
 * 编排层 game-engine.js 全同步，因此云实现必须是「同步 adapter」：
 *   onLaunch 预取云档 → 写本地缓存 → 注入同步实现 → 页面层零改动；
 *   save() 同步写缓存 + 异步 flush（3s 去抖）；flush 用 CAS(rev)，
 *   409 存 pendingConflict，由首页 onShow 弹「用云端 / 用本机」二选一，绝不静默覆盖。
 *
 * 未配置 AUTH_ENDPOINT 时 enable() 立即返回 false，不注入、不发请求、零存储写入。
 */
const CFG = require('./app-config.js')
const Account = require('./account.js')
const Adapter = require('./save-adapter.js')
const AuthClient = require('./auth-client.js')

let cache = null
let rev = 0
let dirty = false
let timer = null
let pendingConflict = null
let enabled = false
let readyPromise = null

const cacheKey = u => 'u:' + u + ':cloud'
const readCache = u => { try { return wx.getStorageSync(cacheKey(u)) || null } catch (e) { return null } }
const writeCache = (u, s) => { try { wx.setStorageSync(cacheKey(u), s) } catch (e) {} }
const clearCache = u => { try { wx.removeStorageSync(cacheKey(u)) } catch (e) {} }

function deviceTag() {
  const k = 'hlg_mp_device_tag'
  try {
    let v = wx.getStorageSync(k)
    if (!v) { v = 'mp-' + Math.random().toString(36).slice(2, 8); wx.setStorageSync(k, v) }
    return v
  } catch (e) { return 'mp-fallback' }
}

const syncImpl = {
  load(userId) { return cache || readCache(userId) || null },
  save(userId, state) {
    cache = state
    writeCache(userId, state)
    dirty = true
    scheduleFlush()
  },
  clear(userId) {
    cache = null
    rev = 0
    dirty = false
    pendingConflict = null
    clearCache(userId)
    void AuthClient.deleteSave()
  },
  has(userId) { return !!(cache || readCache(userId)) },
}

async function flush() {
  if (!dirty || !cache) return
  const u = Account.currentUserIdSync()
  if (!u) return
  const r = await AuthClient.putSave({ state: cache, baseRev: rev, device_tag: deviceTag() })
  if (r.ok) { rev = r.data.rev; dirty = false; return }
  if (r.remote) { pendingConflict = r.remote; dirty = false; return }
  dirty = true   // 网络失败：下次 save 自然重试（离线 dirty）
}

function scheduleFlush() {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { timer = null; void flush() }, 3000)
}

async function pullRemote(userId) {
  // 首次同步三态：优先云端；云端无档则把本地（含未登录老档）一次性导入
  const local = Adapter.local.load(userId) || Adapter.local.load(null)
  cache = local
  const r = await AuthClient.getSave()
  if (r.ok) {
    cache = r.data.state
    rev = r.data.rev
    writeCache(userId, cache)
    return
  }
  if (r.status === 404 && local) {
    const w = await AuthClient.putSave({ state: local, baseRev: 0, device_tag: deviceTag() })
    if (w.ok) { rev = w.data.rev; dirty = false }
  }
}

async function enable() {
  if (!CFG.isConfigured()) return false
  const u = await Account.resolve()
  if (!u) return false
  await pullRemote(u)
  Adapter.setAdapter(syncImpl)
  enabled = true
  return true
}

/** 幂等 Promise，供 app.onLaunch 与首页 onShow 共同等待。 */
function ready() {
  if (!readyPromise) readyPromise = enable()
  return readyPromise
}

function conflict() { return pendingConflict }

async function resolveConflict(choice) {
  if (!pendingConflict) return
  const remote = pendingConflict
  pendingConflict = null
  const u = Account.currentUserIdSync()
  if (choice === 'remote') {
    dirty = false
    await pullRemote(u)
    return
  }
  if (!cache) return
  const w = await AuthClient.putSave({ state: cache, baseRev: remote.rev, device_tag: deviceTag() })
  if (w.ok) { rev = w.data.rev; dirty = false }
  else if (w.remote) pendingConflict = w.remote
  else dirty = true
}

/** 退出登录：撤销云实现注入，回到本地档（不改历史键名）。 */
function disable() {
  Adapter.setAdapter(null)
  cache = null
  rev = 0
  dirty = false
  pendingConflict = null
  enabled = false
  readyPromise = null
  if (timer) { clearTimeout(timer); timer = null }
}

module.exports = {
  enable: enable, ready: ready, disable: disable, flush: flush, syncImpl: syncImpl,
  conflict: conflict, resolveConflict: resolveConflict,
  isEnabled: () => enabled,
  _resetForTest: () => {
    cache = null; rev = 0; dirty = false; pendingConflict = null; enabled = false; readyPromise = null
    if (timer) { clearTimeout(timer); timer = null }
  },
}
