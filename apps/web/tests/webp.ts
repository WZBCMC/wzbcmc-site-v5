import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

/** 站内地址 → public 里的文件；问号后面的内容指纹不算在文件名里 */
export const publicFile = (url: string): string => resolve(process.cwd(), 'public', url.replace(/^\//, '').replace(/\?.*$/, ''));
export const kilobytes = (...urls: string[]): number => urls.reduce((sum, url) => sum + statSync(publicFile(url)).size / 1024, 0);

/** 直接从文件头读 WebP 的宽高，用来核对登记表里写的尺寸 */
export function webpSize(url: string): [width: number, height: number] {
  const data = readFileSync(publicFile(url)), kind = data.toString('latin1', 12, 16);
  if (data.toString('latin1', 0, 4) !== 'RIFF' || data.toString('latin1', 8, 12) !== 'WEBP') throw new Error(`${url} 不是 WebP`);
  if (kind === 'VP8X') return [1 + data.readUIntLE(24, 3), 1 + data.readUIntLE(27, 3)];
  if (kind === 'VP8L') { const bits = data.readUInt32LE(21); return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)]; }
  return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
}
