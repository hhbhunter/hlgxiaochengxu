// 账号页：微信登录入口 + 手动输入手机号 + 短信验证码绑定（仅配置态可进入）
const Account = require('../../utils/account.js')
const AuthClient = require('../../utils/auth-client.js')
const Cloud = require('../../utils/cloud-adapter.js')

const ERR = {
  PHONE_INVALID: '手机号格式不对（11 位大陆号码）',
  SMS_CODE_INVALID: '验证码错误或已过期',
  SMS_RATE_LIMITED: '发码太频繁，稍后再试',
  WECHAT_CODE_INVALID: '微信登录态已失效，请重新登录',
  PHONE_REQUIRED: '请先绑定手机号',
  NETWORK_ERROR: '网络不通，请稍后重试',
  NOT_CONFIGURED: '后端未配置，当前为单机模式',
}

Page({
  data: { phone: '', sms: '', ticket: '', msg: '', busy: false, loggedIn: false, uid: '' },

  onLoad() { this.refresh() },
  onShow() { this.refresh() },

  refresh() {
    const u = Account.currentUserIdSync()
    this.setData({ loggedIn: !!u, uid: u ? u.slice(0, 8) : '' })
  },

  onPhone(e) { this.setData({ phone: String(e.detail.value || '').replace(/\D/g, '').slice(0, 11) }) },
  onSms(e) { this.setData({ sms: String(e.detail.value || '').replace(/\D/g, '').slice(0, 6) }) },

  onWechat() {
    if (this.data.busy) return
    this.setData({ busy: true, msg: '' })
    Account.wxLogin().then(code => {
      if (!code) { this.setData({ busy: false, msg: '微信登录失败，请重试' }); return }
      return Account.wechatLogin(code).then(ticket => {
        if (ticket) this.setData({ busy: false, ticket: ticket, msg: '已获取微信登录态，请绑定手机号' })
        else this.setData({ busy: false, msg: '微信登录失败，请重试' })
      })
    }).catch(() => this.setData({ busy: false, msg: '网络异常，请稍后重试' }))
  },

  onSendSms() {
    if (this.data.busy) return
    if (!AuthClient.validPhone(this.data.phone)) { this.setData({ msg: ERR.PHONE_INVALID }); return }
    if (!this.data.ticket) { this.setData({ msg: '请先完成微信登录' }); return }
    this.setData({ busy: true, msg: '' })
    Account.sendSms(this.data.phone, this.data.ticket).then(r => {
      if (r.ok) this.setData({ busy: false, msg: '验证码已发送（开发态固定 123456）' })
      else this.setData({ busy: false, msg: ERR[r.code] || r.code })
    }).catch(() => this.setData({ busy: false, msg: '网络异常，请稍后重试' }))
  },

  onBind() {
    if (this.data.busy) return
    if (!AuthClient.validPhone(this.data.phone)) { this.setData({ msg: ERR.PHONE_INVALID }); return }
    if (!this.data.ticket) { this.setData({ msg: '请先完成微信登录' }); return }
    this.setData({ busy: true, msg: '' })
    Account.bindPhone(this.data.phone, this.data.sms, this.data.ticket).then(uid => {
      if (!uid) { this.setData({ busy: false, msg: '绑定失败，请检查验证码' }); return }
      this.setData({ busy: false, ticket: '', sms: '', msg: '绑定成功，存档已按账号隔离' })
      this.refresh()
      wx.showToast({ title: '已绑定', icon: 'none' })
    }).catch(() => this.setData({ busy: false, msg: '网络异常，请稍后重试' }))
  },

  onLogout() {
    Account.signOut().then(() => {
      Cloud.disable()
      this.setData({ phone: '', sms: '', ticket: '', msg: '已退出登录，回到本地档' })
      this.refresh()
    })
  },

  onBack() { wx.navigateBack({ delta: 1 }) },
})
