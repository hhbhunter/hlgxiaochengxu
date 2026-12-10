const Account = require('./utils/account.js')
const Cloud = require('./utils/cloud-adapter.js')

App({
  globalData: {
    appName: '回龙观打工人',
    // core 规则层由 build/sync-core.mjs 从 H5 源码打包，双端同源
    coreVersion: '2026-12-04',
    // 云存档预取 Promise：未配置后端时立即 resolve(false)，零副作用
    cloudReady: null,
  },
  onLaunch() {
    // 解析已有身份 + 预取云档。未配置 / 未登录时立即返回，
    // 不调用登录接口、不发请求、不写存储，游戏仍是单机本地档。
    this.globalData.cloudReady = Promise.resolve(Cloud.ready())
    Account.resolve().catch(() => {})
  },
});
