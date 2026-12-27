/**
 * verify-vm.mjs —— 遍历所有 UI 状态，检查 VM 是否可安全渲染（无函数/无 undefined 泄漏）。
 * WXML 不能渲染函数、不支持可选链；VM 里任何函数或 undefined 字段都是隐患。
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const mem = new Map()
global.wx = {
  setStorageSync: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  getStorageSync: k => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : ''),
  removeStorageSync: k => mem.delete(k),
}
const E = require(path.join(ROOT, 'utils/game-engine.js'))
const C = require(path.join(ROOT, 'core/game-core.js'))

let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error('  ✗', n, x) } }

/** 递归检查：函数泄漏为错误；undefined 只在允许列表里放过 */
function scan(obj, p = '', depth = 0) {
  if (depth > 8) return []
  const issues = []
  if (typeof obj === 'function') return [`${p} = <function> (WXML 不能渲染)`]
  if (obj === undefined) return [`${p} = undefined`]
  if (obj === null || typeof obj !== 'object') return []
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => issues.push(...scan(v, `${p}[${i}]`, depth + 1)))
  } else {
    for (const k of Object.keys(obj)) issues.push(...scan(obj[k], `${p}.${k}`, depth + 1))
  }
  return issues
}

let vm = null
E.subscribe(v => { vm = v })

// 状态 1：start
E.init()
let issues = scan(vm)
ok('start VM 无函数/undefined 泄漏', issues.length === 0, issues.slice(0, 4).join(' | '))

// 状态 2：create
E.startCreate()
issues = scan(vm)
ok('create VM 无泄漏', issues.length === 0, issues.slice(0, 4).join(' | '))
ok('create draft 字段齐', vm.draft && vm.draft.attrs && vm.draft.origin !== undefined)

// 状态 3：game 基础
E.rollOrigin(); E.setStartCard('local'); E.confirmCreate()
issues = scan(vm)
ok('game VM 无泄漏', issues.length === 0, issues.slice(0, 6).join(' | '))
ok('game 关键字段齐', !!vm.hud && !!vm.place && vm.places.length > 0 && !!vm.log)
ok('行动卡片无函数', vm.place.interiors.every(it => it.spots.every(sp => sp.actions.every(a => typeof a.ok === 'boolean' && typeof a.name === 'string'))))
ok('地点文本已预计算', typeof vm.placesText === 'string' && typeof vm.hasMultiFloor === 'boolean')

// 状态 3b：积分面板三栏 + 活动中心两 tab（含锁定折叠）
{
  const apOf = a => (a.apText === '免费' ? 0 : Number(a.apText.replace('AP ', '')))
  for (const tab of ['recharge', 'skill', 'item']) {
    E.togglePanel('credit', true); E.setCreditTab(tab)
    issues = scan(vm)
    ok(`积分面板 ${tab} VM 无泄漏`, issues.length === 0, issues.slice(0, 4).join(' | '))
  }
  ok('积分面板 HUD 与档位齐', typeof vm.hud.creditText === 'string' && !!vm.credit
     && vm.credit.tiers.length === 4 && vm.credit.incomeSkills.length > 0 && vm.credit.items.length > 0)
  E.closePanels()
  E.togglePanel('activity', true)
  issues = scan(vm)
  ok('活动中心 可做 VM 无泄漏', issues.length === 0, issues.slice(0, 4).join(' | '))
  ok('活动中心 可做项按 C3 排序（0AP 在前）',
     vm.activity.hereCards.every((a, i, arr) => i === 0 || apOf(arr[i - 1]) <= apOf(a)))
  E.toggleLocked()
  issues = scan(vm)
  ok('活动中心 锁定折叠 VM 无泄漏', issues.length === 0, issues.slice(0, 4).join(' | '))
  E.setActivityTab('weekly')
  issues = scan(vm)
  ok('活动中心 周目标 VM 无泄漏', issues.length === 0, issues.slice(0, 4).join(' | '))
  ok('周目标 3 个目标卡', vm.activity.weekly.goals.length === 3)
  E.closePanels()
  ok('关闭后面板视图清空', !vm.panels.credit && !vm.panels.activity && vm.credit === null && vm.activity === null)
}

// 状态 4：触发事件弹窗（造一个 pendingEvent 态）
{
  const s = E.getState()
  const withEvent = C.beginDayEvent({ ...s, day: s.day + 1 })
  // 直接调用引擎的存档迁移不易，改用 resolveEventChoice 前置：手动跑一次 forceEndDay 拿结算
  E.forceEndDay()
  issues = scan(vm)
  ok('结算 VM 无泄漏', issues.length === 0, issues.slice(0, 4).join(' | '))
  ok('结算弹窗 kind', vm.modal && vm.modal.kind === 'settlement', vm.modal && vm.modal.kind)
  ok('结算行有稳定 key', vm.modal.rows.every(r => typeof r.label === 'string'))
  ok('结算文案对象化', vm.modal.lines.every(l => typeof l.text === 'string' && typeof l.k === 'number'))
}

// 状态 5：逐日推进，覆盖事件弹窗 / 链 / 节拍 / 深夜
let sawEvent = false, sawChain = false, sawBeat = false, guard = 0
while (!E.getState().ending && guard++ < 1500) {
  const v = vm
  if (v.chain) { sawChain = true; E.chainStep(null); continue }
  if (v.modal) {
    if (v.modal.kind === 'event') { sawEvent = true; E.resolveEventChoice(0) }
    else if (v.modal.kind === 'narrative') E.resolveNarrativeChoice(0)
    else E.acknowledgeSettlement()
    continue
  }
  if (v.toast) { E.dismissResult(); continue }
  // 周期性打开活动中心：覆盖不同天数/地点/等级下的 86 条派生，检查无函数/undefined 泄漏
  if (guard % 97 === 0 && !v.chain && !v.modal) {
    E.togglePanel('activity', true)
    const pi = scan(vm)
    if (pi.length) ok(`长跑第 ${guard} 步活动中心 VM 无泄漏`, false, pi.slice(0, 4).join(' | '))
    E.closePanels()
    continue
  }
  if (v.beats && v.beats.length) sawBeat = true
  // 每 12 次做一个可用行动，制造链/节拍机会
  if (guard % 12 === 0) {
    const d = (() => {
      for (const it of v.place.interiors) for (const sp of it.spots) for (const a of sp.actions)
        if (a.ok && !a.isChain && !a.isNarrative) return { place: v.place.id, interior: it.id, spot: sp.id, act: a.id }
      return null
    })()
    if (d) { E.doAction(d.place, d.interior, d.spot, d.act); continue }
  }
  E.forceEndDay()
}
const i2 = scan(vm)
ok('长跑全程 VM 无泄漏', i2.length === 0, i2.slice(0, 6).join(' | '))
ok('覆盖到事件弹窗', sawEvent)
ok('覆盖到节拍/链之一', sawBeat || sawChain, `beat=${sawBeat} chain=${sawChain}`)

// 状态 6：结局
ok('结局 VM 无泄漏', scan(vm).length === 0, scan(vm).slice(0, 4).join(' | '))
ok('结局字段齐', vm.screen === 'ending' && vm.ending && vm.ending.lines.every(l => typeof l.text === 'string'))
ok('终局 day<=240', E.getState().day <= C.FINAL_DAY)

console.log(`\n[verify-vm] ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
