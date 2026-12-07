# 回龙观打工人 · 小程序与网页 H5 双端同源

> 本目录是**同步脚本区**，已加入 `project.config.json` 的 `packOptions.ignore`，不会被打进小程序包。

## 架构：一份规则，两端渲染

```
huilongguan-repo/                    ← 网页 H5（React + Vite），规则源头
└── src/core/*.ts, src/config/*.json   ← 纯函数规则层，零 DOM / 零浏览器 API
        │
        │  build/sync-core.mjs（esbuild 打包）
        ▼
hlg-miniprogram/core/game-core.js   ← 小程序侧唯一规则来源（自动生成，勿手改）
        │
        ▼
hlg-miniprogram/utils/game-engine.js  ← 编排层（存档/事件/结算，复刻 H5 store 口径）
hlg-miniprogram/utils/view-model.js   ← 视图模型（把状态派生为 WXML 可渲染的扁平 data）
hlg-miniprogram/pages/*               ← 原生 WXML/WXSS 页面
```

**网页功能零改动**：小程序工程是独立目录，H5 源码一个字节都没动。玩法规则只存在于 `huilongguan-repo/src/core`，小程序通过打包共享，两端不会分叉。

## 日常维护

### 改了 H5 的玩法规则后（唯一必须做的事）

```bash
cd hlg-miniprogram
node build/sync-core.mjs        # 重新打包 core/game-core.js
node build/smoke-engine.mjs      # 编排引擎完整一局回归
node build/verify-vm.mjs        # 全状态 VM 渲染契约校验
```

`sync-core.mjs` 会：
1. 以 `build/core-entry.ts` 为入口，用 esbuild 把 H5 的 `src/core/*.ts` + `src/config/origins.json` 打成单文件 CommonJS；
2. JSON 自动内联（小程序不直接支持 import JSON）；
3. 写入带生成时间的头注释；
4. 内置冒烟：require 产物并跑 `newGame → runAction`，确认无平台 API 缺失。

> ⚠️ **不要在小程序侧复制或改写玩法规则**。规则改 H5 的 `src/core`，然后重跑同步脚本。

### 只改小程序 UI 时

不需要重跑 sync-core，直接改 `pages/`、`utils/view-model.js`，再跑 `verify-vm.mjs` 确认 VM 无函数/undefined 泄漏即可。

## 四个校验脚本

| 脚本 | 覆盖 |
|---|---|
| `sync-core.mjs` | 打包 + 产物 require 冒烟 + 平台 API 残留检查 |
| `smoke-engine.mjs` | wx 存储 stub 下跑完整一局：创建流 → 行动 → 事件 → 跨天 → 第 240 天终局 → 存档往返 → 重启清档（22 项） |
| `verify-vm.mjs` | 遍历 start/create/game/结算/事件/链/节拍/结局 所有状态，检查 VM 无函数、无 undefined（17 项） |
| `verify-native.mjs` | 原生工程静态自检：JSON 合法性 / pages 与文件对应 / require 路径 / WXML 标签配对 / WXSS 兼容（无 inset、grid、background-image）/ WXML 内平台 API 残留 / bindtap 方法齐全（79 项） |
| `audit-flow.mjs` | 可玩性与动线巡检：按真实页面入口逐帧点击（不用 forceEndDay 捷径），覆盖冷启动、导航、楼层、行动、弹窗出口、收工结算、结局、异常入口、存档容错、节拍归属、关键反馈可见性（75 项） |

这些脚本在 Node 端跑，不依赖微信开发者工具。

## 可玩性修复记录（2026-12-04 晚）

巡检发现 1 个真 bug + 5 处移植遗漏，全部在展示层修掉，core 未动：

| 问题 | 修法 |
|---|---|
| 节拍跨楼层串台（站主卧显示次卧的「玄关那碗汤」「空白文档」） | `buildBeats` 加 `interior` 过滤，与 H5 `beatsHere(place,fid)` 同口径 |
| HUD 无出勤状态，玩家不知道要不要打卡、有没有迟到 | HUD 增加四态出勤条：待业 / ✓准时 / 迟到 N 分钟·工资×0.7 / 上班 09:00·剩 N 分 / 已过上班点·未打卡 |
| 属性加点后看不到数值，也不知道上限 | 属性行显示「当前值 / 上限」，到顶时按钮变「已满」并拦截点击 |
| 结算显示「工资 ¥0」不解释 | 工资为 0 时标签改为「工资（今天没去上班）」 |
| 结局后首页仍给「继续这一局」，点进去绕回结局页 | 引擎新增 `canContinue()`；首页区分「继续这一局 / 这一局已结束·看结局」 |
| toast 固定在底部压住「下一时段/收工」且不自动消失 | 3 秒自动收起，仍可点击提前关闭 |
| 存款一路负数无提示 | HUD 存款下方显示「已透支 ¥X」 |

## 存档口径

- H5：IndexedDB，主档 `main` + 3 份 `snap{day%3}` 快照轮转。
- 小程序：`wx.setStorageSync`，键 `hlg_main` + `hlg_snap0..2`，语义完全一致。
- 旧档迁移（`hydrate`）复刻 H5 `gameStore.goto` 的 20+ 字段补默认值；`day>=240 && !ending` 直接定格。
- 单档约 0.8KB，远低于小程序 storage 10MB 上限。

## 已知边界（本轮 MVP）

- **地图**：采用列表式地点/行动清单，未做 canvas 版 SVG 场景重绘（属评估里的「标准档」）。
- **3D 人物**：未迁移（900 行原生 WebGL，对玩法零贡献），按评估建议砍掉。
- **故事节拍**：走内联卡片（`storyBeatView`），与 H5 的平面图内联卡同源。
- **未做**：云端存档、登录、账号体系；部署（H5 静态托管 + 小程序提审）留待后续。
- 若后续要上云，按小程序开发 skill 的 `cloud-service` 流程接入，页面层无需重写（存档层替换即可）。

## 目录说明

```
hlg-miniprogram/
├── app.js / app.json / app.wxss     ← 全局
├── core/game-core.js                ← 【自动生成】H5 core 打包产物
├── utils/
│   ├── game-engine.js                ← 编排层（存档 + 动作）
│   └── view-model.js                 ← 视图模型派生
├── pages/
│   ├── index/    开始 / 继续
│   ├── create/   角色创建（出身/属性）
│   ├── game/     HUD + 地点 + 行动 + 弹窗 + 链 + 节拍 + 日志
│   └── ending/   结局
├── build/                           ← 【本目录】同步与校验脚本（不进包）
└── project.config.json
```
