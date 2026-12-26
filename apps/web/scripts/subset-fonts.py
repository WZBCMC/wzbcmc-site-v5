"""按站内实际用到的字裁切标题字体，并生成 src/styles/fonts.css。

用法（在 apps/web 下）：
    pip install fonttools brotli
    python scripts/subset-fonts.py [放原始字体的目录]

需要 NotoSansSC-VF.ttf 与 NotoSerifSC-VF.ttf。Windows 11 自带，在 C:/Windows/Fonts；
其他系统从 https://github.com/notofonts/noto-cjk 下载可变字体。两者都是 SIL OFL 1.1。
改了标题文案以后重新运行一次；忘了运行时 tests/fonts.test.ts 会指出缺哪些字。

另外生成 blocks.woff2：Pixelify Sans 的 2、5、Z 在小字号下很难分清（“2D”像“SD”），
所以数字和 Z 用下面 5×7 的点阵自绘，网格、笔画粗细和字宽与 Pixelify Sans 对齐。
"""
import hashlib
import io
import json
import subprocess
import sys
from pathlib import Path

from fontTools import subset
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

WEB = Path(__file__).resolve().parent.parent
OUT = WEB / "public/assets/fonts/noto"
PIXELIFY = WEB / "public/assets/fonts/pixelify"
FEATURES = ["kern", "liga", "locl", "ccmp", "mark", "mkmk", "vert", "vrt2"]

# 每个字 7 行，# 是一个方块；1 只有 3 列宽，数字排在一起时间距才匀
GLYPHS = {
    "0": ".###. #...# #...# #...# #...# #...# .###.",
    "1": ".#. ##. .#. .#. .#. .#. ###",
    "2": ".###. #...# ....# ...#. ..#.. .#... #####",
    "3": ".###. #...# ....# ..##. ....# #...# .###.",
    "4": "...#. ..##. .#.#. #..#. ##### ...#. ...#.",
    "5": "##### #.... ####. ....# ....# #...# .###.",
    "6": "..##. .#... #.... ####. #...# #...# .###.",
    "7": "##### ....# ...#. ..#.. .#... .#... .#...",
    "8": ".###. #...# #...# .###. #...# #...# .###.",
    "9": ".###. #...# #...# .#### ....# ...#. .##..",
    "Z": "##### ....# ...#. ..#.. .#... #.... #####",
}


def outline(rows):
    """把点阵描成外轮廓。方块画得比格子大一点，斜着相邻的两块才连得上。"""
    left, bottom, pitch, grow = 61, -12, 92, 10
    boxes = [
        (left + x * pitch - grow, bottom + (6 - y) * pitch - grow, left + (x + 1) * pitch + grow, bottom + (7 - y) * pitch + grow)
        for y, row in enumerate(rows.split()) for x, mark in enumerate(row) if mark == "#"
    ]
    xs = sorted({v for b in boxes for v in (b[0], b[2])})
    ys = sorted({v for b in boxes for v in (b[1], b[3])})
    filled = {
        (i, j) for i in range(len(xs) - 1) for j in range(len(ys) - 1)
        if any(b[0] <= xs[i] and xs[i + 1] <= b[2] and b[1] <= ys[j] and ys[j + 1] <= b[3] for b in boxes)
    }
    edges = {}
    for i, j in filled:
        # 顺时针走一圈；两个相邻小格共用的边方向相反，正好抵消
        for a, b, other in (((i, j), (i, j + 1), (i - 1, j)), ((i, j + 1), (i + 1, j + 1), (i, j + 1)), ((i + 1, j + 1), (i + 1, j), (i + 1, j)), ((i + 1, j), (i, j), (i, j - 1))):
            if other not in filled:
                edges.setdefault(a, []).append(b)
    pen = TTGlyphPen(None)
    while edges:
        start = point = next(iter(edges))
        path = []
        while True:
            path.append(point)
            following = edges[point].pop()
            if not edges[point]:
                del edges[point]
            point = following
            if point == start:
                break
        corners = [p for k, p in enumerate(path) if (path[k - 1][0] == p[0]) != (p[0] == path[(k + 1) % len(path)][0])]
        points = [(xs[i], ys[j]) for i, j in corners]
        pen.moveTo(points[0])
        for q in points[1:]:
            pen.lineTo(q)
        pen.closePath()
    return pen.glyph()


def blocks():
    names = {c: f"block.{c}" for c in GLYPHS}
    builder = FontBuilder(1000, isTTF=True)
    builder.setupGlyphOrder([".notdef", *names.values()])
    builder.setupCharacterMap({ord(c): name for c, name in names.items()})
    glyphs = {name: outline(GLYPHS[c]) for c, name in names.items()}
    builder.setupGlyf({".notdef": TTGlyphPen(None).glyph(), **glyphs})
    widths = {names[c]: 592 - (5 - len(rows.split()[0])) * 92 for c, rows in GLYPHS.items()}
    builder.setupHorizontalMetrics({".notdef": (592, 0), **{name: (width, glyphs[name].xMin) for name, width in widths.items()}})
    builder.setupHorizontalHeader(ascent=920, descent=-280)
    builder.setupNameTable({"familyName": "WZBC Blocks", "styleName": "Regular"})
    builder.setupOS2(sTypoAscender=920, sTypoDescender=-280, usWinAscent=922, usWinDescent=289, sCapHeight=632)
    builder.setupPost()
    builder.font.flavor = "woff2"
    builder.save(OUT / "blocks.woff2")
    print(f"  blocks.woff2: {len(GLYPHS)} 字，{(OUT / 'blocks.woff2').stat().st_size / 1024:.1f} KB")


def unicode_range(text):
    codes, parts = sorted({ord(c) for c in text}), []
    start = last = codes[0]
    for code in codes[1:] + [None]:
        if code is not None and code == last + 1:
            last = code
            continue
        parts.append(f"U+{start:X}" if start == last else f"U+{start:X}-{last:X}")
        start = last = code
    return ", ".join(parts)


def cut(source, text, weight, name):
    """weight 是数字时固定字重；是 (小, 大) 时保留这一段可变轴。"""
    options = subset.Options()
    options.layout_features = FEATURES
    options.name_IDs = [0, 1, 2, 13, 14]
    options.notdef_outline = True
    options.drop_tables += ["DSIG"]
    font = subset.load_font(str(source), options)
    missing = [c for c in text if ord(c) not in font.getBestCmap()]
    if missing:
        print("  原始字体里没有：", "".join(missing))
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    buffer = io.BytesIO()
    font.save(buffer)
    buffer.seek(0)
    font = instancer.instantiateVariableFont(TTFont(buffer), {"wght": weight})
    font.flavor = "woff2"
    font.save(OUT / name)
    print(f"  {name}: {len(set(text))} 字，{(OUT / name).stat().st_size / 1024:.0f} KB")


def stamped(name, folder=OUT):
    """网址带内容指纹，换了字体访客不会继续用缓存里的旧文件。算法与 src/lib/stamp.ts 一致。"""
    return f"/assets/fonts/{folder.name}/{name}?v={hashlib.sha1((folder / name).read_bytes()).hexdigest()[:8]}"


def face(family, name, weight, text, note):
    return (
        f"/* {note} */\n@font-face {{\n  font-family: \"{family}\"; font-style: normal; font-weight: {weight}; font-display: swap;\n"
        f"  src: url(\"{stamped(name)}\") format(\"woff2\");\n  unicode-range: {unicode_range(text)};\n}}\n"
    )


def main():
    fonts = Path(sys.argv[1] if len(sys.argv) > 1 else "C:/Windows/Fonts")
    sans, serif = fonts / "NotoSansSC-VF.ttf", fonts / "NotoSerifSC-VF.ttf"
    for source in (sans, serif):
        if not source.exists():
            sys.exit(f"找不到 {source}，请把原始字体所在目录作为参数传进来。")
    text = json.loads(subprocess.run(["node", "scripts/font-text.mjs"], cwd=WEB, check=True, capture_output=True, encoding="utf-8").stdout)
    more = "".join(sorted(set(text["site"]) - set(text["heading"])))
    OUT.mkdir(parents=True, exist_ok=True)
    cut(sans, text["heading"], 900, "heading.woff2")
    cut(sans, more, 900, "heading-more.woff2")
    cut(sans, text["light"], (200, 300), "light.woff2")
    cut(serif, text["serif"], 600, "serif.woff2")
    blocks()
    css = [
        "/* 由 scripts/subset-fonts.py 生成，不要手改。来源与授权见 public/assets/fonts/noto/README.md */\n",
        face("WZBC Heading", "heading.woff2", 900, text["heading"], "标题：现有标题里的字"),
        face("WZBC Heading", "heading-more.woff2", 900, more, "标题：站内其他地方出现过的字，标题真的用到时才会下载"),
        face("WZBC Light", "light.woff2", "200 300", text["light"], "雨夜首屏的细体标题"),
        face("WZBC Serif", "serif.woff2", 600, text["serif"], "校园画册的宋体标题"),
        "/* 英文与数字。拉丁字母之外交给正文字体 */\n@font-face {\n  font-family: \"Pixelify Sans\"; font-style: normal; font-weight: 400 700; font-display: swap;\n"
        f"  src: url(\"{stamped('PixelifySans.woff2', PIXELIFY)}\") format(\"woff2\");\n  unicode-range: U+20-7E, U+B7, U+2013-2014, U+2212;\n}}\n",
        face("Pixelify Sans", "blocks.woff2", "400 700", "".join(GLYPHS), "数字和 Z 用自绘点阵。写在后面，优先于上一条"),
    ]
    (WEB / "src/styles/fonts.css").write_text("\n".join(css), encoding="utf-8", newline="\n")
    print("  src/styles/fonts.css")


if __name__ == "__main__":
    main()
