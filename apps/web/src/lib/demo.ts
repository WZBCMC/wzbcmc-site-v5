/** Demo is the safe default. Integrated mode is opt-in and is not part of Demo 01 deployment. */
export const demoMode = import.meta.env.PUBLIC_DEPLOYMENT_MODE !== 'integrated';
export const demoMapsEnabled = import.meta.env.PUBLIC_DEMO_MAPS === 'true';
/** 服务器状态由官网同站 /api/v1/servers 提供：仅 integrated 模式 + 显式开关下启用。 */
export const statusApiEnabled = !demoMode && import.meta.env.PUBLIC_STATUS_API_ENABLED === 'true';
/** 邀请码自助领取与状态共用同一后端，但单独开关：出问题时可只停领码，不影响状态显示。 */
export const inviteApiEnabled = !demoMode && import.meta.env.PUBLIC_INVITE_API_ENABLED === 'true';
/**
 * 校外申请有自己的两个开关，和上面的校内领取互不影响。
 * 上线先开查询、再开申请；应急时只关申请，已经发出去的私密链接照常能查。
 * 只开申请、不开查询没有意义（交了也看不到结果），所以申请以查询为前提，infra/demo/build.cjs 遇到这种组合会直接报错。
 */
export const inviteReceiptEnabled = !demoMode && import.meta.env.PUBLIC_INVITE_RECEIPT_ENABLED === 'true';
export const inviteApplicationEnabled = inviteReceiptEnabled && import.meta.env.PUBLIC_INVITE_APPLICATION_ENABLED === 'true';
/** 首页按瓯海的天气换天色。只读同站 /api/v1/weather，与服务器状态同一个后端；PUBLIC_WEATHER_API_ENABLED=false 可以单独关掉。 */
export const weatherApiEnabled = statusApiEnabled && import.meta.env.PUBLIC_WEATHER_API_ENABLED !== 'false';
