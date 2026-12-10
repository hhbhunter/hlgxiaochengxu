const Account = require('./utils/account.js')

App({
  globalData: {
    appName: '回龙观打工人',
    // core 规则层由 build/sync-core.mjs 从 H5 源码打包，双端同源
    coreVersion: '2026-12-04',
  },
  onLaunch() {
    // 解析统一身份：真实 AppID / 后端未配置时立即返回 null，不发请求、不写存储、零副作用。
    // 存档与状态仍一律由 utils/game-engine.js 管理。
    Account.resolve().catch(() => {})
  },
});
