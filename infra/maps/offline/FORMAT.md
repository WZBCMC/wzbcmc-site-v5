# 047-v8 接线契约

只请求 manifest.json 中相对路径。chunks[] 的 file 为 .ci，origin 为世界坐标基点，min/max 为世界 AABB，bytes 是 Brotli 字节，decoded 为实例和斜面顶点字节（不含额外索引、纹理或 CPU 副本）。first 仅是中轴首批，先显示全区 shell，再按实际视锥、距离和 decoded 上限替换。sample/manifest.json 是独立样片。不要请求带 .br、.gz 后缀的 URL。

## 高清块

小端。头部 32 B，按 Opaque、Cutout、Water、StainedGlass 顺序各两个 u32，依次为实例个数 n、普通四边形个数 m。接着每组依次存 16n B 和 112m B。各段按字节列转置，实例步长 16、数量 n，普通步长 28、数量 4m。反转置 out[j*stride+i]=in[i*count+j]。无额外索引。四边形点序对应 012 023。具体逐位解码参照 instances.cjs decode 和 unpack.cjs。

每个实例为 4×u32，下标从低位 0 开始，所有字段须掩码。
- word0 从 bit 0、10、21 分别取 10、11、10 bit，减 [16,640,16] 后除 16 加 origin 得最小角世界坐标。
- word1 的 0..9、10..19 为宽高减 1（单位 1/16 格），20..22 朝向 -X +X -Y +Y -Z +Z。平面 U,V 依次为 ZY、XZ、XY。23 交换轴，24/25 负向，26..29 天空光，30 首边沿 U。禁止把 bit 30 计入 sky。
- word2 的 0..8 是 materials 数组下标，9..12 方块光，13..16 窗灯，17..20 与 21..24 为 UV 起始相位，25..28 为 tints 下标，29/30 为原始 UV 整周期，31 为首角高位。
- word3 中 0..7 为 4×2 bit AO（×64+63），8..13 为窗组，14..29 为 4×4 bit sun（除 15）。角序均按平面 (00,10,01,11)。30 表示允许外扩 0.002，31 为 10–01 对角线。不要将 word3 高位当作窗组。
- 普通四边形含花草、斜面和不能无损编码的细节。每顶点字节 0..5 为 i16×3 /256 加 origin，6 为 sun，8..11 为 i16×2 UV /512，12..14 为 i8 法线，16..19 为 sky/block/window/ao，20..22 为 RGB，23 为 corner，按 (w&3)-1 和 ((w>>2)&3)-1 解码，24..25 为原始材质 ID，26..27 为窗组。普通材质须按 materials[].id 查表。
- 水和染色玻璃关闭深度写，透明排序由客户端负责。levels[].raw 为无预乘 RGBA8，每级按层连续排列，levels[].file 为同数据 PNG。关闭预乘、翻转与颜色转换，逐级上传数组纹理，禁止自动建 mip。frames[].layer 按 ticks/20 秒切换。使用原始 UV 导数。

## 轻壳和地面

shell.file 使用 deflateRaw，解压后 u32 JSON 字节数、UTF8 JSON、8 个各 quads 字节的列。合并为 key、u、v 三个 u16 和 w、h 两个 u8。key 高 4 位为朝向，低 12 位为轴平面格索引，正面加 1。相对 shell.origin，面内坐标轴同高清。按顺序自左向右排，x+w>2048 时另起一行，行高为首项 h。shell.atlasFile 按行 RGBA8，R 是 materials 下标，G=sky<<4|block，B=sun<<4|window，A=tintIndex<<4|AO4。材料 rgb 为 0..255，tints 为 24bit RGB。B 高半字节是单位面四角太阳值均值。

如需逐顶点一致，optional.horizon.file 为 1183×971 行优先 R16I，按四舍五入世界 XZ 减 origin 取 h，sun=clamp(floor(8+(8*y-h)*1.5+0.5),0,15)，与高清生成函数相同。合并壳面按格重建或在着色器中采样，不应只插值整栋四个角。几何简化、插值和纹理过滤仍需客户端交叉淡化与真机复核。

optional.ground.file 为 1182×970，一格一字节，原点 [-178,-956]，Z 行 X 列，0 缺值，其他值减 66 得近地面高度。仅供贴地导航参考，不能解决多层楼道或桥下通行。optional.lamps 可延后。layers.day/night 各 15 个相对路径，索引 x,z 单位为 512 像素，像素世界映射见 map-meta.json。

## 正北垂直俯视层

全区包的 `map-meta.json.oblique`（version 1）和 `manifest.json.layers.oblique` 配套使用。沿用 `oblique/` 路径。独立 3D 样片不含这一层。全区的 `layers.day`、`layers.night`、`layers.thumb` 保留原有平面图契约。

相机正北朝上，heading 为 0°，elevation 为 90°，世界单位为方块。地面 y = −60，切面底 y = −66。L3 覆盖 x ∈ [−233, 1047)、z ∈ [−976, 48)。矩阵的两行分别与 [x,y,z,1] 点乘。相同平面位置取 y 较大的可见面，反算无需输入高度。

```text
u = 8x + 1864          matrix.u = [8, 0, 0, 1864]
v = 8z + 7808          matrix.v = [0, 0, 8, 7808]
d = y                  depth    = [0, 1, 0]
x = (u - 1864) / 8
z = (v - 7808) / 8
```

Canvas 世界平面变换为 `ctx.setTransform(8, 0, 0, 8, 1864, 7808)`。左上为原点，向右为东，向下为南。size 始终按 [宽, 高] 读取。content 是 L3 非透明像素的左闭右开包围盒，绘制原点保持不变。

| 级别 | 相对 L3 比例 | 有效像素 | 每格像素 | 最大列数 × 行数 |
| --- | --- | --- | --- | --- |
| L0 | 1/8 | 1280 × 1024 | 1 × 1 | 3 × 2 |
| L1 | 1/4 | 2560 × 2048 | 2 × 2 | 5 × 4 |
| L2 | 1/2 | 5120 × 4096 | 4 × 4 | 10 × 8 |
| L3 | 1 | 10240 × 8192 | 8 × 8 | 20 × 16 |

day、dusk、night、rain 各含 `thumb.{file,bytes}` 和 `tiles[].{level,x,y,file,bytes}`。按清单加载 `oblique/<sky>/<level>/<x>_<y>.webp`，索引从 0 起，每片 512 × 512，左上角在本级 (512x, 512y)。全透明片省略，L0 的 x = 2 只取左侧 256 列，其余透明。首屏图 `oblique/<sky>/thumb.webp` 是 640 × 512 WebP，最多 60,000 字节。低级图和首屏图均从 L3 原始像素在线性光下按面积预乘 Alpha 积分。四种天色的同级透明度逐像素相等。请求带批号并允许重新验证，超过原大时关闭平滑。

### 光照与点选

所有裁剪共享全区半格高度图、八向天空遮蔽、接触阴影和洒光。晴日和傍晚各有每格 4 × 4 采样的平行光深度图，方位 / 仰角分别为 −132.5° / 54.7° 和 −125° / 26°。雨天按天空漫射、湿表面反光和实灯着色。窗光取玻璃的正亮度、确定性窗组与房间明暗，廊光取方块光达到 0.6 的非玻璃、非灯具、非植被立面。灯表和网格发光块按方块去重，屋顶高差与沿途遮挡限制洒光。

anchors 中的 world 等于 landmarks 的 target3d，pixel 为四舍五入的 L3 坐标。20 项含 15 个 bNN 与 courts、channel、plaza、white、pink。sign、track、redwhite 分别复用 b01、b02、b03，northeast 单列为区域。楼号传给前端 `idOf(no)` 转换成分享链接的标识。

`oblique/hit.png` 为 1280 × 1024 的 8 位灰度 PNG，scale = 0.125。按 `floor(u/8),floor(v/8)` 原样读取灰度 i 并查 `hit.ids[i]`。禁止插值和缩放读色。背景与无楼宇区域为 0，未登记索引保持为空且无命中。登记标签所在的单格优先命中，保留高楼入口的原相机坐标。其余位置按最前可见面判断，排除树叶、水和低平道路。操场按登记看台与场地范围处理。
