# apps/web — WZBC 官网前端（Astro 静态多页面）

> **文档状态：已过时（Demo 阶段原文，开发日志式）**
>
> 本文按内部版本号（014/016/019/020/021/022/023/033/034）逐条追加，读起来像开发日志，
> 且以下内容**与现状相反**：
>
> - "默认纯静态，不启用状态 API、不采集个人信息" —— **已失效**：三个 API 端点（服务器状态、邀请码领取、皮肤站统计）均已上线。
> - "Demo 生成 8 页" —— 现在是 **9 页**（新增 `pages/school.astro`，校内常用入口）。
> - "邀请码仍未接通，表单禁用且不收集个人信息" —— **已失效**：名单内领取已启用，会采集姓名与 11 位学号。
> - "公开授权仍未解决，`noindex,nofollow` 保留" —— **已失效**：noindex 已全部解除；素材授权已于 2026-09-20 确认接受。
> - "地图本期仅静态展示……公网未部署验收" —— 地图已上线（047 精简版，7777 文件）。
> - 文中 `infra/dev/router.php`、8781/8783 端口等本地联调方式，与本仓库当前工具链不一致。
>
> **当前事实见 [../../docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)（架构）与
> [../../docs/OUR-CHANGES.md](../../docs/OUR-CHANGES.md)（本目录的逐文件改动）；
> 页面结构、样式、照片与动画见 [../../docs/FRONTEND-V2.md](../../docs/FRONTEND-V2.md)。**
> 下面「命令」一节仍然准确，但**生产构建还要额外走 SEO 后处理**，见 [根 README](../../README.md)。

**034 Demo 01优先说明：** 默认纯静态，不启用状态API、不采集个人信息。请从仓库根执行 `npm run build` 或 `npm run package:demo`；发布脚本会剔除仅限本地预览的旧官方字体和素材来源清单。直接执行本目录历史 `astro build` 不等同于审核后的Demo发布流程。地图随完整包同站打开，轻量构建给出未附带地图提示。以下033动态能力作为暂缓功能保留，不代表Demo已启用。

正式Astro静态多页面工程，技术栈按016，服务接入按ADR 0002（022）补充。014 fusion是历史参考；020性能修复、021可重播滚动入场和既有品牌/素材/轮播保留。Demo生成8页：index、campus、servers、join、skin、maps、invite、404；034安全依赖升级为Astro7.3.3/Vitest5.0.1/Happy DOM20.14.5，功能范围不扩展。

## 命令

```bash
npm install        # 安装依赖（交付流程统一Node 24 LTS）
npm run dev        # 本地开发服务
npm run check      # astro check（TypeScript诊断）
npm run test       # Vitest（happy-dom）
npm run build      # 产出 dist/（format=file：index.html、campus.html…）
npm run preview    # 预览 dist/
```

## 边界

- 纯静态输出，无SSR/Server Islands/Live Content、React/Vue或轮播框架；局部Hyalite单文件玻璃库为019已批准例外，020限于桌面可见功能卡，手机回退。
- 022服务目录为两个逻辑服务器、三条线路；地图选项直接前往指定子域名，Skin提供站点/邀请码两选项。033状态已接同源只读API，目录/OpenAPI已统一；没有有效API或快照则显示未知。邀请码仍未接通，表单禁用且不收集个人信息。
- 素材沿用 014 精选五张，034发布版使用带OFL许可的Pixelify Sans像素字体；公开授权仍未解决，`noindex,nofollow` 保留。
- 名单内姓名学号匹配领取、名单外审核为用户确认的下一阶段流程；线下资格独立于邀请码。Skin通知与审批接口未接通，不模拟成功。
- 地图独立制品与玩家运行数据不进入web构建。生产部署、外链健康、真机/跨浏览器与完整安全验收仍待完成。
- 022本地验证：Astro check 0/0/0，Vitest53/53，7页build；工作区Edge基础70项与视觉补充10项通过。测试范围不等于真实服务或生产已上线。
- 023：首页第一格改为两个服务器的名称/MOTD、直接复制线路和每服一份人数；不接API，未知明确占位。57单测、7页build、Edge专项61项＋基础70项通过。
- 服务器核查交给另一位Agent执行并回填；工作区交接/服务器接入-023/为仓库外的本地交接资料，不能把Chat外部MCP配置当作Bridge已转接。
## 033 本地接入

状态脚本每30秒获取同源 `/api/v1/servers`，隐藏暂停、失败未知、过期明确标记，MOTD只作文本渲染。无JS保留地址。8781若仍为纯静态服务器不会提供API，需按infra/dev/router.php启动同源联调才能使用PHP后端。

地图本期仅静态展示，不含实时玩家/在线人数。独立构建与本地预览脚本在 `infra/maps/`（仓库根），官网仍直接打开用户指定地图域名；公网未部署验收。

033：Astro check0/0/0、Vitest74/74、7页build；Edge专项44/44。浏览器状态是测试夹具，不是实时生产数据。源码和制品仅本地，未提交/推送/部署。
