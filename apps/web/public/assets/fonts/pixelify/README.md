# Pixelify Sans

站内英文和数字用的是 Pixelify Sans（SIL Open Font License 1.1），不是 Minecraft 官方字体。授权全文见 `OFL-PixelifySans.txt`，随字体一起发布。

- 来源项目：https://github.com/eifetx/Pixelify-Sans
- `PixelifySans.woff2` 由原来的 `PixelifySans.ttf` 无损换成 WOFF2 封装，字形、字重范围（400–700）和字符表都没动，体积从 79 KB 降到 22 KB。需要 TTF 时用 fontTools 打开它，把 `flavor` 设为 `None` 再另存即可。
- 数字 0–9 和字母 Z 另用自绘点阵（`../noto/blocks.woff2`），见 `scripts/subset-fonts.py`。
- 只替换英文展示文字和数字；社团 Logo、中文正文和校园素材不受影响。
