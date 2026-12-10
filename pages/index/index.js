// 首页：开始 / 继续。存档检测交给编排引擎，页面不做规则判断。
const E = require('../../utils/game-engine.js')
const CFG = require('../../utils/app-config.js')
const Account = require('../../utils/account.js')
const Cloud = require('../../utils/cloud-adapter.js')

Page({
  data: {
    hasSave: false, canContinue: false, finished: false,
    accountEnabled: false, loggedIn: false,
  },

  onShow() {
    this.refresh()
    // 云档预取完成后再刷一次，避免首页先显示本地档
    const app = getApp()
    const ready = app && app.globalData && app.globalData.cloudReady
    if (ready) ready.then(() => this.refresh())
  },

  refresh() {
    E.init()
    const s = E.getState()
    this.setData({
      hasSave: !!s,
      canContinue: E.canContinue(),
      // 结局已定：不再给「继续」，改成「看结局」，避免游戏页→结局页绕一圈
      finished: !!(s && s.ending),
      accountEnabled: CFG.isConfigured(),
      loggedIn: !!Account.currentUserIdSync(),
    })
    this.checkConflict()
  },

  checkConflict() {
    const c = Cloud.conflict()
    if (!c) return
    wx.showModal({
      title: '存档冲突',
      content: '云端第 ' + c.day + ' 天（' + c.device_tag + '，rev ' + c.rev + '），本机也有改动。请选择保留哪一份，不会自动覆盖。',
      confirmText: '用本机',
      cancelText: '用云端',
      success: r => {
        Cloud.resolveConflict(r.confirm ? 'local' : 'remote').then(() => this.refresh())
      },
    })
  },

  onGoAccount() { wx.navigateTo({ url: '/pages/login/login' }) },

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
