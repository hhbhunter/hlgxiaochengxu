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
hlg-miniprogram/utils/planner-view.js ← 今日排班表视图模型（T1，面板关闭时不构建）
hlg-miniprogram/utils/run-stats.js    ← 整局累计流水（T2，复刻 H5 src/store/runStats.ts）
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

## 校验脚本

| 脚本 | 覆盖 |
|---|---|
| `sync-core.mjs` | 打包 + 产物 require 冒烟 + 平台 API 残留检查；`core-entry.ts` 现含 `src/config/origins.json`、`startCards.json` 与 3 份 `src/config/dialogue/*.json` 内联 |
| `smoke-engine.mjs` | wx 存储 stub 下跑完整一局：创建流（含起手卡三选一）→ 行动 → 事件 → 跨天 → 第 240 天终局 → 存档往返 → 重启清档（23 项） |
| `verify-vm.mjs` | 遍历 start/create/game/积分面板三栏/活动中心两 tab/结算/事件/链/节拍/结局 所有状态，检查 VM 无函数、无 undefined（27 项） |
| `verify-native.mjs` | 原生工程静态自检：JSON 合法性 / pages 与文件对应 / require 路径 / WXML 标签配对 / WXSS 兼容（无 inset、grid、background-image）/ WXML 内平台 API 残留 / bindtap、catchtap 方法齐全（122 项） |
| `verify-p0-ui.mjs` | 体验层对齐端到端：充值 → 技能/道具/AP 兑换 → 活动中心 2 tab 与 C3 排序 → 前往/就地执行/锁定只读 → 周目标领取与日闸 → 阻塞态禁开 → A3 旁白透传 → 行动卡效果预览/完成时刻/上班预警（对齐 H5 ActionCard）→ 点遮罩关闭 / 积分面板重开保留 tab / 两列充值档 → 积分红线（54 项） |
| `audit-flow.mjs` | 可玩性与动线巡检：按真实页面入口逐帧点击（不用 forceEndDay 捷径），覆盖冷启动、导航、楼层、行动、弹窗出口、收工结算、结局、异常入口、存档容错、节拍归属、关键反馈可见性（76 项） |
| `verify-save-adapter.mjs` | 存档适配器契约：历史键兼容 / 快照轮转与损坏回退 / userId 隔离 / clear 范围 / 注入实现选路 / 默认零副作用（23 项） |
| `set-appid.mjs --check` | 校验 project.config.json 与 utils/app-config.js 的 AppID 一致、是否具备登录条件（不编造凭据，游客模式不算失败） |
| `verify-cloud-adapter.mjs` | 云存档契约：默认零副作用 / 两阶段绑定与同手机号同 userId / 同步 adapter 签名 / 预取与老档导入 / flush 的 CAS(rev) / 409 二选一 / clear 与 disable（38 项） |
| `verify-planner.mjs` | T1 今日排班表：首屏零开销 / 可排池与 `planPool` 同源 / 投影与移除回退 / 阻塞态禁开 / 执行今天与手动逐次 `doAction` 同种子 27 字段全等 / 逐步落盘 / 照常过日子不结算 / 自动排班（生成草稿、步行步骤标记、手动增删、替换原草稿、执行跑完并落盘）/ 新档预置默认排班（13 步、照搬执行、重开档覆盖）（35 项） |
| `verify-t2.mjs` | T2 起手卡 + 结局账单卡：建号三选一与禁提交 / 三卡初始边界与落盘 / commit 统一流水与日结拆账 / legacy / 5 结局文案同源 / 旧档「无流水」不推算 / 建号与复制按钮事件转发（24 项） |
| `verify-t3.mjs` | T3 对话树前移 + 打断卡：3 树同源与 `validateDialogue` / 解锁判据 ≡ `dialogueStart` / 活动中心入口与终点一次性结算 / 手动跨时段对话卡（聊聊/先干活）/ 排班数值边界卡（burn·meaning·sleepDebt 与对话替换优先）/ 1 次/日共用锁 / 页面层事件转发（33 项） |
| `verify-window-panel.mjs` | 窗户活动内容弹层（对齐 H5 §5 第 1 项）：主清单 / 活动中心点窗户先弹层不执行 / 成本描述效果预览 / 遮罩与 × 收起 / 点条目才执行 / 限次灰显不执行 / 非窗户行动不受影响 / WXML·WXSS 层级口径（18 项） |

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

### 统一身份与存档适配器（2026-12-10）

- 读写统一走 `utils/save-adapter.js` 契约：`load/save/clear/has`，**均带 userId**；
  默认实现是本地 wx storage，键名与上面完全一致；云端 / 自建后端实现通过 `setAdapter()` 注入，
  编排层 `game-engine.js` 与页面层零改动（对应 H5 的 `src/save/adapter.ts`）。
- 未登录（userId=null）沿用 `hlg_main` / `hlg_snap0..2`，**老档零迁移**；
  登录后按 `u:<userId>:main` / `u:<userId>:snapN` 隔离，`clear` 只删当前账号的 4 个键。
- 契约为**同步签名**（编排层全同步）：云实现 `utils/cloud-adapter.js` 在 `onLaunch` 预取云档 → 写本地缓存 → 注入同步 adapter，页面层零改动；`save()` 同步写缓存 + 3s 去抖异步 flush，离线自动回退本地兜底。
- **完整冲突策略已落地**（对应《双端存档冲突策略与后端选型定稿 v1.1》）：单档 + 乐观锁 CAS(`rev`) + 409 时首页弹「用云端 / 用本机」二选一 + 离线 dirty，绝不静默覆盖。
- 身份由 `utils/account.js` 提供两阶段流程：微信 `wx.login` → `loginTicket`（不产生 userId），用户**手动输入手机号 + 短信验证码** → `userId`。`resolve()` 只读已有 session，不会自动登录。
- 未配置真实 AppID / 后端时 `Cloud.ready()` 立即返回 false，**不调用 wx.login、不发请求、不写存储**；历史键 `hlg_main` / `hlg_snap0..2` 零迁移。

## T1 今日排班表移植（2026-12-26）

- **同源**：`build/core-entry.ts` 追加导出 H5 `src/planner/planCore.ts` 的 `projectPlan / planPool / checkStep / canAppend / resolveRef / toRef / PLAN_SKILLED_RUNS`；重跑 `sync-core.mjs` 后 `core/game-core.js` 220537 bytes（去 banner 218034 bytes），H5 `sync-guard --core-only` PASS。规则层零改动，H5 源码未动。
- **编排与视图**：`utils/game-engine.js` 加纯 UI 态 `plannerOpen / plannerSteps / plannerRun / plannerFast / plannerMsg / plannerLast`，提供 `togglePlanner / plannerAdd / plannerRemove / plannerClear / plannerUseLast / plannerExec / plannerFastForward / plannerReplan`；`utils/planner-view.js` 仅在面板打开时派生（首屏零开销），`pages/game` HUD 加「排班」入口与弹层，WXSS 按原生兼容口径编写。
- **口径**：执行今天按序走同一条 `doAction → runAction` 链路，每步落盘，失败停步；「照常过日子」只复制不结算，上次排班存 `wx.getStorageSync('hlg.dayPlanner.last')`；阻塞态（`activityBusyLabel`）禁开；步间等待 420ms / 快进 40ms，与 H5 一致。
- **明确边界**：本轮只移植 H5 T1 初版；T2 起手卡与结局账单卡于 2026-12-27 移植（见下节），T3 对话树与打断卡同日移植（见再下节）。
- **验证**：`build/verify-planner.mjs` **35/35**（含同存档同种子 27 字段等价）；`verify-native` 122/122、`verify-vm` 27/27、`smoke-engine` 23/23、`verify-p0-ui` 54/54、`verify-save-adapter` 23/23、`verify-cloud-adapter` 38/38、`audit-flow` 76/76 全过。

## T2 起手卡 + 结局账单卡移植（2026-12-27）

- **同源**：`build/core-entry.ts` 追加导出 H5 `src/core/startCards.ts`（`START_CARDS / startCardById / applyStartCard`）与 `src/core/endingCard.ts`（`ENDING_TEXTS / CROSSROAD_LABEL / buildEndingCard / endingCardText`），`src/config/startCards.json` 由 esbuild 内联；重跑 `sync-core.mjs` → `core/game-core.js` 229617 bytes（去 banner 227114 bytes，131 exports），H5 `sync-guard --core-only` PASS，`src/core/*` 零改动。
- **编排与视图**：新增 `utils/run-stats.js` 复刻 H5 `src/store/runStats.ts`（编排层统计，不进 core-entry），在 `utils/game-engine.js` 的 `commit()` 统一包一次 `withRunStats`（`doAction` / `doRoadAct` 传 `action: result.ok`）；建号 `draft.startCard` + `setStartCard` + `confirmCreate` 调 `C.applyStartCard` 并写 `runStats` 初值（`maxBurn=st.burn`），未选禁提交。`utils/view-model.js` 输出起手卡三选一与 `core.buildEndingCard(s)` 的账单行/结局正文/复制文案；`pages/create` 加起手卡区块，`pages/ending` 渲染账单卡与「复制结局文案」（`wx.setClipboardData`）。
- **偏差（如实）**：小程序首版**未做 Canvas 2D 导出 PNG**，改为「账单卡页面卡片 + 一键复制纯文本」；与 H5 的 720×960 PNG 导出不等价，如需同款 PNG 需补 Canvas 2D 节点与 `wx.canvasToTempFilePath`。结局正文改用 `ENDING_TEXTS`（与 H5 同源），替换小程序旧版 `ENDINGS` 短句与统一引文。
- **验证**：新增 `build/verify-t2.mjs` **24/24**；小程序 9 套校验合计 **403/403 PASS**（native 119、vm 27、smoke 23、p0-ui 54、save-adapter 23、cloud-adapter 38、audit-flow 76、planner 19、t2 24）；`set-appid --check` 游客模式一致；H5 `sync-guard --core-only` PASS。

## T3 对话树前移 + 打断卡移植（2026-12-27）

- **同源**：`build/core-entry.ts` 追加导出 H5 `src/core/dialogue.ts` 解释器与 3 份 `src/config/dialogue/*.json`（由 esbuild 内联），复刻 `dialogueById / speakerName / dialogueEntries`；重跑 `sync-core.mjs` → `core/game-core.js` 248958 bytes（去 banner 246455 bytes，144 exports），H5 `sync-guard --core-only` PASS，`src/core/*` 一行未改。
- **编排与视图**：新增 `utils/interrupt.js` 复刻 H5 `src/dialogue/interrupt.ts`（`isSlotBoundary / pickInterrupt / boundaryWarnings / pickInterruptCard / readDismissed / markInterrupted`），1 次/日锁键名沿用 `hlg.dayPlanner.dialogue`，存储换为 `wx.getStorageSync / setStorageSync`。`utils/game-engine.js` 加纯 UI 态 `dialogue / manualInterrupt / plannerInterrupt`：手动 `doAction / doRoadAct` 跨时段弹对话卡（只走 `pickInterrupt`，不弹数值预警卡）；排班 `plannerExec` 每步成功后判时段边界，弹卡即暂停定时器，选完再续跑（「聊聊」等对话弹窗收起后续跑）。对话终点走同一 `C.applyEffect` + `commit()` 的 `withRunStats`，中途关闭不结算。
- **页面层**：`pages/game` 活动中心「有话要说」入口、手动二选一卡、排班数值预警/对话卡（z-index 60）与对话弹窗（z-index 70），WXSS 遵守原生约束；关闭排班面板时清打断卡与续跑回调。
- **偏差（如实）**：无 Canvas/浏览器遮罩点击关闭，对话弹窗提供显式「✕ 收起对话」按钮；1 次/日锁在小程序 wx storage，与 H5 本地存储环境隔离，键名相同。
- **验证**：新增 `build/verify-t3.mjs` **33/33**；小程序 10 套校验合计 **439/439 PASS**（native 122、vm 27、smoke 23、p0-ui 54、save-adapter 23、cloud-adapter 38、audit-flow 76、planner 19、t2 24、t3 33）；`set-appid --check` 游客模式一致；H5 `sync-guard --core-only` PASS。

## 已知边界（本轮 MVP）

- **地图**：采用列表式地点/行动清单，未做 canvas 版 SVG 场景重绘（属评估里的「标准档」）。
- **活动中心「前往」**：与 H5 同口径，显式换地点（`E.navigate`）不经地图预览态；2026-12-27 起按步行距离推进时钟（见下条「自由前往」），不再零成本。
- **3D 人物**：未迁移（900 行原生 WebGL，对玩法零贡献），按评估建议砍掉。
- **故事节拍**：走内联卡片（`storyBeatView`），与 H5 的平面图内联卡同源。
- **当前状态**：统一身份 + 云存档 + 冲突策略的**代码已就绪，未联调**——
  `project.config.json` 仍是 `touristappid`（游客 AppID），`AUTH_ENDPOINT` 为空，
  因此不会调用 `wx.login`、不发网络请求，游戏仍是两端各自本地档、**进度不互通**。
  真实凭据用 `node build/set-appid.mjs <真实AppID> <后端session地址>` 一次性写入两处。
- **未做**：真实微信登录联调、云端存档、云环境开通、跨端进度同步、账号切换 UI、部署提审。
- 若后续要上云，按小程序开发 skill 的 `cloud-service` 流程接入，页面层无需重写（存档层替换即可）；
  H5 预览无法做真实微信登录，真机 / 体验版验证之前**不得声称云端读写可用**。

## 目录说明

```
hlg-miniprogram/
├── app.js / app.json / app.wxss     ← 全局
├── core/game-core.js                ← 【自动生成】H5 core 打包产物
├── utils/
│   ├── game-engine.js                ← 编排层（存档 + 动作）
│   ├── view-model.js                 ← 视图模型派生
│   ├── planner-view.js               ← 今日排班表 VM（T1）
│   ├── run-stats.js                  ← 整局累计流水（T2）
│   └── interrupt.js                  ← 对话/数值打断判定（T3）
├── pages/
│   ├── index/    开始 / 继续
│   ├── create/   角色创建（出身/属性/起手卡）
│   ├── game/     HUD + 地点 + 行动 + 弹窗 + 排班/对话打断 + 链 + 节拍 + 日志
│   └── ending/   结局
├── build/                           ← 【本目录】同步与校验脚本（不进包）
└── project.config.json
```

## 自由前往（2026-12-27）

- **同源**：`build/core-entry.ts` 追加导出 H5 `src/core/formulas.ts` 的 `PLACE_XY / placeDistM / placeTravelMin` 与 `gameCore.ts` 的 `travelTo`；重跑 `sync-core.mjs` → `core/game-core.js` 251511 bytes（148 exports），`sync-guard --core-only --no-fetch` PASS。
- **规则**：任意地点之间直接前往，不限起点、不扣 AP、不看等级锁/营业时段，只按地点间步行距离推进时钟；同地点只切楼层不耗时；到当前公司按到达时刻打卡；跨时段翻 slot。`utils/game-engine.js` 的 `navigate` 改调 `C.travelTo`（地点列表、楼层 tab、活动中心前往共用）。
- **视图**：`vm.places` 加 `travelText`（如「步行 110 分」，家→龙德），`pages/game` 地点列表 meta 行显示；未解锁地点仍由页面拦截。
- **验证**：`verify-p0-ui` 的「前往不改时钟」断言改为「按步行距离推进时钟、不扣 AP、不跨天」；小程序 10 套校验 **439/439 PASS**。
- **2026-12-28 坐标校正**：H5 `PLACE_XY` 龙德 `[8266, 3016]`（家→龙德 8799 m · 110 分）与回龙观生活圈按腾讯地图真实经纬度重算——华联商厦(回龙观店) `[-1569, 739]`、体育公园 `[747, 442]`、北店时代广场 `[110, 254]`；虚构店（便利店/猫咖/自习室）与通勤锚点（站 720 / 西二旗 5046 / 公司 720）不变。随后原「同成街早市·夜市」（`market`）更名「文华市场早市·夜市」，坐标由 `[-20, 1471]` 改为 `[306, 21]`（文华西路 37 号，家→307 m · 4 分）。重跑 `sync-core.mjs` → 251511 bytes（148 exports）；小程序 10 套仍 **439/439 PASS**。


## 自动排班（2026-12-28）

- **同源**：`build/core-entry.ts` 追加导出 H5 `src/planner/planCore.ts` 的 `autoPlan / isFreeTravelRef / makeFreeTravelRef / checkFreeTravelStep / FREE_TRAVEL_ID`；重跑 `sync-core.mjs` → `core/game-core.js` **260076 bytes（153 exports）**，`sync-guard --core-only --no-fetch` PASS。
- **引擎**：`utils/game-engine.js` 新增 `plannerAuto()`（调 `C.autoPlan(state)` 填入 `plannerSteps`，提示已生成步数并可继续 `+ / ✕` 调整，再点替换原草稿）；`plannerExec` 的 `step` 对自由前往步骤走 `checkFreeTravelStep` → `navigate(placeId, interiorId)`（与活动中心「前往」同一 `C.travelTo` 链路），成功则 `done+1` 续跑。
- **视图**：`utils/planner-view.js` 给步骤加 `free` 标记与「步行 N 分」文案，`autoText`「自动排班 / 重新自动排班」；`pages/game` 底部加按钮（`onPlannerAuto`）与 `.pl-step.free` 样式。
- **验证**：`verify-planner.mjs` 19→**29/29**；小程序 10 套校验合计 **449/449 PASS**；H5 对应 `core-auto-plan-sim` 94/94、`verify-auto-plan` 22/22。


## 新档默认排班（2026-12-28）

- **同源**：`build/core-entry.ts` 追加导出 H5 `src/planner/defaultPlan.ts` 的 `DEFAULT_PLAN / DEFAULT_PLAN_DAY / DEFAULT_PLAN_STEPS / LAST_PLAN_KEY`；重跑 `sync-core.mjs` → `core/game-core.js` **262025 bytes（157 exports）**，`sync-guard --core-only --no-fetch` PASS。
- **引擎**：`utils/game-engine.js` 的 `confirmCreate` 调 `storeLastPlan(C.DEFAULT_PLAN)`，新档创建即预置第 1 天 13 步默认排班（重开档覆盖旧档，避免串档）；面板「照常过日子」一次照搬，仍可手动增删。
- **验证**：`verify-planner.mjs` 29→**35/35**；小程序 10 套校验合计 **455/455 PASS**；H5 对应 `core-default-plan-sim` 13/13、`verify-default-plan` 18/18，统一回归 69/69。

## 窗户看窗外失败旁白恢复（2026-12-29）

- H5 `src/core/content.ts` 提取 `WINDOW_LOOK_FAIL_NOTE` 作单一数据源，`window-look` 的 `noteFn(s, won)` 在失败时返回 `fail.note`，成功仍按 BURN 三档独白；`gameCore.ts` 未改，A1 轮换池口径不变。
- 重跑 `sync-core.mjs` → `core/game-core.js` **262227 bytes（157 exports）**，`sync-guard --core-only --no-fetch` PASS；小程序 10 套 **455/455 PASS**，H5 对应 `core-window-note-sim` 27/27、统一回归 70/70。

## 窗户活动内容弹层同步（2026-12-30）

- 对齐 H5 `63966b2` §5 第 1 项：`pages/game/game.js` 的 `onAct` / `onActHere` 对 `spot === 'window'` 先调 `openWindowPanel()` 弹「窗户 · 活动内容」浮层（复用 VM 行动卡的 name / apText / durText / finishText / desc / effText / warnText / ok / reason），点条目才 `E.doAction()`；锁定时灰显不执行，点遮罩 / × / 收起按钮关闭，地点或时钟变化时自动收起；其余行动卡单击仍直接执行。
- `game.wxml` 新增 `.spot-act-mask` / `.spot-act-panel`（z-index 80，高于对话树 70，不占用 `.overlay` 四层计数）；`game.wxss` 配套样式；`core/game-core.js` 未改（259269 bytes 与 H5 `src/core` 一致），限次口径维持 `oncePer:'slot'`。
- 新增 `build/verify-window-panel.mjs` **18/18**，小程序 11 套合计 **473/473 PASS**；H5 71/71 与双端联调 27/27 不受影响。
