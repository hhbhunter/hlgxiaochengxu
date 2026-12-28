/**
 * planner-view.js —— 今日排班表视图模型（T1 小程序移植，纯派生、零规则）
 *
 * 与 H5 src/planner/DayPlanner.tsx 同口径：
 *   - 投影 / 准入 / 可排池全部来自 core/game-core.js（与 H5 planCore 同源）；
 *   - 这里只把 PlanProjection / PlanPoolItem 转成 WXML 可直接渲染的扁平文本；
 *   - 排班面板关闭时不调用本模块，首屏零开销。
 */
const fmtNum = n => Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10)
const signed = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtNum(Math.abs(n))}`
const fmtMoney = n => {
  const a = Math.round(Math.abs(n) * 10) / 10
  return n === 0 ? '¥0' : `${n > 0 ? '+' : '−'}¥${fmtNum(a)}`
}

module.exports = function buildPlannerVM({ state, steps, run, fast, msg, lastPlan, core, busy, interrupt }) {
  const C = core
  const viewPlan = run ? run.plan : steps
  const viewBase = run ? run.base : state
  const proj = C.projectPlan(viewBase, viewPlan)
  const pool = C.planPool(proj, state.meta && state.meta.actRuns)
  const running = !!(run && run.status === 'running')

  const t = proj.totals
  const chips = []
  if (Math.round(t.exp) !== 0) chips.push(`EXP ${signed(Math.round(t.exp))}`)
  if (t.burn !== 0) chips.push(`燃尽 ${signed(t.burn)}`)
  if (t.sleep !== 0) chips.push(`睡眠债 ${signed(t.sleep)}`)
  if (t.meaning !== 0) chips.push(`意义感 ${signed(t.meaning)}`)
  if (t.rep !== 0) chips.push(`口碑 ${signed(t.rep)}`)
  if (t.relWang !== 0) chips.push(`王姐 ${signed(t.relWang)}`)
  if (t.relChen !== 0) chips.push(`老陈 ${signed(t.relChen)}`)
  if (t.relLin !== 0) chips.push(`林菲 ${signed(t.relLin)}`)

  const poolRows = pool.map(it => ({
    key: it.key,
    actionId: it.actionId,
    placeId: it.placeId,
    interiorId: it.interiorId,
    spotId: it.spotId,
    name: it.name,
    desc: it.desc,
    apText: it.ap === 0 ? '免费' : `AP ${it.ap}`,
    durText: `${it.dur} 分钟`,
    metaText: `${it.ap === 0 ? '免费' : `AP ${it.ap}`} · ${it.dur} 分钟`
      + (it.interiorName ? ` · ${it.interiorName}` : '')
      + (it.kind === 'travel' ? ' · 位移' : ''),
    skilled: !!it.skilled,
    avail: !!it.avail,
    reason: it.reason || '',
  }))

  const slots = C.SLOTS.map((name, si) => {
    const list = []
    for (let idx = 0; idx < proj.steps.length; idx++) {
      const st = proj.steps[idx]
      if (st.slot !== si) continue
      const isDone = !!run && idx < run.done
      const isCur = running && idx === run.done
      list.push({
        key: `${st.key}-${idx}`,
        idx,
        actionId: st.actionId,
        name: st.name,
        skilled: !!st.skilled,
        free: !!st.freeTravel,
        timeText: `${st.startLabel}→${st.finishLabel}`,
        apText: st.freeTravel ? `步行 ${st.dur} 分` : (st.ap === 0 ? '免费' : `AP ${st.ap}`),
        detailText: `${st.startLabel}→${st.finishLabel} · ${st.freeTravel ? `步行 ${st.dur} 分` : (st.ap === 0 ? '免费' : `AP ${st.ap}`)}`,
        done: isDone,
        cur: isCur,
      })
    }
    return { name, hours: C.SLOT_HOURS[si], list }
  })

  const doneMsg = run && run.status === 'done' ? `排班执行完毕，共 ${run.done} 步。` : ''
  const stopMsg = run && run.status === 'stopped' ? (run.msg || '排班中断。') : ''
  const footMsg = doneMsg || stopMsg || msg || ''

  // T3 排班打断卡：数值预警（停一下/继续撑）与对话卡（聊聊/先干活），与 H5 DayPlanner 同文案
  const interruptVM = interrupt ? {
    kind: interrupt.kind,
    id: interrupt.id,
    title: interrupt.title,
    warnKey: (interrupt.warnings || []).map(w => w.key).join('+'),
    warnings: (interrupt.warnings || []).map(w => ({ key: w.key, valueLabel: w.valueLabel, text: w.text })),
    tag: interrupt.kind === 'boundary' ? '数值预警' : '有话要说',
    body: interrupt.kind === 'boundary'
      ? '数值越界不会直接结束这一局，只改变接下来的状态与旁白。停一下记下这回事，继续撑照常往下走——排班都会接着跑。'
      : '走到时段边界，有人想跟你聊两句。聊聊会先暂停排班，走完对话再接着执行；先干活不结算、保留解锁，今天不再打断。',
  } : null

  return {
    day: state.day,
    where: `现在 ${C.SLOTS[state.slot]}（${C.minToHHMM(state.clock)}） · ${C.findPlace(state.place).name}`,
    budget: {
      apLeft: proj.apLeft,
      apMax: C.AP_MAX,
      apUsed: proj.apUsed,
      apText: `AP ${proj.apLeft}/${C.AP_MAX}`,
      apUsedText: proj.apUsed > 0 ? ` · 已排 −${proj.apUsed}` : '',
      finishText: proj.finishLabel,
      moneyText: `预计 ${fmtMoney(t.money)}`,
      moneyTone: t.money > 0 ? 'pos' : t.money < 0 ? 'neg' : '',
      chips,
    },
    warnings: proj.warnings,
    busyText: busy || '',
    pool: poolRows,
    slots,
    stepCount: viewPlan.length,
    running,
    runText: running ? `执行中 ${run.done}/${run.plan.length}…` : '',
    fast,
    fastText: fast ? '已快进' : '⏩ 快进',
    footMsg,
    footTone: doneMsg ? 'ok' : stopMsg ? 'bad' : '',
    hasLast: !!(lastPlan && lastPlan.steps.length > 0),
    lastText: lastPlan && lastPlan.steps.length > 0
      ? `照常过日子 · 照搬第 ${lastPlan.day} 天（${lastPlan.steps.length} 步）` : '',
    interrupt: interruptVM,
    hasSteps: viewPlan.length > 0,
    autoText: viewPlan.length > 0 ? '重新自动排班' : '自动排班',
    autoDisabled: !!busy || !!run,
    canExec: !run && viewPlan.length > 0 && !busy,
    execText: viewPlan.length > 0 ? `执行今天（${viewPlan.length} 步）` : '执行今天',
    canClose: !running,
    isRun: !!run,
  }
}
