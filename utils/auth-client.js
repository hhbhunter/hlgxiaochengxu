/**
 * 自建后端 8 接口客户端（小程序侧），与 H5 src/save/authClient.ts 同构。
 *
 * 小程序 wx.request 不自动管理 Cookie，这里手工持久化 hlg_session 到 storage。
 * 未配置 AUTH_ENDPOINT 或 wx.request 不可用时一律返回 NETWORK_ERROR，不发请求。
 */
const CFG = require('./app-config.js')

const COOKIE_KEY = 'hlg_session'
let cookie = ''

function loadCookie() {
  if (cookie) return
  try { cookie = wx.getStorageSync(COOKIE_KEY) || '' } catch (e) { cookie = '' }
}
function saveCookie(sc) {
  const first = String(sc || '').split(';')[0]
  const eq = first.indexOf('=')
  const v = eq >= 0 ? first.slice(eq + 1) : ''
  cookie = v ? COOKIE_KEY + '=' + v : ''
  try {
    if (v) wx.setStorageSync(COOKIE_KEY, cookie)
    else wx.removeStorageSync(COOKIE_KEY)
  } catch (e) { /* fail-silent */ }
}
function clearCookie() { cookie = ''; try { wx.removeStorageSync(COOKIE_KEY) } catch (e) {} }

const validPhone = p => /^1[3-9]\d{9}$/.test(String(p || ''))

function request(method, path, data) {
  return new Promise(resolve => {
    if (!CFG.AUTH_ENDPOINT || typeof wx === 'undefined' || typeof wx.request !== 'function') {
      resolve({ ok: false, status: 0, code: 'NETWORK_ERROR' })
      return
    }
    loadCookie()
    const header = {}
    if (data !== undefined) header['Content-Type'] = 'application/json'
    if (cookie) header.Cookie = cookie
    try {
      wx.request({
        url: CFG.AUTH_ENDPOINT.replace(/\/+$/, '') + path,
        method: method,
        data: data,
        header: header,
        success: r => {
          const sc = r && r.header && (r.header['Set-Cookie'] || r.header['set-cookie'])
          if (sc) saveCookie(sc)
          const status = r && r.statusCode ? r.statusCode : 0
          const j = r && r.data && typeof r.data === 'object' ? r.data : {}
          if (status >= 200 && status < 300) resolve({ ok: true, status: status, data: j })
          else resolve({ ok: false, status: status, code: j.code || 'HTTP_' + status, remote: j.remote || null })
        },
        fail: () => resolve({ ok: false, status: 0, code: 'NETWORK_ERROR' }),
      })
    } catch (e) { resolve({ ok: false, status: 0, code: 'NETWORK_ERROR' }) }
  })
}

module.exports = {
  validPhone: validPhone,
  wechatLogin: (code, appid) => request('POST', '/auth/wechat', { code: code, appid: appid }),
  sendSms: (phone, ticket) => request('POST', '/auth/sms/send', { phone: phone, ticket: ticket }),
  bind: (phone, smsCode, ticket) => request('POST', '/auth/bind', { phone: phone, smsCode: smsCode, ticket: ticket }),
  session: () => request('GET', '/session'),
  // 先带 Cookie 请求后端撤销 session（后端 bearerOrCookie 取 token 后 revoke），
  // 再清本地 Cookie。顺序颠倒会导致登出请求无凭据、服务端 token 7 天内仍有效。
  logout: () => request('POST', '/auth/logout').then(r => { clearCookie(); return r }),
  getSave: () => request('GET', '/save'),
  putSave: body => request('PUT', '/save', body),
  deleteSave: () => request('DELETE', '/save'),
  _resetForTest: () => { cookie = '' },
}
