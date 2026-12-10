/**
 * 统一身份层（小程序），与 H5 src/save/account.ts 同构。
 *
 * 默认零副作用：真实 AppID / 后端未配置时 resolve() 立即返回 null，
 * 不调用登录接口、不发请求、不写身份信息，游戏仍是单机本地档。
 *
 * v1.1 改动：微信登录只换短时 loginTicket（阶段 A），不产生 userId；
 * userId 由「用户手动输入手机号 + 短信验证码」绑定后产生（阶段 B）。
 * resolve() 只读已有 session，不会自动登录 —— 登录必须由用户在登录页完成。
 */
const CFG = require('./app-config.js')
const AuthClient = require('./auth-client.js')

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

/** 阶段 A：wx.login code → 后端换短时票据（只记 openid/unionid，不产生 userId）。 */
function wechatLogin(code) {
  if (!CFG.isConfigured()) return Promise.resolve(null)
  return AuthClient.wechatLogin(code, CFG.APPID).then(r => (r.ok && r.data.loginTicket ? r.data.loginTicket : null))
}

/** 阶段 B1：手动输入手机号 → 发短信验证码。 */
function sendSms(phone, ticket) {
  if (!CFG.isConfigured()) return Promise.resolve({ ok: false, code: 'NOT_CONFIGURED' })
  return AuthClient.sendSms(phone, ticket)
}

/** 阶段 B2：手机号 + 验证码 → userId，成功后写入同步缓存。 */
function bindPhone(phone, smsCode, ticket) {
  if (!CFG.isConfigured()) return Promise.resolve(null)
  return AuthClient.bind(phone, smsCode, ticket).then(r => {
    if (!r.ok || !r.data.userId) return null
    setUserId(r.data.userId)
    return r.data.userId
  })
}

function signOut() {
  return AuthClient.logout().then(() => { setUserId(null) })
}

/** 解析已有身份。未配置 / 无 wx.request 时零副作用，直接返回 null。 */
async function resolve() {
  if (provider) {
    try { cached = await provider.getUserId() } catch (e) { cached = null }
  } else if (CFG.isConfigured() && typeof wx !== 'undefined' && typeof wx.request === 'function') {
    const s = await AuthClient.session()
    cached = s.ok && s.data.userId ? s.data.userId : null
  } else {
    cached = null
  }
  resolved = true
  return cached
}

module.exports = {
  configureAccount, resolve, setUserId, signOut,
  currentUserIdSync, isAccountEnabled,
  wxLogin, wechatLogin, sendSms, bindPhone,
}
