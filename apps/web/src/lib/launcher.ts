/**
 * 启动器页面用的版本、文件和链接。Windows 和 macOS 分开发布，版本号不一定相同，发新版时各改各的。
 * 安装包只放在 GitHub Releases，不放进本站；大小和日期以发布页上的附件为准（2026-12-26 核对）。
 */
export const launcherRepo = 'https://github.com/Dr-jesper/WZBC-Launcher';

export interface LauncherBuild { readonly version: string; readonly date: string; readonly file: string; readonly size: string; readonly download: string; readonly notes: string }
const build = (version: string, date: string, file: string, size: string): LauncherBuild => ({
  version, date, file, size, download: `${launcherRepo}/releases/download/${version}/${file}`, notes: `${launcherRepo}/releases/tag/${version}`
});

export const launcherBuilds = {
  windows: build('v1.3.1', '2026-12-24', 'WZBC-Launcher-win-x64-v1.3.1.zip', '80.9 MiB'),
  macos: build('v1.3.0', '2026-12-22', 'WZBC-Launcher-macos-arm64.zip', '63.3 MiB')
} as const;

/** 从网上下载的应用会带一个隔离标记，macOS 据此拦截；这条命令只去掉这一个应用上的标记 */
export const quarantineCommand = 'xattr -dr com.apple.quarantine "/Applications/WZBC-Launcher.app"';
