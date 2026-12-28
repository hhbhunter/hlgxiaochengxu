/**
 * verify-p0-ui.mjs —— 小程序体验层对齐（P0）端到端编排断言。
 *
 * 覆盖：HUD 积分入口 → 充值 → 技能/道具/AP 兑换 → 活动中心 2 tab（可做/周目标）
 *       → 就地执行 / 异地前往 / 锁定只读 → 阻塞态禁开 → 周目标领取与日闸
 *       → A3 第 N 次旁白透传 → 积分红线（不碰天数/分支/结局）。
 * 全部走 utils/game-engine.js 与 view-model.js，不复制规则判据。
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
let vm = null
E.subscribe(v => { vm = v })

E.init()
E.startCreate()
E.rollOrigin()
E.setStartCard('local')
E.confirmCreate()
const s0 = E.getState()
const redlineFields = () => {
  const s = E.getState()
  return [s.day, s.ending || '', s.crossroad || '', s.relChen, s.relLin, s.meaning].join('|')
}
const baseline = redlineFields()

console.log('\n=== A 积分面板与充值 ===')
ok('HUD 有积分余额', typeof vm.hud.creditText === 'string' && vm.hud.credit === 0)
E.togglePanel('credit', true)
ok('积分面板可打开且默认充值 tab', vm.panels.credit && vm.credit.tab === 'recharge' && vm.credit.tiers.length === 4)
ok('充值红线明说', vm.credit.redline.includes('不能跳天数') && vm.credit.redline.includes('结局'))
E.doRecharge('c68')
ok('c68 档发 680+85=765 分', E.getState().credit === 765, String(E.getState().credit))
ok('充值流水记 1 笔', E.getState().creditLedger.length === 1 && !vm.credit.ledgerEmpty)
ok('充值不碰天数/分支/结局', redlineFields() === baseline)
E.setCreditTab('skill')
ok('技能 tab 分收入/效率两组', vm.credit.tab === 'skill' && vm.credit.incomeSkills.length === 5
   && vm.credit.timeSkills.length === 2)
E.setCreditTab('item')
ok('道具 tab 含 AP 补给与虚拟道具', vm.credit.tab === 'item' && vm.credit.items.length === 4
   && vm.credit.apRow.btnText === '10 分')

console.log('\n=== B 兑换（技能 / 等级锁 / 道具 / AP 日闸） ===')
E.doRedeem('skill-wage1')
ok('购买表格熟练扣 60 分并持有', E.getState().credit === 705 && E.getState().skills.includes('skill-wage1'))
ok('工资加成生效', C.effBonus(E.getState()).wage === 0.08)
E.doRedeem('skill-hustle')
ok('Lv20 技能不可越级购买', !E.getState().skills.includes('skill-hustle') && E.getState().credit === 705)
E.doRedeem('item-cat')
ok('道具写入 sceneFlags', E.getState().sceneFlags.includes('deco-cat') && E.getState().credit === 675)
E.doRedeem('ap2')
ok('满 AP 时 AP 补给被拒', E.getState().credit === 675 && E.getState().ap === s0.ap)
// 先花 1 AP 制造空间（side-ppt 需 Lv8，仅测试内存态提级）
const sb = E.getState()
sb.level = 8
sb.sideOrdersToday = 0
E.doAction('home', 'bedroom', 'desk', 'side-ppt')
E.dismissResult()
ok('行动消耗 1 AP', E.getState().ap === s0.ap - 1)
E.doRedeem('ap2')
ok('AP 补给 +2（封顶 AP_MAX）并扣 10 分',
   E.getState().ap === Math.min(C.AP_MAX, s0.ap - 1 + C.AP_PER_BUY) && E.getState().credit === 665)
ok('AP 补给记今日 1 次', C.dailyOf(E.getState()).apBought === 1 && vm.credit.apRow.disabled)
ok('兑换不碰天数/分支/结局', redlineFields() === baseline)
E.closePanels()

console.log('\n=== C 活动中心 2 tab 与可执行性 ===')
E.togglePanel('activity', true)
ok('活动中心默认「可做」tab', vm.panels.activity && vm.activity.tab === 'acts')
const all = C.collectActivities(E.getState())
ok('可做目录覆盖 86 条', all.length === 86, String(all.length))
ok('当前地点可做与判据一致',
   vm.activity.hereCards.length === all.filter(a => a.state === 'here').length)
ok('C3 排序：0AP 风味行动在前',
   vm.activity.hereCards.every((a, i, arr) => i === 0
     || (arr[i - 1].apText === '免费' ? 0 : Number(arr[i - 1].apText.replace('AP ', '')))
       <= (a.apText === '免费' ? 0 : Number(a.apText.replace('AP ', '')))))
ok('异地可做按地点分组', vm.activity.elsewhereGroups.length > 0
   && vm.activity.elsewhereGroups.every(g => g.rows.length === g.count))
ok('锁定折叠默认收起', !vm.activity.showLocked && vm.activity.lockedCount > 0)
E.toggleLocked()
ok('展开锁定区只读展示 reason', vm.activity.showLocked
   && vm.activity.lockedRows.every(r => typeof r.reasonText === 'string'))
E.toggleLocked()

// 异地「前往」与 H5 活动中心同口径：显式 navigate，不经展示视角
const goRow = vm.activity.elsewhereGroups.flatMap(g => g.rows).find(r => !r.isRoad && r.placeId !== 'home')
ok('找到异地可执行项', !!goRow, goRow && goRow.placeId)
const beforeGo = { day: E.getState().day, clock: E.getState().clock, ap: E.getState().ap, place: E.getState().place }
E.navigate(goRow.placeId, goRow.interiorId)
E.closePanels()
ok('前往后地点切换、面板关闭', E.getState().place === goRow.placeId && !vm.panels.activity)
// 2026-12-27 自由前往：任意地点直接走，按步行距离推进时钟、不扣 AP、不跨天
const expectGoClock = Math.min(1439, beforeGo.clock + C.placeTravelMin(beforeGo.place, goRow.placeId))
ok('前往按步行距离推进时钟、不扣 AP',
   E.getState().clock === expectGoClock && E.getState().ap === beforeGo.ap && E.getState().day === beforeGo.day,
   `clock ${beforeGo.clock}→${E.getState().clock}（期望 ${expectGoClock}） AP ${beforeGo.ap}→${E.getState().ap}`)

console.log('\n=== D 周目标 tab 与领取日闸 ===')
E.togglePanel('activity', true)
E.setActivityTab('weekly')
ok('周目标 tab 渲染 3 目标卡', vm.activity.tab === 'weekly' && vm.activity.weekly.goals.length === 3)
ok('周目标文案与 H5 同口径', vm.activity.weekly.note.includes('只给积分')
   && vm.activity.weekly.note.includes('每日最多领 5 分'))
// 构造本周 3 目标全部达标
const ws = E.getState()
E.getState().weeklyGoals = {
  week: C.weekOf(ws.day),
  progress: { 'w0-side': 2, 'w0-report': 1, 'w0-park': 1 },
  claimed: [], creditDay: 0, creditToday: 0,
}
E.setActivityTab('weekly')
ok('达标目标显示「领取」', vm.activity.weekly.goals.every(g => g.ready && g.claimText === '领取'))
const beforeClaim = E.getState().credit
E.claimWeeklyGoal('w0-side')
ok('领取周目标 +2 分', E.getState().credit === beforeClaim + 2)
E.claimWeeklyGoal('w0-report')
ok('再领 +1 分', E.getState().credit === beforeClaim + 3)
E.claimWeeklyGoal('w0-park')
ok('再领 +2 分，当日累计 5 分封顶', E.getState().credit === beforeClaim + 5)
E.claimWeeklyGoal('w0-side')
ok('重复领取被拒', E.getState().credit === beforeClaim + 5)
ok('领取周目标不碰天数/分支/结局', redlineFields() === baseline)

console.log('\n=== E 阻塞态禁开与 A3 旁白透传 ===')
E.closePanels()
E.getState().lastSettlement = { day: E.getState().day, net: 0, lines: [] }
E.togglePanel('activity', true)
// 结算弹窗优先于 toast（与 H5 modal 优先级一致），此处只需确认面板未叠加打开
ok('结算阻塞态禁开活动中心', !vm.panels.activity && vm.modal && vm.modal.kind === 'settlement')
E.getState().lastSettlement = null
E.dismissResult()

const rand = Math.random
Math.random = () => 0   // 固定成功，命中 A3 ok 里程碑
try {
  const st = E.getState()
  st.meta.actRuns = { ...(st.meta.actRuns || {}), 'side-ppt': 6 }
  st.level = 8
  st.sideOrdersToday = 0
  st.ap = 2
  st.slot = 0
  st.clock = C.SLOT_START_MIN[0]
  st.place = 'home'
  st.interior = 'bedroom'
  E.doAction('home', 'bedroom', 'desk', 'side-ppt')
} finally {
  Math.random = rand
}
ok('第 7 次 side-ppt 命中「第七版」旁白并透传到 toast',
   !!vm.toast && vm.toast.note.includes('第七版'), vm.toast && vm.toast.note)
ok('A3 旁白不碰天数/分支/结局', redlineFields() === baseline)

console.log('\n=== F 行动卡效果预览 / 时间策略（对齐 H5 ActionCard） ===')
{
  const st = E.getState()
  st.place = 'home'; st.interior = 'bedroom'; st.clock = C.WORK_START_MIN - 5
  st.checkedInToday = false; st.company = 'liangkuo'
  E.closePanels()
  E.togglePanel('activity', true)
  const listActs = () => vm.place.interiors.flatMap(it => it.spots.flatMap(sp => sp.actions))
  const here = vm.activity.hereCards
  const walk = here.find(a => a.id === 'walk-to-station')
  const look = here.find(a => a.id === 'window-look')
  ok('活动中心卡距离交通「步行 720 m」', !!walk && walk.distText === '步行 720 m', walk && walk.distText)
  ok('活动中心卡效果预览「意义感+1」', !!look && look.effText === '意义感+1', look && look.effText)
  ok('活动中心卡完成时刻与上班预警', !!look && / · 完成 \d\d:\d\d$/.test(look.finishText)
     && look.warnText.includes('做完就过 9:00 上班点了'), look && look.finishText + look.warnText)
  ok('主清单与活动中心同行动字段一致', here.every(a => {
    const b = listActs().find(x => x.id === a.id)
    return b && b.finishText === a.finishText && b.effText === a.effText
      && b.warnText === a.warnText && b.distText === a.distText && b.moneyText === a.moneyText
  }))
  const sleep = listActs().find(a => a.isSleep)
  ok('睡觉行动不显示完成时刻与上班预警', !!sleep && sleep.finishText === '' && sleep.warnText === '',
     sleep && sleep.finishText + sleep.warnText)
  E.closePanels()
  E.navigate('home', 'kitchen')
  const noodle = listActs().find(a => a.id === 'cook-noodle')
  ok('即时花费预览 −¥8', !!noodle && noodle.moneyText === '−¥8', noodle && noodle.moneyText)
  ok('成功效果预览「解决今日吃饭」', !!noodle && noodle.effText.includes('解决今日吃饭'), noodle && noodle.effText)
  ok('完成时刻预览 HH:MM', !!noodle && / · 完成 \d\d:\d\d$/.test(noodle.finishText), noodle && noodle.finishText)
  ok('跨 9:00 上班点触发预警', !!noodle && noodle.warnText.includes('做完就过 9:00 上班点了'), noodle && noodle.warnText)
  ok('效果预览为纯展示，不碰天数/分支/结局', redlineFields() === baseline)
}

console.log('\n=== G P0 UI 收尾：遮罩关闭 / 重开 tab / 两列充值档 ===')
{
  const fs = require('node:fs')
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/game/game.wxml'), 'utf8')
  const wxss = fs.readFileSync(path.join(ROOT, 'pages/game/game.wxss'), 'utf8')
  const layers = [...wxml.matchAll(/<view class="overlay"[^>]*>/g)].map(m => m[0])
  ok('4 层遮罩中仅积分/活动两层绑定点遮罩关闭', layers.length === 4
    && layers.filter(t => t.includes('bindtap="onClosePanels"')).length === 2, `${layers.length} 层`)
  ok('积分/活动弹层 catchtap 阻止内部点击冒泡', (wxml.match(/catchtap="onMaskStop"/g) || []).length >= 2)
  ok('充值档两列容器与 flex-wrap 排布（WXSS 无 grid）', wxml.includes('class="tier-grid"')
    && /\.tier-grid\s*\{[^}]*flex-wrap:\s*wrap/.test(wxss)
    && /\.tier-row\s*\{[^}]*width:\s*calc\(50%/.test(wxss))

  E.dismissResult()
  E.closePanels()
  E.togglePanel('credit', true)
  E.setCreditTab('skill')
  E.closePanels()
  E.togglePanel('credit', true)
  ok('积分面板重开保留上次「技能」tab', vm.panels.credit && vm.credit.tab === 'skill')
  E.closePanels()
  ok('关面板为纯展示，不碰天数/分支/结局', redlineFields() === baseline)

  E.togglePanel('activity', true)
  E.setActivityTab('weekly')
  E.closePanels()
  E.togglePanel('activity', true)
  ok('活动面板重开重置「可做」tab', vm.panels.activity && vm.activity.tab === 'acts')
  E.closePanels()
}

console.log(`\n[verify-p0-ui] ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
