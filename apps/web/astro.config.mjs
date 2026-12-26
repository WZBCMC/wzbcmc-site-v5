// 016 定稿：纯静态多页面输出；不使用 SSR/Server Islands/Live Content 等实验特性。
// build.format = "file" 保持与现有四页相同的 campus.html 等根级文件名与相对链接。
import { defineConfig } from 'astro/config';
import { keepScripts } from './scripts/keep-scripts.mjs';

export default defineConfig({
  output: 'static',
  build: { format: 'file' },
  integrations: [keepScripts()],
  // 不写目标的话，压缩时会把 -webkit-backdrop-filter 当成多余的删掉，Safari 18 以前就没有磨砂玻璃
  vite: { build: { cssTarget: ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4'] } }
});
