<?php
/**
 * 运维开关示例。复制到 /www/deploy/wzbcmc-api/config.php（权限 0600）后生效。
 * 该文件位于站点根目录之外，公网取不到。
 */
return [
    // 服务器状态接口（/api/v1/servers）
    'servers_api_enabled' => true,

    // 邀请码自助领取（/api/v1/invite-codes/claim）。
    // 置为 false 后该端点返回 503 与说明文案，前端仍可正常展示页面。
    'invite_claim_enabled' => true,
    // 独立开关。停止新申请后保留查询，直到存量私链全部过期。
    'invite_application_enabled' => false,
    'invite_receipt_enabled' => false,
    'invite_origins' => ['https://www.wzbcmc.cn', 'https://wzbcmc.cn'],
    'skin_internal_url' => 'http://127.0.0.1:8080',
    'skin_register_url' => 'https://skin.wzbcmc.cn/register',
    'skin_invite_key_id' => getenv('WZBC_SKIN_INVITE_KEY_ID') ?: '',
    'skin_invite_secret' => getenv('WZBC_SKIN_INVITE_SECRET') ?: '',
    'skin_timeout_ms' => 2500,
    'skin_retry_once' => false,
];
