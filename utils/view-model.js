/**
 * view-model.js —— 把 GameState + UI 状态派生为 WXML 可直接渲染的扁平 data。
 *
 * 为什么需要它：WXML 表达式不支持函数调用、可选链、箭头函数、复杂对象字面量。
 * 所有展示字段（时段名、金额格式化、可用性与锁定原因、弹窗选项、链演出步骤）
 * 必须在 JS 里算好，页面只做 {{绑定}} 与 wx:for。
 *
 * 本文件是纯函数：输入 { state, screen, draft, log, lastResult, core }，输出一个 data 对象。
 * 不含任何玩法规则判断——可用性一律调 core.actionAvailability（与 H5 同一判据）。
 */

const yuan = n => '¥' + Math.round(n).toLocaleString('en-US')
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + yuan(Math.abs(n))
const ATTR_ORDER = ['STA', 'RES', 'SOC', 'SKL', 'WIL']

/** 结局文案（与 H5 parts.tsx 的 ENDING_SPEC 对齐，收口语不编造） */
const ENDINGS = {
  rise:     { title: '升上去了',   sub: '你留在了这座城市，而且不再数着钱过日子。', tone: 'warm' },
  escape:   { title: '离开了',     sub: '攒够了钱，你买了一张离开的车票。',           tone: 'cold' },
  stay:     { title: '留下来',     sub: '没走，也没认输。日子是自己的了。',           tone: 'warm' },
  stayput:  { title: '原地',       sub: '不选，就是它。回龙观的灯还亮着。',           tone: 'plain' },
  burnout:  { title: '身体先按了暂停', sub: '第 240 天之前，你先撑不住了。',          tone: 'dark' },
}

/** 把一个行动派生成卡片数据（含可用性与锁定原因） */
function actCard(core, s, act, place, interior) {
  const av = core.actionAvailability(s, act, place, interior)
  return {
    id: act.id,
    name: act.name,
    desc: act.desc || '',
    ap: act.ap,
    apText: act.ap > 0 ? `AP ${act.ap}` : '免费',
    durText: core.durLabel(act),
    ok: av.ok,
    reason: av.reason || '',
    isChain: act.kind === 'chain',
    isNarrative: !!act.narrativeId,
    isSleep: act.kind === 'sleep',
    // 掷骰成功率（有判定才显示）
    rateText: (() => {
      const r = core.actionRate(s, act)
      return r === null || r === undefined ? '' : `${Math.round(r * 100)}%`
    })(),
  }
}

/** 事件 / 叙事 / 节拍弹窗统一成 modal 结构 */
function buildModal(core, s) {
  if (!s) return null
  // 结算弹窗优先（对齐 H5：结算关闭后才出现 EventModal）
  if (s.lastSettlement) {
    const st = s.lastSettlement
    return {
      kind: 'settlement',
      title: `第 ${st.day} 天 · 收工`,
      rows: [
        // 工资 0 必须解释清楚，否则玩家到结算才发现「今天白干」
        { label: st.wage === 0 ? '工资（今天没去上班）' : '工资', value: signed(st.wage) },
        { label: '副业', value: signed(st.side) },
        { label: '房租', value: signed(-st.rent) },
        { label: '交通', value: signed(-st.metro) },
        { label: '吃饭', value: signed(-st.food) },
        { label: '杂项', value: signed(-st.misc) },
      ],
      netText: signed(st.net),
      netTone: st.net >= 0 ? 'up' : 'down',
      lines: (st.lines || []).map((t, i) => ({ k: i, text: t })),
      okText: '开始新的一天',
    }
  }
  if (s.pendingEvent) {
    const ev = core.eventById(s.pendingEvent)
    if (ev) return {
      kind: 'event', title: ev.title, body: ev.body,
      choices: ev.choices.map((c, i) => ({ idx: i, label: c.label })),
    }
  }
  if (s.pendingNarrative) {
    const n = core.narrativeById(s.pendingNarrative)
    if (n) return {
      kind: 'narrative', title: n.title, body: n.body,
      choices: n.choices.map((c, i) => ({ idx: i, label: c.label })),
    }
  }
  return null
}

/** 链演出（对齐 H5 ChainPlayer 的逐步推进） */
function buildChain(core, s) {
  if (!s || !s.chainState) return null
  const cs = s.chainState
  const chain = core.findChain(cs.chainId)
  if (!chain) return null
  const step = chain.steps[cs.step]
  if (!step) return { kind: 'chain', name: chain.name, text: '', options: [], beat: false, done: true }
  const text = typeof step.text === 'function' ? step.text(s) : step.text
  if (step.mode === 'beat') return { kind: 'chain', name: chain.name, text, options: [], beat: true, done: false }
  const opts = core.chainOptions(chain, cs.step, cs.flags || {})
  return {
    kind: 'chain', name: chain.name, text, beat: false, done: false,
    options: opts.map((o, i) => ({ idx: i, label: o.label })),
  }
}

/** 室内情节节拍：当前房间（place + interior）可见的内联卡。
 *  直接用 core.storyBeatView(s)——它已派生 stage 且不含函数/effect，是给展示层的只读视图。
 *  必须双参数过滤：home 有 4 个房间，只按 place 过滤会把别的房间的节拍串过来（H5 day-map 的 beatsHere(place,fid) 同口径）。 */
function buildBeats(core, s, place, interior) {
  if (!s || !place || !interior) return []
  const view = core.storyBeatView(s) || []
  return view
    .filter(b => b.place === place.id && b.interior === interior.id
      && (b.stage === 'active' || b.stage === 'available'))
    .map(b => ({
      id: b.id, title: b.title, body: b.body, line: b.line || '',
      stage: b.stage,
      choices: b.stage === 'active'
        ? (b.choices || []).map((c, i) => ({ idx: i, label: c.label }))
        : [],
      laterHint: b.stage === 'available' ? '今晚再来' : '',
    }))
}

module.exports = function buildVM(ctx) {
  const { state: s, screen, draft, log, lastResult, core } = ctx
  const vm = {
    screen,
    hasSave: !!s,
    // 「有档」≠「能继续」：结局已定的档再点继续会绕一圈
    canContinue: !!(s && !s.ending),
    // 全局主题（HUD 深浅由时段决定，纯展示）
    theme: s ? (s.slot >= 5 ? 'night' : s.slot >= 4 ? 'dusk' : 'day') : 'day',
  }

  // ── 创建流 ──
  if (screen === 'create' && draft) {
    vm.draft = {
      name: draft.name,
      gender: draft.gender,
      genderM: draft.gender === 'M',
      rerolls: draft.rerolls,
      rolled: draft.rolled,
      canRoll: !draft.rolled || draft.rerolls > 0,
      origin: draft.origin ? {
        province: draft.origin.province, city: draft.origin.city,
        distKm: draft.origin.distKm, rarity: draft.origin.rarity,
        trait: draft.origin.trait, traitDesc: draft.origin.traitDesc,
        keepsake: draft.origin.keepsake, opening: draft.origin.opening,
        moneyText: signed(draft.origin.moneyMod),
      } : null,
      attrs: ATTR_ORDER.map(k => ({ id: k, name: core.ATTR_NAMES[k], value: draft.attrs[k] })),
      attrSum: ATTR_ORDER.reduce((n, k) => n + draft.attrs[k], 0),
      canConfirm: !!draft.origin && !!draft.name.trim(),
    }
    return vm
  }

  if (!s) return vm

  // ── 结局 ──
  if (s.ending) {
    const e = ENDINGS[s.ending] || ENDINGS.stayput
    vm.ending = {
      title: e.title, sub: e.sub, tone: e.tone,
      day: s.day,
      moneyText: yuan(s.money),
      lines: [
        `走了 ${s.day} 天`,
        `存款 ${yuan(s.money)}`,
        `心气 ${s.meaning} · 燃尽 ${s.burn}`,
      ].map((t, i) => ({ k: i, text: t })),
    }
    vm.screen = 'ending'
    return vm
  }

  // ── HUD ──
  const place = core.findPlace(s.place)
  const company = core.companyOf(s.company)
  // 出勤状态：完全没有反馈时玩家不知道要不要打卡、有没有迟到（H5 GameShell 同口径四态）
  const work = (() => {
    if (s.company === 'none') return { text: '待业 · 无需打卡', tone: 'none' }
    if (s.checkedInToday) {
      return s.lateToday
        ? { text: `迟到 ${s.lateMinutes} 分钟 · 工资 ×${core.LATE_WAGE_MULT}`, tone: 'late' }
        : { text: '✓ 准时到岗', tone: 'ok' }
    }
    if (s.clock <= core.WORK_START_MIN) {
      return { text: `上班 ${core.minToHHMM(core.WORK_START_MIN)} · 剩 ${core.WORK_START_MIN - s.clock} 分钟`, tone: 'wait' }
    }
    return { text: '已过上班点 · 未打卡', tone: 'missed' }
  })()
  vm.hud = {
    day: s.day,
    dayText: `第 ${s.day} / ${core.FINAL_DAY} 天`,
    slotName: core.SLOTS[s.slot],
    clockText: core.minToHHMM(s.clock),
    workText: work.text,
    workTone: work.tone,
    ap: s.ap, apMax: core.AP_MAX,
    apPips: Array.from({ length: core.AP_MAX }, (_, i) => ({ k: i, on: i < s.ap })),
    moneyText: yuan(s.money),
    // 存款透支在数值上允许，但必须让玩家看见（否则一路负到底毫无提示）
    debtText: s.money < 0 ? `已透支 ${yuan(-s.money)}` : '',
    level: s.level,
    expText: `${s.exp}`,
    points: s.points,
    burn: s.burn,
    burnText: s.burn >= 70 ? '快撑不住' : s.burn >= 40 ? '有点累' : '还行',
    sleepDebt: s.sleepDebt,
    meaning: s.meaning,
    companyName: company ? company.name : '待业',
    playerName: s.meta.name,
  }

  // ── 属性面板（当前值 / 上限 / 可否加点，与 H5 AllocPanel 同口径） ──
  const capOf = () => Math.min(82, core.attrCapOfLevel(s.level) + 4)
  vm.attrCap = capOf()
  vm.attrs = ATTR_ORDER.map(k => ({
    id: k, name: core.ATTR_NAMES[k], value: s.attrs[k],
    eff: Math.round(core.effAttr(s, k)),
    cap: capOf(),
    maxed: s.attrs[k] >= capOf(),
    canAdd: s.points > 0 && s.attrs[k] < capOf(),
  }))

  // ── 当前地点与内部结构 ──
  const open = core.isPlaceOpen(place, s.slot)
  const curInterior = place.interiors.find(it => it.id === s.interior) || place.interiors[0]
  const interiors = place.interiors.map(it => {
    // 只展开当前 interior，其余给入口
    const spots = (it.id === s.interior || place.interiors.length === 1) ? it.spots.map(sp => ({
      id: sp.id, name: sp.name,
      actions: sp.actions.map(a => actCard(core, s, a, place, it)),
    })) : []
    return {
      id: it.id, name: it.name, current: it.id === s.interior,
      spots, openCount: it.spots.reduce((n, sp) => n + sp.actions.filter(a => core.actionAvailability(s, a, place, it).ok).length, 0),
    }
  })
  vm.place = {
    id: place.id, name: place.name, region: place.region, desc: place.desc,
    open, hoursText: core.hoursText(place),
    interiors,
    hasScene: interiors.length > 1,
  }

  // ── 地点导航列表（对齐 H5 地图清单：标解锁/营业/当前） ──
  vm.placesText = `去别处（${core.PLACES.length} 个地点）`
  vm.hasMultiFloor = place.interiors.length > 1
  vm.places = core.PLACES.map(p => ({
    id: p.id, name: p.name, region: p.region,
    unlocked: core.placeUnlocked(p, s),
    open: core.isPlaceOpen(p, s.slot),
    current: p.id === s.place,
    hoursText: core.hoursText(p),
  }))

  // ── 街面轻行动 ──
  vm.roads = core.ROAD_ACTS.map(r => ({
    id: r.id, name: r.name, desc: r.desc,
    acts: r.acts.map(a => {
      const av = core.actionAvailability(s, a, core.findPlace(s.place))
      return { id: a.id, name: a.name, ok: av.ok, reason: av.reason || '', apText: a.ap > 0 ? `AP ${a.ap}` : '免费' }
    }),
  }))

  // ── 弹窗 / 链 / 节拍 / toast（优先级：链 > 结算 > 事件 > 叙事 > 节拍 > toast） ──
  const chain = buildChain(core, s)
  const modal = buildModal(core, s)
  vm.chain = chain
  vm.modal = chain ? null : modal
  vm.beats = chain || modal ? [] : buildBeats(core, s, place, curInterior)
  vm.toast = (!chain && !modal && lastResult) ? {
    text: lastResult.text,
    note: lastResult.note || '',
    dmText: lastResult.dm === undefined ? '' : signed(lastResult.dm),
    afterText: lastResult.after === undefined ? '' : yuan(lastResult.after),
    omText: lastResult.om ? signed(lastResult.om) : '',
  } : null

  // ── 日志 ──
  vm.log = (log || []).slice(0, 20).map((l, i) => ({
    k: i,
    dayText: `D${l.day}`,
    text: l.text,
    note: l.note || '',
    dmText: l.dm === undefined || l.dm === 0 ? '' : signed(l.dm),
    ok: l.ok !== false,
  }))

  // ── 时段推进按钮 ──
  vm.canNextSlot = s.slot < 5 && !s.chainState && !s.pendingEvent && !s.pendingNarrative && !s.lastSettlement
  return vm
}
