/**
 * 把启动器仓库里的图标和界面截图压成网页用的 WebP（只读原图）。在 apps/web 下运行：
 *
 *   node scripts/launcher-shots.mjs <WZBC-Launcher 仓库目录>
 *
 * 图标去掉四周的透明边，缩到 256；四张截图各出原尺寸和 720 两档，写到 public/assets/launcher/。
 * 不要用 docs/wzbc/images/about.jpg，那张上面写着旧的调试版本号。
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const [repo] = process.argv.slice(2);
if (!repo) { console.error('用法：node scripts/launcher-shots.mjs <WZBC-Launcher 仓库目录>'); process.exit(1); }
const OUT = path.resolve(import.meta.dirname, '../public/assets/launcher');
await mkdir(OUT, { recursive: true });

const report = (name, info) => console.log(`${name}  ${info.width}×${info.height}  ${info.size} B`);
report('icon.webp', await sharp(path.join(repo, 'src/SHOU.Launcher.Desktop/Assets/Conduit/app-icon.png')).trim().resize(256, 256).webp({ quality: 92, alphaQuality: 100, effort: 6 }).toFile(path.join(OUT, 'icon.webp')));
for (const name of ['home-light', 'home-dark', 'download', 'personalize']) for (const [width, tail] of [[1304, ''], [720, '-720']]) {
  const file = `${name}${tail}.webp`;
  report(file, await sharp(path.join(repo, 'docs/wzbc/images', `${name}.jpg`)).resize({ width }).webp({ quality: 84, effort: 6, smartSubsample: true }).toFile(path.join(OUT, file)));
}
