#!/usr/bin/env node
/**
 * 小程序云存档 adapter 契约回归（自包含 wx stub + 协议层 mock 后端）。
 *
 * 覆盖：
 *   - 默认态零副作用（不发 wx.request、不写存储、resolve() 返回 null、历史键不变）
 *   - 微信登录 → 手输手机号 + 短信码 → 同手机号不同微信号同 userId
 *   - 同步 adapter 签名（save/load 立即生效）、预取缓存、老档一次性导入
 *   - flush 的 CAS(rev)、409 → pendingConflict、二选一不静默覆盖、clear 与 disable
 *
 * 说明：后端协议实现由 H5 `server/verify-server.mjs`（26 项）与
 * `scripts/auth-contract-sim.mjs`（31 项，真实后端）覆盖，本脚本只验小程序侧编排。
 * 跑法：node build/verify-cloud-adapter.mjs
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ── wx stub ──
const mem = new Map()
let requestCalls = 0
let wxCodeSeq = 0

function createMockBackend() {
  const byPhone = new Map()
  const saves = new Map()
  const tickets = new Map()
  const sms = new Map()
  const sessions = new Map()
  let ticketSeq = 0, userSeq = 0, tokenSeq = 0
  const tokenOf = c => { const m = String(c || '').match(/hlg_session=([^;]+)/); return m ? m[1] : '' }
  const R = (statusCode, data, header) => ({ statusCode: statusCode, data: data, header: header || {} })

  return {
    handle(method, p, d, cookie) {
      const uid = sessions.get(tokenOf(cookie)) || null
      d = d || {}
      if (p === '/auth/wechat' && method === 'POST') {
        const t = 'tk' + (++ticketSeq)
        tickets.set(t, { appid: d.appid, openid: 'o_' + d.code })
        return R(200, { loginTicket: t })
      }
      if (p === '/auth/sms/send' && method === 'POST') {
        if (!/^1[3-9]\d{9}$/.test(String(d.phone || ''))) return R(400, { code: 'PHONE_INVALID' })
        if (!tickets.has(d.ticket)) return R(401, { code: 'WECHAT_CODE_INVALID' })
        sms.set(d.phone, '123456')
        return R(200, { ok: true })
      }
      if (p === '/auth/bind' && method === 'POST') {
        if (String(d.smsCode) !== sms.get(d.phone)) return R(400, { code: 'SMS_CODE_INVALID' })
        if (!tickets.has(d.ticket)) return R(401, { code: 'WECHAT_CODE_INVALID' })
        tickets.delete(d.ticket)
        let id = byPhone.get(d.phone)
        if (!id) { id = 'u' + (++userSeq); byPhone.set(d.phone, id) }
        const tok = 'sess' + (++tokenSeq)
        sessions.set(tok, id)
        return R(200, { userId: id }, { 'Set-Cookie': 'hlg_session=' + tok + '; HttpOnly' })
      }
      if (p === '/session' && method === 'GET') return uid ? R(200, { userId: uid }) : R(401, { code: 'PHONE_REQUIRED' })
      if (p === '/save' && method === 'GET') {
        if (!uid) return R(401, { code: 'PHONE_REQUIRED' })
        const s = saves.get(uid)
        if (!s) return R(404, { code: 'NOT_FOUND' })
        return R(200, { state: s.state, rev: s.rev, day: s.day, device_tag: s.device_tag, updated_at: 'now' })
      }
      if (p === '/save' && method === 'PUT') {
        if (!uid) return R(401, { code: 'PHONE_REQUIRED' })
        const cur = saves.get(uid)
        if (!cur) {
          saves.set(uid, { state: d.state, rev: 1, day: d.state.day, device_tag: d.device_tag })
          return R(200, { rev: 1 })
        }
        if (cur.rev !== d.baseRev) {
          return R(409, { code: 'CONFLICT', remote: { rev: cur.rev, day: cur.day, device_tag: cur.device_tag, updated_at: 'now' } })
        }
        cur.state = d.state; cur.rev = d.baseRev + 1; cur.day = d.state.day; cur.device_tag = d.device_tag
        return R(200, { rev: cur.rev })
      }
      if (p === '/save' && method === 'DELETE') {
        if (!uid) return R(401, { code: 'PHONE_REQUIRED' })
        saves.delete(uid)
        return R(204, {})
      }
      // logout 必须带 token 到服务端 revoke（与 H5 语义一致）；先清 cookie 再请求会导致 token 仍有效
      if (p === '/auth/logout' && method === 'POST') {
        const tok = tokenOf(cookie)
        if (tok) sessions.delete(tok)
        return R(204, {}, { 'Set-Cookie': 'hlg_session=; Max-Age=0' })
      }
      return R(404, { code: 'NOT_FOUND' })
    },
    cookieOf: () => mem.get('hlg_session') || '',
    saves: saves,
  }
}

const backend = createMockBackend()
global.wx = {
  setStorageSync: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  getStorageSync: k => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : ''),
  removeStorageSync: k => mem.delete(k),
  login: o => o.success({ code: 'mp-code-' + (++wxCodeSeq) }),
  request: o => {
    requestCalls++
    const u = new URL(o.url)
    const r = backend.handle(o.method, u.pathname, o.data, o.header && o.header.Cookie)
    o.success({ statusCode: r.statusCode, data: r.data, header: r.header })
  },
  showToast: () => {}, showModal: () => {}, navigateTo: () => {}, navigateBack: () => {},
}

const CFG = require('../utils/app-config.js')
const Account = require('../utils/account.js')
const AuthClient = require('../utils/auth-client.js')
const Adapter = require('../utils/save-adapter.js')
const Cloud = require('../utils/cloud-adapter.js')

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? ' · ' + d : ''}`) }
const PHONE = '13800138000'

async function bindFlow(code, phone = PHONE) {
  const t = await Account.wechatLogin(code)
  await Account.sendSms(phone, t)
  return Account.bindPhone(phone, '123456', t)
}

try {
  console.log('=== A. 默认态零副作用 ===')
  ok('未配置时 isConfigured=false', CFG.isConfigured() === false)
  ok('未配置时 isAccountEnabled=false', Account.isAccountEnabled() === false)
  const beforeKeys = mem.size
  const resolved = await Account.resolve()
  ok('resolve() 返回 null（单机）', resolved === null, String(resolved))
  ok('resolve() 不发 wx.request', requestCalls === 0)
  ok('resolve() 不写任何存储', mem.size === beforeKeys, `keys ${beforeKeys} → ${mem.size}`)
  ok('enable() 未配置时返回 false', (await Cloud.enable()) === false)
  ok('未注入云 adapter', Adapter.getAdapter() === Adapter.local)
  ok('历史主档键仍为 hlg_main', Adapter.local.keysFor(null).main === 'hlg_main')
  Adapter.local.save(null, { day: 3, tag: 'legacy' })
  ok('老档写入 hlg_main', mem.has('hlg_main') && Adapter.local.load(null).tag === 'legacy')

  console.log('\n=== B. 配置态：两阶段绑定与 userId 唯一关联 ===')
  CFG.isConfigured = () => true
  CFG.APPID = 'wxtest1234567890'
  CFG.AUTH_ENDPOINT = 'http://mock.local'
  AuthClient._resetForTest()
  Cloud._resetForTest()
  Account.setUserId(null)
  const c1 = await Account.wxLogin()
  ok('wx.login 拿到 code', !!c1, c1)
  const t1 = await Account.wechatLogin(c1)
  ok('阶段 A 换到 loginTicket', !!t1)
  const smsR = await Account.sendSms(PHONE, t1)
  ok('阶段 B1 发码成功', smsR.ok === true)
  const u1 = await Account.bindPhone(PHONE, '123456', t1)
  ok('阶段 B2 绑定得到 userId', !!u1, String(u1))
  ok('session 已持久化到 storage', !!mem.get('hlg_session'))
  const c2 = await Account.wxLogin()
  const t2 = await Account.wechatLogin(c2)
  await Account.sendSms(PHONE, t2)
  const u2 = await Account.bindPhone(PHONE, '123456', t2)
  ok('同手机号 + 不同微信号 → 同一 userId', u2 === u1)
  const badPhone = await AuthClient.sendSms('1380013800', t2)
  ok('非法手机号 PHONE_INVALID 可见', badPhone.code === 'PHONE_INVALID')

  console.log('\n=== C. 同步 adapter、预取与老档导入 ===')
  ok('enable() 注入成功', (await Cloud.enable()) === true)
  ok('getAdapter 走同步云实现', Adapter.getAdapter() === Cloud.syncImpl)
  ok('老档一次性导入云端', backend.saves.size === 1, 'saves=' + backend.saves.size)
  const cached = Cloud.syncImpl.load(u1)
  ok('同步 load 立即拿到预取档', !!cached && cached.tag === 'legacy')
  Cloud.syncImpl.save(u1, { day: 7, tag: 'mp-write' })
  ok('同步 save 立即生效', Cloud.syncImpl.load(u1).day === 7)
  ok('本地缓存已写入', !!mem.get('u:' + u1 + ':cloud'))
  await Cloud.flush()
  const remote = Cloud.syncImpl.load(u1)
  ok('flush 后云端 rev 递增', backend.saves.get(u1).rev === 2 && remote.tag === 'mp-write')

  console.log('\n=== D. CAS 冲突与二选一 ===')
  // 云端领先：模拟另一端写入
  backend.handle('PUT', '/save', { state: { day: 9, tag: 'web-ahead' }, baseRev: 2, device_tag: 'web-1' }, backend.cookieOf())
  ok('云端 rev 领先到 3', backend.saves.get(u1).rev === 3)
  Cloud.syncImpl.save(u1, { day: 8, tag: 'mp-stale' })
  await Cloud.flush()
  const cf = Cloud.conflict()
  ok('409 产生 pendingConflict', !!cf && cf.rev === 3)
  ok('云端未被静默覆盖', backend.saves.get(u1).state.tag === 'web-ahead')
  await Cloud.resolveConflict('local')
  ok('选「用本机」后冲突清空', Cloud.conflict() === null)
  ok('按 remote.rev 强制覆盖成功', backend.saves.get(u1).state.tag === 'mp-stale' && backend.saves.get(u1).rev === 4)
  backend.handle('PUT', '/save', { state: { day: 12, tag: 'web-ahead2' }, baseRev: 4, device_tag: 'web-1' }, backend.cookieOf())
  Cloud.syncImpl.save(u1, { day: 11, tag: 'mp-stale2' })
  await Cloud.flush()
  ok('第二次冲突已产生', !!Cloud.conflict())
  await Cloud.resolveConflict('remote')
  ok('选「用云端」后重新预取', Cloud.syncImpl.load(u1).tag === 'web-ahead2')

  console.log('\n=== E. clear / disable / 隔离 ===')
  Cloud.syncImpl.clear(u1)
  ok('clear 清空本地缓存', !mem.has('u:' + u1 + ':cloud'))
  ok('clear 同步删除云端档', backend.saves.size === 0)
  Cloud.disable()
  ok('disable 后回退本地 adapter', Adapter.getAdapter() === Adapter.local)
  ok('disable 后 isEnabled=false', Cloud.isEnabled() === false)
  // 登出语义：必须先带 token 请求后端 revoke 再清本地 cookie（顺序颠倒会留活 token）
  const tokBefore = backend.cookieOf()
  await AuthClient.logout()
  ok('登出后本地 cookie 已清', !mem.get('hlg_session'))
  const replay = backend.handle('GET', '/session', {}, tokBefore)
  ok('登出后旧服务端 token 被撤销（重放 401）', replay.statusCode === 401)
  // 不同手机号放最后：bind 会切换 session，之后不再做云档读写
  const c3 = await Account.wxLogin()
  const t3 = await Account.wechatLogin(c3)
  await Account.sendSms('13900139000', t3)
  const u3 = await Account.bindPhone('13900139000', '123456', t3)
  ok('不同手机号 → 账号隔离', !!u3 && u3 !== u1)
  ok('wx.request 仅在配置态发起', requestCalls > 0)
} finally {
  Cloud._resetForTest()
  AuthClient._resetForTest()
}

console.log(`\n=== 小程序云存档契约：通过 ${pass} / 失败 ${fail} ===`)
process.exit(fail ? 1 : 0)
