/**
 * 统一身份层（小程序），与 H5 src/save/account.ts 同构。
 *
 * 默认零副作用：真实 AppID / 后端未配置时 resolve() 立即返回 null，
 * 不调用登录接口、不发请求、不写身份信息，游戏仍是单机本地档。
 * 就绪后在 app.onLaunch 或首页 onShow 调一次 resolve()，再进游戏即可按 userId 隔离存档。
 */
const CFG = require('./app-config.js')

let provider = null
let cached = null
let resolved = false

/** 注入自定义登录实现（{ getUserId(): Promise<string|null> }）；传 null 回到默认实现。 */
function configureAccount(p) {
  provider = p || null
  cached = null
  resolved = false
}

function currentUserIdSync() { return resolved ? cached : null }
function isAccountEnabled() { return !!provider || CFG.isConfigured() }
function setUserId(id) { cached = id || null; resolved = true }

function wxLogin() {
  return new Promise(res => {
    if (typeof wx === 'undefined' || typeof wx.login !== 'function') { res(null); return }
    try {
      wx.login({
        success: r => res(r && r.code ? r.code : null),
        fail: () => res(null),
      })
    } catch (e) { res(null) }
  })
}

/** code → 后端换统一 userId。AUTH_ENDPOINT 为空或 wx.request 不可用时直接返回 null。 */
function exchangeCode(code) {
  return new Promise(res => {
    if (!CFG.AUTH_ENDPOINT || typeof wx === 'undefined' || typeof wx.request !== 'function') { res(null); return }
    try {
      wx.request({
        url: CFG.AUTH_ENDPOINT,
        method: 'POST',
        data: { code, appid: CFG.APPID },
        success: r => {
          const j = r && r.data
          res(j && typeof j.userId === 'string' && j.userId ? j.userId : null)
        },
        fail: () => res(null),
      })
    } catch (e) { res(null) }
  })
}

/** 解析统一 userId 并写入同步缓存，供存档层读取。 */
async function resolve() {
  if (provider) {
    try { cached = await provider.getUserId() } catch (e) { cached = null }
  } else if (CFG.isConfigured()) {
    const code = await wxLogin()
    cached = code ? await exchangeCode(code) : null
  } else {
    cached = null
  }
  resolved = true
  return cached
}

module.exports = {
  configureAccount, resolve, setUserId,
  currentUserIdSync, isAccountEnabled,
}
