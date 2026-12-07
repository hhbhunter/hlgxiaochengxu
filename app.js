App({
  globalData: {
    appName: '回龙观打工人',
    // core 规则层由 build/sync-core.mjs 从 H5 源码打包，双端同源
    coreVersion: '2026-12-04',
  },
  onLaunch() {
    // 存档 / 状态一律由 utils/game-engine.js 管理，此处不做副作用
  },
});
