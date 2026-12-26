import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { launcherBuilds, quarantineCommand } from '../src/lib/launcher';

const page = readFileSync(resolve(process.cwd(), 'src/pages/launcher.astro'), 'utf8');
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(resolve(dir, entry.name)) : [resolve(dir, entry.name)]);

describe('启动器页', () => {
  it('两个平台的版本、文件和链接分开写，都指向 GitHub 发布页', () => {
    const { windows, macos } = launcherBuilds;
    expect([windows.version, windows.download, windows.notes]).toEqual(['v1.3.1', 'https://github.com/Dr-jesper/WZBC-Launcher/releases/download/v1.3.1/WZBC-Launcher-win-x64-v1.3.1.zip', 'https://github.com/Dr-jesper/WZBC-Launcher/releases/tag/v1.3.1']);
    expect([macos.version, macos.download, macos.notes]).toEqual(['v1.3.0', 'https://github.com/Dr-jesper/WZBC-Launcher/releases/download/v1.3.0/WZBC-Launcher-macos-arm64.zip', 'https://github.com/Dr-jesper/WZBC-Launcher/releases/tag/v1.3.0']);
    // 版本号只从登记表来，不在页面里另写一份
    expect(page).not.toMatch(/v1\.\d+\.\d+/);
  });
  it('系统要求、首次放行和没有的平台都写明', () => {
    for (const words of ['Windows 10 / 11 · x64', 'macOS 14.0 (Sonoma) 及以上', 'macOS 版不受影响', '运行游戏还需要 Java', '仍要运行', '系统设置 → 隐私与安全性', '仍要打开', 'Windows ARM64、Intel 芯片的 Mac 和 Linux 暂时没有官方包', '界面图截自 Windows 版']) expect(page, words).toContain(words);
    expect(quarantineCommand).toBe('xattr -dr com.apple.quarantine "/Applications/WZBC-Launcher.app"');
  });
  it('三种账号的准入写清楚，皮肤站的名字没有写错', () => {
    expect(page.match(/data-ok>可以进社团服/g)).toHaveLength(2); expect(page.match(/>不能进社团服/g)).toHaveLength(1);
    expect(page).toContain('WZBC Skin、LittleSkin 和 MUA'); expect(page).not.toMatch(/skin\s*-?nexus/i);
  });
  it('非官方声明、许可和上游署名完整保留', () => {
    for (const words of ['NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.', '非温州商学院官方背书', '不包含游戏本体、账号或整合包', '《PCL 分发有限许可》', 'Apache-2.0', 'https://github.com/Conduit-Club/SHOU-Launcher', 'https://github.com/Moeary', 'https://github.com/PCL-Community/PCL-CE', 'https://github.com/Meloong-Git/PCL', '龙腾猫跃（LTCat）', 'https://ifdian.net/a/LTCat']) expect(page, words).toContain(words);
  });
  it('安装包不放进本站，截图都是压过的小图，也没有带旧版本号的「关于」页', () => {
    const files = walk(resolve(process.cwd(), 'public'));
    expect(files.filter((file) => /\.(exe|zip|dmg|msi|jar)$/i.test(file))).toEqual([]);
    const shots = files.filter((file) => /[\\/]assets[\\/]launcher[\\/]/.test(file));
    expect(shots).toHaveLength(9);
    for (const file of shots) { expect(file).toMatch(/\.webp$/); expect(file).not.toContain('about'); expect(statSync(file).size, file).toBeLessThan(110 * 1024); }
  });
});
