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

/** 结局主题色（文案与账单行由 core.buildEndingCard 提供，与 H5 同源） */
const ENDING_TONES = {
  rise: 'warm', escape: 'cold', stay: 'warm', stayput: 'plain', burnout: 'dark',
}

/** 把一个行动派生成卡片数据（含可用性与锁定原因、效果预览/时间策略）
 *  对齐 H5 parts.tsx ActionCard：完成时刻、距离交通、即时花费、成功/失败效果、上班预警。 */
function actCard(core, s, act, place, interior) {
  const av = core.actionAvailability(s, act, place, interior)
  // 时间策略信息：做完的时刻，以及「做完就赶不上 9:00 上班」的预警
  const dur = core.actionDur(act)
  const finishAt = core.minToHHMM(s.clock + dur)
  const missWork = act.kind !== 'sleep' && !s.checkedInToday && s.company !== 'none'
    && s.clock <= core.WORK_START_MIN && s.clock + dur > core.WORK_START_MIN

  const effDesc = []
  const e = act.success
  if (e) {
    // 副业单的金额由等级表决定（side_income × 权重），不显示内容层的常数
    const money = act.sideOk !== undefined ? core.sidePay(s.level, act.sideOk) : e.money
    if (money) effDesc.push(`${money > 0 ? '+' : '−'}¥${Math.abs(money)}`)
    if (e.exp) effDesc.push(`EXP+${Math.round(e.exp * core.levelScale(s.level))}`)
    if (e.burn) effDesc.push(`燃尽${e.burn > 0 ? '+' : ''}${e.burn}`)
    if (e.sleep) effDesc.push(`睡眠债${e.sleep > 0 ? '+' : ''}${e.sleep}`)
    if (e.meaning) effDesc.push('意义感+1')
    if (e.rep) effDesc.push(`口碑${e.rep > 0 ? '+' : ''}${e.rep}`)
    if (e.relWang) effDesc.push(`王姐${e.relWang > 0 ? '+' : ''}${e.relWang}`)
    if (e.cooked) effDesc.push('解决今日吃饭')
  }
  // 判定失败的金额惩罚也要露出来（与 H5 地图卡「失败 −¥4」对齐）
  const fm = act.fail && act.fail.money
  if (fm) effDesc.push(`失败${fm > 0 ? '+' : '−'}¥${Math.abs(fm)}`)

  return {
    id: act.id,
    name: act.name,
    desc: act.desc || '',
    ap: act.ap,
    apText: act.ap > 0 ? `AP ${act.ap}` : '免费',
    durText: core.durLabel(act),
    finishText: act.kind === 'sleep' ? '' : ` · 完成 ${finishAt}`,
    distText: act.distM !== undefined ? `${core.modeLabel(act.travelMode)} ${core.distLabel(act.distM)}` : '',
    moneyText: act.money !== undefined ? `${act.money > 0 ? '+' : '−'}¥${Math.abs(act.money)}` : '',
    effText: effDesc.join(' · '),
    warnText: missWork ? '⚠ 做完就过 9:00 上班点了' : '',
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

/** 积分面板三栏视图（对齐 H5 CreditPanel v2.1：充值 / 技能 / 道具） */
function buildCreditView(core, s, tab) {
  const credit = s.credit ?? 0
  const skills = s.skills ?? []
  const flags = s.sceneFlags ?? []
  const ledger = s.creditLedger ?? []
  const bonusPaid = s.skillBonusPaid ?? 0
  const daily = core.dailyOf(s)
  const { wage, side } = core.effBonus(s)
  const durMult = core.effDurMult(s)
  const skillRow = sk => {
    const owned = skills.includes(sk.id)
    const locked = !!sk.minLv && s.level < sk.minLv
    return {
      id: sk.id, name: sk.name, desc: sk.desc,
      disabled: owned || locked || credit < sk.price,
      btnText: owned ? '已学' : locked ? `Lv.${sk.minLv}` : `${sk.price} 分`,
    }
  }
  const incomeSkills = Object.values(core.SKILLS).filter(x => x.group === 'income').map(skillRow)
  const timeSkills = Object.values(core.SKILLS).filter(x => x.group === 'time').map(skillRow)
  return {
    tab,
    creditText: credit.toLocaleString('en-US'),
    rechargeNote: '模拟充值 · 正式版由支付服务端发货。当前纯本地发分，改存档即可刷分，请勿当作安全能力。',
    tiers: core.RECHARGE_TIERS.map(t => ({
      id: t.id, rmbText: `¥${t.rmb}`, labelText: `${t.label}档`,
      creditText: (t.credit + t.bonus).toLocaleString('en-US'),
      bonusText: t.bonus ? `（含赠 ${t.bonus}）` : '',
    })),
    ledgerEmpty: ledger.length === 0,
    ledger: [...ledger].reverse().slice(0, 5).map((r, i) => ({
      k: i, timeText: new Date(r.ts).toLocaleString('zh-CN'), amountText: `+${r.amount}`,
    })),
    bonusPaidText: bonusPaid.toLocaleString('en-US'),
    bonusCapText: core.SKILL_BONUS_CAP.toLocaleString('en-US'),
    bonusBarWidth: Math.min(100, bonusPaid / core.SKILL_BONUS_CAP * 100) + '%',
    wagePct: Math.round(wage * 100),
    sidePct: Math.round(side * 100),
    rateCapPct: Math.round(core.RATE_CAP * 100),
    durMultText: String(durMult),
    incomeSkills, timeSkills,
    apRow: {
      boughtText: `今日 ${daily.apBought}/${core.AP_BUY_DAILY} 次（当前 ${s.ap}/8）`,
      disabled: s.ap >= 8 || daily.apBought >= core.AP_BUY_DAILY || credit < 10,
      btnText: '10 分',
    },
    items: Object.values(core.ITEMS).map(it => ({
      id: it.id, name: it.name, desc: it.desc,
      disabled: flags.includes(it.flag) || credit < it.price,
      btnText: flags.includes(it.flag) ? '已拥有' : `${it.price} 分`,
    })),
    redline: '积分不能跳天数、买分支、买结局。240 天一天不少，第 210 天分歧与事件照常发生。',
  }
}

/** 活动中心 2 tab 视图（对齐 H5 ActivityPanel 收窄版：可做 / 周目标） */
function buildActivityView(core, s, tab, showLocked) {
  const acts = core.collectActivities(s)
  const here = acts.filter(a => a.state === 'here')
  const elsewhere = acts.filter(a => a.state === 'ok')
  const locked = acts.filter(a => a.state === 'blocked' || a.state === 'done')
  const busy = core.activityBusyLabel(s) || ''
  const place = core.findPlace(s.place)

  // 当前地点：复用与清单同一套 actCard 派生，保持 C3 顺序
  const hereCards = here.map(a => {
    const p = core.findPlace(a.placeId)
    const it = p.interiors.find(i => i.id === a.interiorId)
    return {
      ...actCard(core, s, a.action, p, it),
      k: a.key, placeId: a.placeId, interiorId: a.interiorId || '', spotId: a.spotId || '', act: a.id,
    }
  })

  // 异地可做按地点分组，组内保持 C3（0 AP 优先）顺序
  const groups = new Map()
  for (const a of elsewhere) {
    if (!groups.has(a.placeName)) groups.set(a.placeName, [])
    groups.get(a.placeName).push({
      k: a.key, name: a.name,
      metaText: `${a.ap === 0 ? '不花 AP' : `AP ${a.ap}`} · ${a.dur} 分 · ${a.desc}`,
      isRoad: a.isRoad, placeId: a.placeId, interiorId: a.interiorId || '',
    })
  }
  const elsewhereGroups = [...groups.entries()].map(([placeName, rows]) => ({
    k: placeName, placeName, count: rows.length, rows,
  }))

  // 周目标（对齐 H5 WeeklyGoalsView）
  const week = core.weekOf(s.day)
  const goals = core.goalsOfWeek(s.day)
  const w = core.normalizeWeekly(s)
  const todayEarned = w.creditDay === s.day ? w.creditToday : 0
  const dayIntoWeek = (s.day - 1) % 7 + 1
  const doneCount = goals.filter(g => core.goalClaimed(s, g)).length
  const weeklyGoals = goals.map(g => {
    const cur = core.goalProgress(s, g)
    const claimed = core.goalClaimed(s, g)
    const ready = cur >= g.need && !claimed
    const capped = core.WEEKLY_REWARD_CREDIT && todayEarned + g.reward > core.WEEKLY_CREDIT_DAILY_CAP
    return {
      id: g.id, label: g.label,
      progText: `${Math.min(cur, g.need)}/${g.need}`,
      barWidth: Math.min(100, cur / g.need * 100) + '%',
      claimed, ready, capped,
      rewardText: core.WEEKLY_REWARD_CREDIT ? `积分 +${g.reward}${capped ? ' · 今日已封顶' : ''}` : '成就达成',
      claimText: ready && !capped ? '领取' : ready && capped ? '明日再来' : '',
    }
  })

  return {
    tab,
    // T3：活动中心顶部「有话要说」直达入口（判据与 dialogueStart 同源）
    dialogues: core.dialogueEntries(s).filter(e => e.unlocked).map(e => ({
      id: e.id, title: e.title, nodeCount: e.nodeCount,
    })),
    hereCount: here.length,
    elsewhereCount: elsewhere.length,
    lockedCount: locked.length,
    showLocked,
    busy,
    hereName: place.name,
    hereCards,
    elsewhereGroups,
    lockedRows: locked.map(a => ({
      k: a.key, name: a.name,
      metaText: `${a.placeName} · ${a.ap === 0 ? '不花 AP' : `AP ${a.ap}`}`,
      reasonText: (a.state === 'done' ? '已完成 · ' : '🔒 ') + (a.reason || ''),
    })),
    weekly: {
      title: `周目标 · 第 ${week + 1} 周（本周第 ${dayIntoWeek} 天）`,
      note: `每周 3 个轻量目标，让重复有点节奏。完成只给积分，不给现金、不回 AP、也不能跳过游玩——积分用途还是在「积分」面板里。${core.WEEKLY_REWARD_CREDIT
        ? `每日最多领 ${core.WEEKLY_CREDIT_DAILY_CAP} 分（今日已领 ${todayEarned}）。`
        : '当前为成就模式，不发放积分。'}`,
      doneText: `本周已完成 ${doneCount}/${goals.length}`,
      footNote: '目标每周轮换，共 4 组、28 天一轮回。跨周进度自动清零。',
      goals: weeklyGoals,
    },
  }
}

/** T3 对话树与手动打断卡 VM（与 H5 DialogueModal / ManualInterrupt 同口径） */
const DIALOGUE_KEY_LABEL = {
  exp: '经验', money: '存款', burn: '燃尽', sleep: '睡眠债', meaning: '意义感',
  rep: '口碑', relWang: '王姐关系', relChen: '老陈关系', relLin: '林菲关系', scene: '场景',
}
function setText(core, set) {
  if (!set) return ''
  return core.DIALOGUE_SET_KEYS
    .filter(k => set[k] !== undefined && set[k] !== 0)
    .map(k => {
      if (k === 'scene') return `场景 · ${set[k]}`
      const n = Number(set[k])
      return `${DIALOGUE_KEY_LABEL[k]} ${n > 0 ? '+' : ''}${n}`
    })
    .join(' · ')
}
function buildDialogueVM(core, d) {
  if (!d || !d.view) return null
  const tree = core.dialogueById(d.treeId)
  if (!tree) return null
  const v = d.view
  return {
    treeId: tree.id,
    title: tree.title,
    nodeId: v.nodeId,
    speaker: core.speakerName(v.speaker),
    text: v.text,
    trailText: `第 ${v.trail.length} 段 · ${v.trail.join(' → ')}`,
    choices: v.choices.map((c, idx) => ({
      idx, text: c.text, effText: setText(core, c.set),
    })),
    hiddenCount: v.allChoices - v.choices.length,
    done: !!v.done,
    settled: !!d.settled,
    effectText: setText(core, v.effects) || '（无数值变化）',
    hint: v.done
      ? (d.settled ? '效果已结算，场景会记住。' : '效果未结算。')
      : '对话树 JSON 驱动 · 分支效果在收起时一次性结算',
    source: tree.source || '',
  }
}
function buildManualVM(card) {
  return card ? {
    id: card.id, title: card.title, nodeCount: card.nodeCount || 0,
  } : null
}

module.exports = function buildVM(ctx) {
  const { state: s, screen, draft, log, lastResult, core,
          panels, creditTab, activityTab, showLocked, dialogue, manualInterrupt } = ctx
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
      startCards: core.START_CARDS.map(c => ({
        id: c.id, title: c.title, tag: c.tag, desc: c.desc, early: c.early,
        on: draft.startCard === c.id,
      })),
      canConfirm: !!draft.origin && !!draft.startCard && !!draft.name.trim(),
    }
    return vm
  }

  if (!s) return vm

  // ── 结局（T2：账单卡只读 core.buildEndingCard，与 H5 同源，不推算旧档流水） ──
  if (s.ending) {
    const card = core.buildEndingCard(s)
    vm.ending = {
      kicker: `第 ${card.day} 天 · 收束`,
      title: card.title,
      body: card.body,
      tone: ENDING_TONES[card.ending] || 'plain',
      hasStats: card.hasStats,
      legacy: card.legacy,
      shareText: core.endingCardText(card),
      lines: card.lines.map((t, i) => ({ k: i, text: t })),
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
    credit: s.credit ?? 0,
    creditText: (s.credit ?? 0).toLocaleString('en-US'),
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
  vm.places = core.PLACES.map(p => {
    const min = p.id === s.place ? 0 : core.placeTravelMin(s.place, p.id)
    return {
      id: p.id, name: p.name, region: p.region,
      unlocked: core.placeUnlocked(p, s),
      open: core.isPlaceOpen(p, s.slot),
      current: p.id === s.place,
      hoursText: core.hoursText(p),
      // 自由前往：任意地点直接走，按步行距离花时间（0 分钟 = 当前地点）
      travelText: min > 0 ? `步行 ${min} 分` : '',
    }
  })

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

  // ── 积分 / 活动中心面板（链演出或阻塞弹窗时强制隐藏，避免遮罩叠加） ──
  const blocked = !!(chain || modal)
  const p = panels || { credit: false, activity: false }
  vm.panels = { credit: !blocked && !!p.credit, activity: !blocked && !!p.activity }
  vm.credit = vm.panels.credit ? buildCreditView(core, s, creditTab || 'recharge') : null
  vm.activity = vm.panels.activity
    ? buildActivityView(core, s, activityTab || 'acts', !!showLocked) : null
  // T3：对话树弹窗与手动路径打断卡（不受 blocked 影响，层级最高）
  vm.dialogue = buildDialogueVM(core, dialogue)
  vm.manualInterrupt = buildManualVM(manualInterrupt)
  return vm
}
