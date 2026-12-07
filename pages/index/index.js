// 首页：开始 / 继续。存档检测交给编排引擎，页面不做规则判断。
const E = require('../../utils/game-engine.js')

Page({
  data: { hasSave: false, canContinue: false, finished: false },

  onShow() {
    // 每次回到首页都重新探活存档（结局重开、清档后需刷新按钮状态）
    E.init()
    const s = E.getState()
    this.setData({
      hasSave: !!s,
      canContinue: E.canContinue(),
      // 结局已定：不再给「继续」，改成「看结局」，避免游戏页→结局页绕一圈
      finished: !!(s && s.ending),
    })
  },

  onContinue() {
    E.continueGame()
    wx.reLaunch({ url: '/pages/game/game' })
  },

  onViewEnding() {
    wx.reLaunch({ url: '/pages/ending/ending' })
  },

  onNew() {
    // 有进度时覆盖要先确认，避免误触清掉一局
    if (!this.data.canContinue) { this.startNew(); return }
    wx.showModal({
      title: '开始新的一局',
      content: '当前这一局会被覆盖，无法恢复。',
      confirmText: '覆盖',
      confirmColor: '#d1382f',
      success: r => { if (r.confirm) this.startNew() },
    })
  },

  startNew() {
    E.startCreate()
    wx.navigateTo({ url: '/pages/create/create' })
  },

  onClear() {
    wx.showModal({
      title: '清除存档',
      content: '当前这一局会被删掉，无法恢复。确定吗？',
      confirmText: '清除',
      confirmColor: '#d1382f',
      success: r => {
        if (!r.confirm) return
        E.restart()
        this.setData({ hasSave: false, canContinue: false, finished: false })
        wx.showToast({ title: '已清除', icon: 'none' })
      },
    })
  },
})
