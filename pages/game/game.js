// 游戏主页：只做 VM 渲染与事件转发，玩法规则全部在 core（经 engine 编排）。
const E = require('../../utils/game-engine.js')

Page({
  data: {
    placesOpen: false,
    hud: null, place: null, places: [], roads: [], attrs: [], attrCap: 0,
    beats: [], modal: null, chain: null, toast: null, log: [],
    theme: 'day', canNextSlot: false, placesText: '', hasMultiFloor: false,
    panels: { credit: false, activity: false }, credit: null, activity: null,
    planner: null, dialogue: null, manualInterrupt: null,
  },

  onLoad() {
    E.init()
    this._unsub = E.subscribe(vm => this.applyVM(vm))
    this.applyVM(E.getVM())
  },

  onShow() {
    // 从创建页 reLaunch 进来时刷新一次
    this.applyVM(E.getVM())
  },

  onUnload() {
    if (this._unsub) this._unsub()
    if (this._toastTimer) clearTimeout(this._toastTimer)
  },

  applyVM(vm) {
    // 终局：交给独立结局页
    if (vm.screen === 'ending' && vm.ending) {
      wx.reLaunch({ url: '/pages/ending/ending' })
      return
    }
    if (!vm.hud) {
      // 无存档（异常直达本页）→ 回首页
      wx.reLaunch({ url: '/pages/index/index' })
      return
    }
    this.setData({
      theme: vm.theme,
      hud: vm.hud, place: vm.place, places: vm.places, roads: vm.roads,
      attrs: vm.attrs, attrCap: vm.attrCap, beats: vm.beats, modal: vm.modal, chain: vm.chain,
      toast: vm.toast, log: vm.log, canNextSlot: vm.canNextSlot,
      placesText: vm.placesText, hasMultiFloor: vm.hasMultiFloor,
      panels: vm.panels, credit: vm.credit, activity: vm.activity,
      planner: vm.planner || null,
      dialogue: vm.dialogue || null, manualInterrupt: vm.manualInterrupt || null,
    })
    this.scheduleToast(vm.toast)
  },

  /** 操作反馈自动收起：toast 固定在底部，会压住「下一时段/收工」，必须自己退场 */
  scheduleToast(toast) {
    if (!toast) {
      if (this._toastTimer) { clearTimeout(this._toastTimer); this._toastTimer = null }
      this._toastKey = ''
      return
    }
    const key = `${toast.text}|${toast.note}`
    if (key === this._toastKey && this._toastTimer) return
    if (this._toastTimer) clearTimeout(this._toastTimer)
    this._toastKey = key
    this._toastTimer = setTimeout(() => {
      this._toastTimer = null
      this._toastKey = ''
      E.dismissResult()
    }, 3000)
  },

  // ── 地点 ──
  onTogglePlaces() { this.setData({ placesOpen: !this.data.placesOpen }) },
  onNavigate(e) {
    const id = e.currentTarget.dataset.id
    const p = this.data.places.find(x => x.id === id)
    if (!p || !p.unlocked) { wx.showToast({ title: '还没解锁', icon: 'none' }); return }
    if (p.current) { this.setData({ placesOpen: false }); return }
    E.navigate(id)
    this.setData({ placesOpen: false })
  },
  onFloor(e) {
    const id = e.currentTarget.dataset.id
    E.navigate(this.data.place.id, id)
  },

  // ── 行动 ──
  onAct(e) {
    const d = e.currentTarget.dataset
    // 不可用行动：直接用 VM 已算好的锁定原因反馈，不进引擎（避免点了没反应）
    const it = (this.data.place.interiors || []).find(x => x.id === d.interior)
    const sp = it && it.spots.find(x => x.id === d.spot)
    const a = sp && sp.actions.find(x => x.id === d.act)
    if (a && !a.ok) {
      wx.showToast({ title: a.reason || '现在做不了', icon: 'none', duration: 1800 })
      return
    }
    E.doAction(d.place, d.interior, d.spot, d.act)
  },
  onRoadAct(e) {
    const d = e.currentTarget.dataset
    const r = (this.data.roads || []).find(x => x.id === d.road)
    const a = r && r.acts.find(x => x.id === d.act)
    if (a && !a.ok) {
      wx.showToast({ title: a.reason || '现在做不了', icon: 'none', duration: 1800 })
      return
    }
    E.doRoadAct(d.road, d.act)
  },
  onBeat(e) {
    const d = e.currentTarget.dataset
    E.resolveStoryBeatChoice(d.id, Number(d.idx))
  },
  onAlloc(e) {
    const id = e.currentTarget.dataset.id
    const a = (this.data.attrs || []).find(x => x.id === id)
    if (!a) return
    if (!this.data.hud || this.data.hud.points <= 0) {
      wx.showToast({ title: '没有可分配的点数', icon: 'none', duration: 1600 }); return
    }
    if (a.maxed) {
      wx.showToast({ title: `${a.name}已到本等级上限 ${a.cap}`, icon: 'none', duration: 1600 }); return
    }
    E.allocPoint(id)
  },

  // ── 时段 / 收工 ──
  onNextSlot() { E.advanceSlot() },
  onEndDay() {
    wx.showModal({
      title: '收工睡觉', content: '结束今天并结算工资与开销，进入下一天。',
      confirmText: '睡了', success: r => { if (r.confirm) E.forceEndDay() },
    })
  },
  onHome() { wx.reLaunch({ url: '/pages/index/index' }) },
  onDismiss() {
    if (this._toastTimer) { clearTimeout(this._toastTimer); this._toastTimer = null }
    this._toastKey = ''
    E.dismissResult()
  },

  // ── 链演出 ──
  onChainNext() { E.chainStep(null) },
  onChainChoice(e) { E.chainStep(Number(e.currentTarget.dataset.idx)) },
  onChainExit() { E.chainExit() },

  // ── 弹窗 ──
  onChoice(e) {
    const d = e.currentTarget.dataset
    if (d.kind === 'event') E.resolveEventChoice(Number(d.idx))
    else if (d.kind === 'narrative') E.resolveNarrativeChoice(Number(d.idx))
  },
  onAckSettlement() { E.acknowledgeSettlement() },

  // ── 积分面板（充值 / 技能 / 道具） ──
  onToggleCredit() { E.togglePanel('credit') },
  onCreditTab(e) { E.setCreditTab(e.currentTarget.dataset.tab) },
  onRecharge(e) { E.doRecharge(e.currentTarget.dataset.id) },
  onRedeem(e) {
    const id = e.currentTarget.dataset.id
    const tab = this.data.credit ? this.data.credit.tab : ''
    const list = tab === 'skill'
      ? [...(this.data.credit.incomeSkills || []), ...(this.data.credit.timeSkills || [])]
      : tab === 'item' ? (this.data.credit.items || []) : []
    const it = list.find(x => x.id === id)
    if (it && it.disabled) return
    E.doRedeem(id)
  },

  // ── 活动中心（可做 / 周目标） ──
  onToggleActivity() { E.togglePanel('activity') },
  onActivityTab(e) { E.setActivityTab(e.currentTarget.dataset.tab) },
  onToggleLocked() { E.toggleLocked() },
  onActHere(e) {
    const d = e.currentTarget.dataset
    const cards = (this.data.activity && this.data.activity.hereCards) || []
    const a = cards.find(x => x.act === d.act)
    if (a && !a.ok) {
      wx.showToast({ title: a.reason || '现在做不了', icon: 'none', duration: 1800 })
      return
    }
    E.doAction(d.place, d.interior, d.spot, d.act)
    E.closePanels()
  },
  onActGo(e) {
    const d = e.currentTarget.dataset
    E.navigate(d.place, d.interior)
    E.closePanels()
  },
  onClaimWeekly(e) { E.claimWeeklyGoal(e.currentTarget.dataset.id) },
  onClosePanels() { E.closePanels() },
  // 弹层内部点击阻止冒泡到遮罩，避免误关（chain / 事件 / 结算弹层不绑遮罩关闭）
  onMaskStop() {},

  // ── 今日排班表（T1） ──
  onTogglePlanner() { E.togglePlanner() },
  onPlannerClose() { E.togglePlanner(false) },
  onPlannerStop() {},
  onPlannerAdd(e) { E.plannerAdd(e.currentTarget.dataset.key) },
  onPlannerRemove(e) { E.plannerRemove(Number(e.currentTarget.dataset.idx)) },
  onPlannerClear() { E.plannerClear() },
  onPlannerAuto() { E.plannerAuto() },
  onPlannerUseLast() { E.plannerUseLast() },
  onPlannerExec() { E.plannerExec() },
  onPlannerFast() { E.plannerFastForward() },
  onPlannerReplan() { E.plannerReplan() },

  // ── T3 对话树与打断卡 ──
  onOpenActivityDialogue(e) {
    const act = this.data.activity
    if (act && act.busy) return
    E.openActivityDialogue(e.currentTarget.dataset.tree)
  },
  onDialogueChoice(e) { E.chooseDialogue(Number(e.currentTarget.dataset.idx)) },
  onCloseDialogue() { E.closeDialogue() },
  onManualChat() { E.decideManualInterrupt('chat') },
  onManualSkip() { E.decideManualInterrupt('skip') },
  onPlannerChat() { E.decidePlannerInterrupt('chat') },
  onPlannerSkip() { E.decidePlannerInterrupt('skip') },
  onPlannerPause() { E.decidePlannerInterrupt('pause') },
  onPlannerPush() { E.decidePlannerInterrupt('push') },
})
