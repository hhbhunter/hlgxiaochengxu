/**
 * verify-t2.mjs —— 起手卡 + 结局账单卡（T2）小程序端端到端断言。
 *
 * 与 H5 scripts/core-t2-sim.mjs / verify-t2.mjs 同口径：
 *   - 起手卡三选一、未选禁提交、只改初始现金/属性/燃尽/意义感，不覆盖 originId；
 *   - commit() 统一 withRunStats：日结拆毛收支、其余差额按正负入账、老档标 legacy；
 *   - 结局账单卡只读 buildEndingCard，5 结局文案与 H5 同源，旧档「无流水」不推算；
 *   - 建号页 onStartCard / 结局页 onShareCopy 事件转发与复制文案。
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const mem = new Map()
let clipboard = ''
global.wx = {
  setStorageSync: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  getStorageSync: k => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : ''),
  removeStorageSync: k => mem.delete(k),
  setClipboardData: o => { clipboard = o.data },
}
const E = require(path.join(ROOT, 'utils/game-engine.js'))
const C = require(path.join(ROOT, 'core/game-core.js'))
const R = require(path.join(ROOT, 'utils/run-stats.js'))

let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error('  ✗', n, x) } }
let vm = null
E.subscribe(v => { vm = v })
const inject = s => { mem.set('hlg_main', JSON.parse(JSON.stringify(s))); E.init() }
const loadPage = p => {
  let def = null
  global.Page = d => { def = d }
  require(path.join(ROOT, p))
  global.Page = null
  return def
}
const createPage = loadPage('pages/create/create.js')
const endingPage = loadPage('pages/ending/ending.js')

console.log('\n=== A 建号页起手卡三选一与禁提交 ===')
E.init()
E.startCreate()
ok('建号草稿含 3 张起手卡、未选不可提交',
  vm.draft.startCards.length === 3 && vm.draft.canConfirm === false
  && vm.draft.startCards.every(c => c.id && c.title && c.tag && c.desc && c.early && c.on === false))
E.rollOrigin()
ok('抽完出身仍未选起手卡，不可提交', vm.draft.canConfirm === false)
E.confirmCreate()
ok('未选起手卡时 confirmCreate 不生效', E.getState() === null && vm.screen === 'create')
createPage.onStartCard({ currentTarget: { dataset: { id: 'study' } } })
ok('建号页 onStartCard 转发选中态', vm.draft.startCards.find(c => c.id === 'study').on === true
  && vm.draft.canConfirm === true)
E.setStartCard('not-exist')
ok('非法卡 id 被忽略', vm.draft.startCards.find(c => c.id === 'study').on === true)

console.log('\n=== B 起手卡初始效果与落盘 ===')
const base = C.newGame('测试', 'M', 'chengdu', { STA: 10, RES: 10, SOC: 10, SKL: 10, WIL: 10 },
                       { money: 0, attrs: {} })
const sStudy = C.applyStartCard(base, 'study')
const sLocal = C.applyStartCard(base, 'local')
const sGap = C.applyStartCard(base, 'gap')
ok('study：SKL +2、现金 −¥500', sStudy.attrs.SKL === 12 && sStudy.money === base.money - 500
  && sStudy.meta.startCard === 'study')
ok('local：现金 +¥1000、意义感 −5', sLocal.money === base.money + 1000
  && sLocal.meaning === -5 && sLocal.meta.startCard === 'local')
ok('gap：现金 +¥2000、燃尽 +10', sGap.money === base.money + 2000
  && sGap.burn === 10 && sGap.meta.startCard === 'gap')
ok('起手卡不覆盖 originId / AP / 结局门槛',
  sStudy.meta.originId === base.meta.originId && sStudy.ap === base.ap
  && C.ESCAPE_MONEY === 120000 && C.RISE_MONEY === 240000)
E.setStartCard('gap')
E.confirmCreate()
const s0 = E.getState()
ok('建号落盘：gap 初始值 + runStats 初值 + originId 保留',
  s0.meta.startCard === 'gap' && !!s0.meta.originId && s0.burn === 10
  && s0.runStats.maxBurn === 10 && s0.runStats.actions === 0
  && mem.get('hlg_main').meta.startCard === 'gap')
const act = C.collectActivities(s0).find(a => !a.isRoad && a.state === 'here')
E.doAction(act.placeId, act.interiorId, act.spotId, act.action.id)
ok('执行行动后 commit 统一记账：actions +1', E.getState().runStats.actions === 1)

console.log('\n=== C 整局流水（commit 口径） ===')
const d0 = { ...base, runStats: R.emptyRunStats(), burn: 20 }
const settlement = { day: 1, wage: 300, side: 50, rent: 120, metro: 20, food: 28, misc: 0, net: 182,
  skillBonus: 0, sleptLate: false, levelUps: 0, lines: [] }
const d1 = { ...d0, money: d0.money + 182 - 8, burn: 45, lastSettlement: settlement }
const d2 = R.withRunStats(d0, d1, { action: true })
ok('日结毛收入/毛支出与行动收支拆账准确',
  d2.runStats.income === 350 && d2.runStats.expense === 176
  && d2.runStats.maxBurn === 45 && d2.runStats.actions === 1,
  `收入 ${d2.runStats.income} / 支出 ${d2.runStats.expense}`)
ok('收支之差 = 实际余额变动', d2.runStats.income - d2.runStats.expense === d2.money - d0.money)
ok('记账不改玩法字段', d2.money === d1.money && d2.burn === d1.burn && d2.ap === d1.ap)
const legacy = R.withRunStats({ ...base, runStats: undefined }, { ...base, money: base.money - 100 })
ok('老档升级标 legacy=true，不回填历史', legacy.runStats.legacy === true
  && legacy.runStats.expense === 100 && legacy.runStats.income === 0)

console.log('\n=== D 结局账单卡（只读 / 同源 / 旧档无流水） ===')
const finalBase = { ...sLocal, ending: 'escape', day: 240, slot: 5, clock: 1439, money: 125000, crossroad: 'wang',
  relWang: 71, relChen: 23, relLin: 48, meaning: 12, rep: 30,
  runStats: { income: 180000, expense: 56200, maxBurn: 74, actions: 612 } }
const snap = JSON.stringify(finalBase)
const card = C.buildEndingCard(finalBase)
ok('5 种结局标题与正文同源（无未命名）',
  Object.keys(C.ENDING_TEXTS).length === 5
  && Object.keys(C.ENDING_TEXTS).every(k => C.buildEndingCard({ ...finalBase, ending: k }).title === C.ENDING_TEXTS[k].title))
ok('账单输出收入/支出/净结余/最高燃尽/关系终值/结局',
  card.ending === 'escape' && card.income === 180000 && card.expense === 56200
  && card.net === 123800 && card.maxBurn === 74 && card.actions === 612
  && card.lines.some(l => l.includes('最高燃尽 74/100')) && card.lines.some(l => l.includes('王姐 71')))
ok('起手卡与出身一并展示', card.originLabel.includes('成都') && card.originLabel.includes('北京土著'))
ok('复制文案含账单与结局正文', C.endingCardText(card).includes('累计收入')
  && C.endingCardText(card).includes('回龙观东站'))
ok('纯函数只读：buildEndingCard 不改 GameState', JSON.stringify(finalBase) === snap)
const oldCard = C.buildEndingCard({ ...finalBase, runStats: undefined })
ok('旧档缺流水：hasStats=false、数值为 null、不推算',
  oldCard.hasStats === false && oldCard.income === null && oldCard.expense === null
  && oldCard.maxBurn === null && oldCard.lines.some(l => l.includes('无流水')))
inject(finalBase)
ok('结局 VM 与 buildEndingCard 同源（含账单行与复制文案）',
  vm.screen === 'ending' && vm.ending.title === card.title && vm.ending.body === card.body
  && vm.ending.hasStats === true && vm.ending.legacy === false
  && vm.ending.lines.length === card.lines.length && vm.ending.shareText === C.endingCardText(card))
endingPage.onShareCopy.call({ data: { ending: vm.ending } })
ok('结局页复制按钮写入剪贴板', clipboard === vm.ending.shareText)
inject({ ...finalBase, runStats: undefined })
ok('旧档结局 VM 显示无流水且无 NaN',
  vm.ending.hasStats === false && vm.ending.lines.some(l => l.text.includes('无流水'))
  && !vm.ending.shareText.includes('NaN'))

console.log(`\n[verify-t2] ${pass} passed, ${fail} failed\n`)
process.exit(fail ? 1 : 0)
