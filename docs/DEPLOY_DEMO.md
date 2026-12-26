# Demo 01 服务器部署方案

> **文档状态：已过时（Demo 阶段原文，保留作设计意图记录）**
>
> 本文写于站点上线之前，其中以下内容**与现状不符**：
>
> - 建议的"新建独立内测站 `demo.wzbcmc.cn`、不要覆盖 `wzbcmc.cn`"**未被采用** —— 实际决策是**直接替换主域**（见 [OUR-CHANGES.md](OUR-CHANGES.md) 第八节）。
> - 文中 `API503` 是 Demo 期的防误启用措施；线上**已有真实 API**（`/api/v1/servers`、`/api/v1/invite-codes/claim`、`/api/v1/skin-stats`）。
> - 文中"邀请码/审核表单禁用，不发送姓名学号"**已失效** —— 名单内领取已启用，且会采集姓名与 11 位学号（页面上附有隐私告知）。
> - Basic Auth / htpasswd 的访问控制方案**未使用** —— 站点是公网正式站。
> - 末段"未执行上传、DNS 修改或服务 reload"当时成立，**现在均已执行**。
>
> **当前事实以 [OPERATIONS.md](OPERATIONS.md)（部署与回滚）与 [INFRASTRUCTURE.md](INFRASTRUCTURE.md)（nginx 布局）为准。**
> 本文仍然有效的部分：`gzip_static` 预压缩瓦片的注意事项、稀疏瓦片 204 规则、不可叠加替换地图、
> 以及验收清单的检查角度（这些都被 `OPERATIONS.md` 采纳）。

状态：可部署的静态Demo交付方案；未执行上传、DNS修改、生产配置或服务reload。目录和Demo域名均为建议值，不是已发现的真实部署位置。

## 1. 根据已有MCP核查选择方案

2026-09-20既有核查记录确认：Linux x86_64、Nginx1.31.1；现官网与Skin为同一面板主机上的独立站点；PHP-FPM8.1/8.2，MySQL5.7.44。Skin为Blessing Skin6.0.2/Laravel8.75/PHP8.1。项目级新鲜备份、staging和release回滚没有得到完整验证；地图宿主此前未确认。以上为历史核查，不代表本次重新检测。

因此Demo 01选择 **纯静态Nginx站点**：

- 不要求服务器升级PHP，不安装Composer或Node，不使用MySQL。
- 不把要求PHP8.5的新API接到PHP8.1/8.2，不启动采集器、cron、邀请码或通知。
- 不修改现官网/Skin虚拟主机、数据库或其PHP池。
- 完整地图包可与Demo同一站点运行，无需先建立正式map/3dmap子域名。正式地图子域名方案保留给后续发布。
- 既有数据库凭据风险没有因本次静态发布而消失，仍需另行轮换与权限整改；不得把原配置拷贝进Demo。

## 2. 推荐新建独立内测站点

建议域名 `demo.wzbcmc.cn`，**需你确认并配置DNS，它目前未被验证存在**。也可选择你控制的其他测试域名。不要覆盖 `wzbcmc.cn` 或 `skin.wzbcmc.cn`。

建议目录（可按实际面板路径调整）：

```text
/www/wwwroot/wzbcmc-demo/
  releases/
    demo-01-<日期>/
      wwwroot/                 # 唯一公开站点根目录
      nginx/demo-locations.conf
      release.json
      SHA256SUMS
      DEPLOY_DEMO.md
      ASSET_RIGHTS.md
  current -> releases/demo-01-<日期>
  shared/demo.htpasswd         # 如采用Basic Auth，放Web根外
```

源码、Git、校验清单、配置与部署说明均位于wwwroot之外。地图只能位于当前制品的wwwroot/campus-maps，不可用旧地图包覆盖官网根目录。

## 3. 上传前与面板设置

1. 先保存当前站点/面板配置并确认有可用恢复方式。新建独立Demo站点，选 **纯静态**，关闭PHP解析，删除该新站点自动附带的PHP include/旧伪静态规则；不要操作现官网或Skin站点。
2. 准备完整部署ZIP或GitHub Actions轻量Artifact。安全地解压到新的release目录，不覆盖当前release；确保没有多套一层目录导致站点根找不到index.html。
3. 在解压后的release根执行：
   ```bash
   sha256sum -c SHA256SUMS
   ```
   所有条目必须匹配。只传输wwwroot也能运行，但建议保留整份release作追溯，公开root仍只指向wwwroot。
4. 目录通常0755、静态文件0644；根据面板实际Nginx工作用户核对读取权限。不要chmod777，不要给静态站点数据库权限。
5. 在你确认的Demo域名上申请/配置TLS，开启HTTP→HTTPS。既有通配符证书元数据不能证明新Demo域名已正确绑定；单独验证证书链、域名和有效期。
6. 图片和地图公开权利未确认前，采用访问控制（如HTTPS上的Basic Auth或面板IP白名单）。noindex不是访问控制；不要在未加密HTTP上输入Basic Auth密码。密码文件放shared目录，使用交互式htpasswd/面板功能生成，别把明文写到命令历史或GitHub。

## 4. Nginx配置

在 **Demo自己的server块** 中保留面板生成的listen/server_name/TLS设置，然后设置：

```nginx
root /www/wwwroot/wzbcmc-demo/current/wwwroot;
include /www/wwwroot/wzbcmc-demo/current/nginx/demo-locations.conf;

# 内测建议启用；实际路径和密码文件需提前准备
# auth_basic "WZBC internal demo";
# auth_basic_user_file /www/wwwroot/wzbcmc-demo/shared/demo.htpasswd;
```

`demo-locations.conf`已包含index、404、静态资源路由、安全头、API503、玩家端点拒绝及稀疏瓦片204规则。不要和新站点原有重复的location /或error_page叠加；由管理员合并仅这个Demo server块。确保http层已有正确mime.types：JS/CSS/JSON/图片/字体MIME，尤其gzip-only JSON/模型的原始扩展名类型。

完整地图含预压缩资源，模板使用 `gzip_static always`：

- 先用服务器实际Nginx二进制的 `-V` 确认gzip_static模块、再执行 `-t`。
- 现代浏览器接受gzip；若需要不支持gzip的客户端，可在确认模块存在后启用gunzip。不要把.gz字节以普通JSON发出，也不要将缺失配置当空瓦片。
- 若宿主没有gzip_static，不盲目改生产编译选项；先离线生成未压缩地图副本并移除该指令，重新验证后再上传，或先使用无地图的轻量Demo。

API503是有意的防误启用措施，Demo页面自身不请求API。不存在的页面返回真实404；只有精确地图瓦片缺失才返回204，不把全站404重写为200首页。

## 5. 首次启用与回滚

以下命令是流程示例，由管理员在核实路径、备份及域名后执行；本次未执行：

```bash
# 解压和校验完成后，先确认current是否存在并记录原目标
# 首次部署：创建current指向新release
ln -s /www/wwwroot/wzbcmc-demo/releases/demo-01-<日期> /www/wwwroot/wzbcmc-demo/current
# 用实际Nginx二进制进行配置检查；只有成功才通过面板reload
nginx -t
```

面板Nginx可能不在PATH中，请使用面板实际可执行路径，不假定系统nginx与运行中的版本相同。

后续更换release时，先在同一文件系统创建临时符号链接，再用原子rename替换current；保留previous目标。不要直接清空旧目录再上传，不要用`rm -rf`粗暴替换官网。配置变化先nginx -t，再按面板正常reload；静态制品切换通常不需重启PHP或数据库。

回滚：将current切回记录的旧release，验证首页、资源、404及地图；本Demo无数据库迁移，不能因回滚静态文件去回滚Skin数据库。至少保留上一版直至验收结束。

## 6. 上传后验收清单

- HTTPS及访问控制正常，未授权访客不能读取受保护素材。
- `/`、`/campus.html`、`/servers.html`、`/join.html`、`/skin.html`、`/maps.html`、`/invite.html`正常，未知地址404。
- 桌面和手机无横向溢出；轮播、菜单、复制失败提示、弹窗、键盘Esc和减少动效正常。
- 正式WZBC Logo未改，Pixelify Sans正常或有系统字体回退；无MinecraftSeven字体请求。
- Network中无周期性`/api/`请求、无players.json请求；人数为未知，不显示测试夹具。
- 邀请码/审核表单禁用，不发送姓名学号；Skin为独立外链，不代理其登录或凭据。
- 完整包检查 `/campus-maps/2d/`、`/campus-maps/3d/`及缩放/平移/POI。轻量包应提示未附带地图，而不是链接到不存在的地图资源。
- MIME/Content-Encoding正确、资源缓存可更新；API503、私密/脚本路径404、稀疏瓦片204符合模板。
- 记录release.json与ZIP/文件校验和、验收时间、实际路径、回滚目标，不记录密码或Token。

本地验证只能证明制品和隔离配置工作；实际Nginx1.31.1、TLS、DNS、权限和公网访问仍需按此清单在服务器验收。
