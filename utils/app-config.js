/**
 * 小程序侧唯一配置源（真实凭据填入处）。
 *
 * 未填时保持游客模式：不调用登录、不发网络请求、退化为单机本地档。
 * 填真实 AppID 请用：node build/set-appid.mjs wxXXXXXXXXXXXXXXXX
 * （该脚本会同步更新 project.config.json 与本文件，避免两处漂移）
 */
const APPID = 'touristappid'   // TODO: 换成真实小程序 AppID
const AUTH_ENDPOINT = ''       // TODO: 后端 code2session 地址，空表示不启用

const isConfigured = () => APPID !== 'touristappid' && !!AUTH_ENDPOINT

module.exports = { APPID, AUTH_ENDPOINT, isConfigured }
