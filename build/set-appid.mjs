#!/usr/bin/env node
/**
 * 真实 AppID / 后端地址配置工具（第 1 步「代码就绪」的填凭据入口）。
 *
 *   node build/set-appid.mjs wx0123456789abcdef [https://your.backend/session]
 *   node build/set-appid.mjs --check
 *
 * 同时更新 project.config.json 与 utils/app-config.js，避免两处漂移。
 * --check 只校验一致性并输出当前状态；仍是游客模式不算失败（exit 0）。
 * 本脚本不编造任何 AppID，未执行前工程保持 touristappid 游客模式、零网络请求。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PC = resolve(ROOT, 'project.config.json')
const CFG = resolve(ROOT, 'utils/app-config.js')
const args = process.argv.slice(2)
const check = args.includes('--check')

const readState = () => {
  const pc = JSON.parse(readFileSync(PC, 'utf8'))
  const cfg = readFileSync(CFG, 'utf8')
  const appid = (cfg.match(/^const APPID\s*=\s*'([^']*)'/m) || [])[1]
  const endpoint = (cfg.match(/^const AUTH_ENDPOINT\s*=\s*'([^']*)'/m) || [])[1]
  return { pcAppid: pc.appid, appid, endpoint }
}

const show = s => {
  const consistent = s.pcAppid === s.appid
  const configured = s.appid && s.appid !== 'touristappid' && !!s.endpoint
  console.log(`  project.config.json appid : ${s.pcAppid}`)
  console.log(`  app-config.js      APPID  : ${s.appid}`)
  console.log(`  app-config.js      ENDPOINT: ${s.endpoint || '(未配置)'}`)
  console.log(`  两处一致: ${consistent ? '是' : '否'}   已具备登录条件: ${configured ? '是' : '否'}`)
  if (!configured) console.log('  当前为游客/单机模式：不调用登录、不发请求、存档按本地档处理。')
  return { consistent, configured }
}

if (check) {
  const s = show(readState())
  if (!s.consistent) { console.error('  错误：两处 AppID 不一致，请重跑 set-appid.mjs'); process.exit(1) }
  process.exit(0)
}

const appid = args.find(a => !a.startsWith('--'))
const endpoint = args.filter(a => !a.startsWith('--')).slice(1)[0] || ''
if (!appid) {
  console.error('用法：node build/set-appid.mjs <真实AppID> [后端session地址]')
  console.error('      node build/set-appid.mjs --check')
  process.exit(1)
}
if (!/^wx[0-9a-f]{16}$/i.test(appid)) {
  console.error(`AppID 格式不对：${appid}（应为 wx + 16 位十六进制）`)
  process.exit(1)
}

const pc = JSON.parse(readFileSync(PC, 'utf8'))
pc.appid = appid
writeFileSync(PC, JSON.stringify(pc, null, 2) + '\n', 'utf8')

let cfg = readFileSync(CFG, 'utf8')
cfg = cfg.replace(/^const APPID\s*=\s*.*$/m, `const APPID = '${appid}'   // 由 build/set-appid.mjs 写入`)
cfg = cfg.replace(/^const AUTH_ENDPOINT\s*=\s*.*$/m, `const AUTH_ENDPOINT = '${endpoint}'   // 由 build/set-appid.mjs 写入`)
writeFileSync(CFG, cfg, 'utf8')

console.log('已写入，复核：')
const s = show(readState())
if (!s.consistent) { console.error('写入后校验失败'); process.exit(1) }
