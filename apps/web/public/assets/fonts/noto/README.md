# 标题字体

由 Noto Sans SC 与 Noto Serif SC 可变字体（SIL Open Font License 1.1，授权全文见 `OFL-Noto.txt`）按站内用字裁切而来，全部随站点本地提供，不请求外部字体服务。

| 文件 | 字重 | 用在哪里 |
| --- | --- | --- |
| `heading.woff2` | 900 | 全站标题，已预加载 |
| `heading-more.woff2` | 900 | 站内其他地方出现过的字。标题真的用到时浏览器才会下载 |
| `light.woff2` | 200–300 | 首页雨夜的「天黑以后，校园还亮着。」 |
| `serif.woff2` | 600 | 校园画册的标题 |
| `blocks.woff2` | — | 数字 0–9 与字母 Z。本项目按 5×7 点阵自绘，不来自 Noto；用来替换 Pixelify Sans 里难以分清的 2、5、Z |

正文使用访客系统自带的中文字体，不下载。

改了标题文案以后，在 `apps/web` 下运行 `python scripts/subset-fonts.py` 重新裁切；忘了运行时 `npm test` 会列出缺少的字。
