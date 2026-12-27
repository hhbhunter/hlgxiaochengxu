// 结局页：只读 VM 的 ending 视图，不重算规则。
const E = require('../../utils/game-engine.js')

Page({
  data: { ending: null },

  onLoad() {
    E.init()
    this._unsub = E.subscribe(vm => {
      if (vm.ending) this.setData({ ending: vm.ending })
    })
    const vm = E.getVM()
    if (!vm.ending) { wx.reLaunch({ url: '/pages/index/index' }); return }
    this.setData({ ending: vm.ending })
  },

  onUnload() { if (this._unsub) this._unsub() },

  onShareCopy() {
    const text = this.data.ending && this.data.ending.shareText
    if (!text) return
    wx.setClipboardData({ data: text })
  },
  onRestart() {
    E.restart()
    wx.reLaunch({ url: '/pages/index/index' })
  },
  onHome() { wx.reLaunch({ url: '/pages/index/index' }) },
})
