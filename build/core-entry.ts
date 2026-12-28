/**
 * core 共享打包入口 —— 小程序侧唯一依赖 H5 源码的地方。
 *
 * 架构约定（双端同源）：
 *   - 本文件只做 re-export，不写任何业务逻辑、不做任何平台适配。
 *   - 全部纯函数来自 ../../huilongguan-repo/src/core（H5 与小程序共用同一份规则）。
 *   - 由 sync-core.mjs 用 esbuild 打成单文件 CommonJS → core/game-core.js。
 *   - H5 源码零改动；core 层零 DOM / 零浏览器 API，天然可跨平台。
 *
 * 铁律：改玩法规则只能改 H5 的 src/core，然后重跑 sync-core.mjs；
 *       绝不在小程序侧复制或改写规则，否则双端口径会分叉。
 */
export {
  // 核心状态机
  newGame, runAction, endDay, nextSlot, spendPoint,
  startChain, chainAdvance, chainFinish, chainOptions,
  applyEffect, pushRoute, travelTo, beginDayEvent, resolveEvent, resolveNarrative,
  finalizeEnding,
  // 终局常量
  START_MONEY, CROSSROAD_DAY, FINAL_DAY,
  ESCAPE_MONEY, RISE_MONEY, STAY_REL_CHEN, STAY_MEANING,
} from '../../huilongguan-repo/src/core/gameCore'

export {
  // 内容与地点
  PLACES, REGIONS, ROAD_ACTS, CHAINS, COMPANIES,
  companyOf, findPlace, findChain, placeUnlocked, isPlaceOpen, hoursText,
  HOME_STAGE_LV, homeStage,
} from '../../huilongguan-repo/src/core/content'

export {
  // 公式与时钟
  SLOTS, SLOT_HOURS, AP_MAX, SLOT_START_MIN, DEFAULT_DUR,
  WORK_START_MIN, LATE_WAGE_MULT,
  minToHHMM, actionDur, durLabel, distLabel, modeLabel, actionRate, slotFromClock,
  placeDistM, placeTravelMin, PLACE_XY,
  effAttr, effAttrs, attrCapOfLevel, rollCheck,
} from '../../huilongguan-repo/src/core/formulas'

export { levelRow, expToNext, attrPointsTotal, levelScale, sidePay } from '../../huilongguan-repo/src/core/levels'

// 行动可执行性（唯一判据，H5 与小程序共用，避免多端判定分叉）
export { actionAvailability, blockedActs } from '../../huilongguan-repo/src/core/availability'

// 活动中心纯查询层（目录派生，零规则改动；与 H5 共用 C3 排序与四态判据）
export { collectActivities, activityBusyLabel } from '../../huilongguan-repo/src/core/activities'

export { EVENTS, EVENT_DAYS, eventById, pickEventForDay } from '../../huilongguan-repo/src/core/events'
export { NARRATIVES, narrativeById } from '../../huilongguan-repo/src/core/narratives'
export {
  STORY_BEATS, beatById, beatFlag, beatStage, beatsAt, storyBeatView, resolveStoryBeat,
} from '../../huilongguan-repo/src/core/storyBeats'

// 充值积分（规则层，UI 由各端自行实现）
export { RECHARGE_TIERS, SKILLS, ITEMS, RATE_CAP, SKILL_BONUS_CAP, AP_PER_BUY, AP_BUY_DAILY,
         effBonus, bonusPay, effDur, effDurMult, dailyOf, recharge, redeem } from '../../huilongguan-repo/src/core/credits'

// 重复节奏 B4：三层分类 + 周目标（规则层）
export { actionTier, TIER_LABEL, GOAL_GROUPS, GOAL_GROUP_COUNT, weekOf, goalsOfWeek,
         emptyWeekly, normalizeWeekly, bumpWeeklyProgress, claimWeekly, goalProgress, goalClaimed,
         WEEKLY_REWARD_CREDIT, WEEKLY_CREDIT_DAILY_CAP } from '../../huilongguan-repo/src/core/weekly'

// 重复节奏 C 批：副业日闸 + 0AP 回血
export { SIDE_ORDER_CAP, SIDE_ORDER_GATE_ON, AP_RECOVER_CAP, AP_RECOVER_GATE_ON,
         AP_RECOVER_ACTIONS, isSideAction, sideGateBlocked, canRecoverAp,
         emptyRhythmDaily } from '../../huilongguan-repo/src/core/rhythm'


// A3 重复计数里程碑（纯文案查询，规则层不改数值）
export { REPEAT_MILESTONES, repeatNote, repeatMilestoneCount } from '../../huilongguan-repo/src/core/notes'

// T1 今日排班表：纯投影 / 准入 / 可排池（规则层不改，与 H5 planCore 同源）
export {
  PLAN_SKILLED_RUNS, resolveRef, checkStep, projectPlan, canAppend, planPool, toRef,
  FREE_TRAVEL_ID, isFreeTravelRef, makeFreeTravelRef, checkFreeTravelStep, autoPlan,
} from '../../huilongguan-repo/src/planner/planCore'
export { DEFAULT_PLAN, DEFAULT_PLAN_DAY, DEFAULT_PLAN_STEPS, LAST_PLAN_KEY } from '../../huilongguan-repo/src/planner/defaultPlan'

// T2 起手卡 + 结局账单卡：纯函数（规则层不改，与 H5 同源）
export {
  START_CARDS, startCardById, applyStartCard,
} from '../../huilongguan-repo/src/core/startCards'
export {
  ENDING_TEXTS, CROSSROAD_LABEL, buildEndingCard, endingCardText,
} from '../../huilongguan-repo/src/core/endingCard'

// T3 对话树前移：JSON DSL 解释器（与 H5 同源，规则层零改动）
import { evalCond } from '../../huilongguan-repo/src/core/dialogue'
export {
  DIALOGUE_MAX_STEPS, DIALOGUE_SET_KEYS, validateCond, evalCond, mergeSet,
  dialogueStart, dialogueAdvance, dialogueEffectKeys, validateDialogue,
} from '../../huilongguan-repo/src/core/dialogue'

// 三棵树文案与分支：JSON 是唯一真相源（esbuild 自动内联，与 H5 src/dialogue/trees.ts 同源）
import wangBirthday from '../../huilongguan-repo/src/config/dialogue/wang_birthday.json'
import linfeiOvertime from '../../huilongguan-repo/src/config/dialogue/linfei_overtime.json'
import laochenStall from '../../huilongguan-repo/src/config/dialogue/laochen_stall.json'

export const DIALOGUE_TREES = [wangBirthday, linfeiOvertime, laochenStall]

export function dialogueById(id) {
  if (!id) return null
  return DIALOGUE_TREES.find(t => t.id === id) || null
}

const SPEAKERS = {
  wang: '王姐', linfei: '林菲', laochen: '老陈',
  chenmo: '陈默', chenmo_inner: '陈默（内心独白）', aside: '旁白',
}

export function speakerName(id) {
  return SPEAKERS[id] || id
}

export function dialogueEntries(s) {
  return DIALOGUE_TREES.map(t => ({
    id: t.id,
    title: t.title,
    source: t.source,
    unlocked: !!s && evalCond(t.when, s),
    whenLabel: t.whenLabel ?? t.when ?? '',
    nodeCount: t.nodes.length,
  }))
}

export { ATTR_NAMES } from '../../huilongguan-repo/src/core/types'

// 出身表 / 起手卡表来自 config JSON（esbuild 自动内联，小程序无需支持 JSON import）
import origins from '../../huilongguan-repo/src/config/origins.json'
export const ORIGINS = origins
