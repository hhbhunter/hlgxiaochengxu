// 角色创建页：全部展示数据来自 engine 的 VM（draft），页面只转发交互。
const E = require('../../utils/game-engine.js')

Page({
  data: { draft: null },

  onLoad() {
    this._unsub = E.subscribe(vm => {
      if (vm.draft) this.setData({ draft: vm.draft })
    })
    this.setData({ draft: E.getVM().draft || null })
    // 若用户直接跳到本页而没有草稿，回到首页
    if (!this.data.draft) wx.reLaunch({ url: '/pages/index/index' })
  },

  onUnload() { if (this._unsub) this._unsub() },

  onName(e) { E.setName(e.detail.value) },
  onGender(e) { E.setGender(e.currentTarget.dataset.g) },
  onRoll() { E.rollOrigin() },
  onAdj(e) { E.adjAttr(e.currentTarget.dataset.id, Number(e.currentTarget.dataset.d)) },
  onStartCard(e) { E.setStartCard(e.currentTarget.dataset.id) },

  onConfirm() {
    E.confirmCreate()
    wx.reLaunch({ url: '/pages/game/game' })
  },
})
