#!/usr/bin/env node
/**
 * 存档适配器契约回归（小程序侧）：
 *   历史键兼容 / 快照轮转与损坏回退 / userId 隔离 / clear 范围 / 注入实现选路 / 默认零副作用。
 * 跑法：node build/verify-save-adapter.mjs
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const mem = new Map()
global.wx = {
  setStorageSync: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  getStorageSync: k => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : ''),
  removeStorageSync: k => mem.delete(k),
}

const A = require('../utils/save-adapter.js')
const Account = require('../utils/account.js')
const CFG = require('../utils/app-config.js')

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? ' · ' + d : ''}`) }
const st = day => ({ day, name: '测试', ending: null })

console.log('=== A. 未登录：历史键与行为零迁移 ===')
const k = A.local.keysFor(null)
ok('主档键仍为 hlg_main', k.main === 'hlg_main', k.main)
ok('快照键仍为 hlg_snap0..2', k.snaps.join(',') === 'hlg_snap0,hlg_snap1,hlg_snap2', k.snaps.join(','))
A.local.save(null, st(3))
ok('save 写入 hlg_main', mem.has('hlg_main'))
ok('load 往返一致', A.local.load(null)?.day === 3)
ok('has(null) 语义不变', A.local.has(null) === true)
ok('快照按 day%3 轮转', mem.has('hlg_snap0') && !mem.has('hlg_snap1'))
mem.set('hlg_main', { broken: true })
ok('主档损坏回退快照', A.local.load(null)?.day === 3, `day=${A.local.load(null)?.day}`)
A.local.clear(null)
ok('clear 删净历史 4 键', !mem.has('hlg_main') && [0, 1, 2].every(i => !mem.has(`hlg_snap${i}`)))

console.log('\n=== B. 登录后：按 userId 隔离 ===')
Account.setUserId('u_A')
ok('userId 已生效', A.userId() === 'u_A', String(A.userId()))
A.local.save('u_A', st(7))
const ka = A.local.keysFor('u_A')
ok('A 档键带 userId 前缀', ka.main === 'u:u_A:main', ka.main)
ok('A 档可读', A.local.load('u_A')?.day === 7)
Account.setUserId('u_B')
ok('切到 B 读不到 A 的档', A.local.load('u_B') === null)
A.local.save('u_B', st(9))
Account.setUserId('u_A')
ok('切回 A 档未被 B 覆盖', A.local.load('u_A')?.day === 7, `day=${A.local.load('u_A')?.day}`)
A.getAdapter().clear('u_A')
ok('clear(A) 只删 A', A.local.load('u_A') === null && A.local.load('u_B')?.day === 9)

console.log('\n=== C. 云 adapter 注入点选路 ===')
const custom = {
  load: async () => null, save: async () => {}, clear: async () => {}, has: async () => false,
}
A.setAdapter(custom)
ok('已登录 + 已注入 → 走注入实现', A.getAdapter() === custom)
Account.setUserId(null)
ok('未登录 → 回退本地兜底', A.getAdapter() === A.local)
Account.setUserId('u_A')
A.setAdapter(null)
ok('setAdapter(null) → 回退本地', A.getAdapter() === A.local)
ok('hasCustomAdapter 复位', A.hasCustomAdapter() === false)

console.log('\n=== D. 默认零副作用 ===')
ok('未配置时 isConfigured=false', CFG.isConfigured() === false)
ok('未配置时 isAccountEnabled=false', Account.isAccountEnabled() === false)
const before = mem.size
const resolved = await Account.resolve()
ok('resolve() 返回 null（单机）', resolved === null, String(resolved))
ok('resolve() 未发起任何存储写入', mem.size === before, `keys ${before} → ${mem.size}`)
ok('game-engine 可正常加载', (() => {
  try { require('../utils/game-engine.js'); return true } catch (e) { console.log('    ' + e.message); return false }
})())

console.log(`\n=== 存档适配器契约：通过 ${pass} / 失败 ${fail} ===`)
process.exit(fail ? 1 : 0)
