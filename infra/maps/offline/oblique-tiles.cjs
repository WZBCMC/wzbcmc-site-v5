'use strict';
const assert = require('node:assert/strict');
const {
  width: fullWidth,
  height: fullHeight,
  tileSize,
  levels,
  skies,
} = require('./projection.cjs');

const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const srgb = (c) =>
  Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));

// Each texel integrates its exact footprint in L3. Never feed a quantized
// mip (or a decoded WebP) back into the filter.
function reduce(src, width, factor) {
  const height = src.length / (4 * width);
  assert(width % factor === 0 && height % factor === 0);
  if (factor === 1) return src;
  const dst = Buffer.alloc(src.length / (factor * factor));
  let j = 0;
  for (let y = 0; y < height; y += factor) {
    for (let x = 0; x < width; x += factor) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let dy = 0; dy < factor; dy++) {
        let i = 4 * ((y + dy) * width + x);
        for (let dx = 0; dx < factor; dx++, i += 4) {
          const alpha = src[i + 3];
          r += linear[src[i]] * alpha;
          g += linear[src[i + 1]] * alpha;
          b += linear[src[i + 2]] * alpha;
          a += alpha;
        }
      }
      if (a) {
        dst[j] = srgb(r / a);
        dst[j + 1] = srgb(g / a);
        dst[j + 2] = srgb(b / a);
        dst[j + 3] = Math.round(a / (factor * factor));
      }
      j += 4;
    }
  }
  return dst;
}

function bounds(pixels, width) {
  let left = width,
    top = Infinity,
    right = 0,
    bottom = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    const x = (i / 4) % width,
      y = Math.floor(i / 4 / width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1);
    bottom = Math.max(bottom, y + 1);
  }
  return right ? [left, top, right, bottom] : null;
}

// A partial edge tile still occupies a full WebP. Copy only the valid
// rectangle in either direction so the next scanline can never wrap into it.
function transfer(frame, width, x, y, side, data, write) {
  const rows = Math.min(side, frame.length / (4 * width) - y * side);
  const bytes = 4 * Math.min(side, width - x * side);
  for (let j = 0; j < rows; j++) {
    const start = 4 * ((y * side + j) * width + x * side);
    const row = 4 * j * side;
    if (write) data.copy(frame, start, row, row + bytes);
    else frame.copy(data, row, start, start + bytes);
  }
}
function slice(frame, width, x, y, side = tileSize) {
  const data = Buffer.alloc(side * side * 4);
  transfer(frame, width, x, y, side, data, false);
  return data;
}
function stitch(data, frame, width, x, y, side = tileSize) {
  transfer(frame, width, x, y, side, data, true);
}
async function webp(sharp, pixels, level) {
  const width = level < 0 ? fullWidth / 16 : tileSize;
  const height = level < 0 ? fullHeight / 16 : tileSize;
  const pic = (options) =>
    sharp(pixels, { raw: { width, height, channels: 4 } })
      .webp({ alphaQuality: 100, smartSubsample: true, ...options })
      .toBuffer();
  if (level === 3) {
    const [lossy, lossless] = await Promise.all([
      pic({ quality: 90 }),
      pic({ lossless: true }),
    ]);
    return lossless.length < lossy.length ? lossless : lossy;
  }
  if (level >= 0) return pic({ quality: 82 });
  for (let quality = 82; quality >= 2; quality -= 4) {
    const buf = await pic({ quality });
    if (buf.length <= 60000) return buf;
  }
  throw Error('Oblique thumb exceeds 60 KB');
}
async function encode(images, hit, meta, emit) {
  const { sharp } = require('./base.cjs');
  const layers = {};
  meta.content = bounds(images[0], fullWidth);
  for (const [i, sky] of skies.entries()) {
    const src = images[i],
      prefix = 'oblique/' + sky + '/';
    for (let k = 3; k < src.length; k += 4)
      if (src[k] !== images[0][k]) throw Error(sky + ' alpha mismatch at ' + k);
    const thumb = await webp(sharp, reduce(src, fullWidth, 16), -1);
    const tiles = [];
    layers[sky] = {
      thumb: { file: emit(prefix + 'thumb.webp', thumb), bytes: thumb.length },
      tiles,
    };
    for (const {
      level,
      scale,
      size: [width, height],
    } of levels) {
      const frame = reduce(src, fullWidth, 1 / scale);
      const rejoined = Buffer.alloc(frame.length);
      for (let y = 0; y < Math.ceil(height / tileSize); y++) {
        const row = [];
        for (let x = 0; x < Math.ceil(width / tileSize); x++) {
          const data = slice(frame, width, x, y);
          if (!bounds(data, tileSize)) continue;
          stitch(data, rejoined, width, x, y);
          const file = prefix + level + '/' + x + '_' + y + '.webp';
          row.push(
            webp(sharp, data, level).then((buf) => ({
              level,
              x,
              y,
              file: emit(file, buf),
              bytes: buf.length,
            })),
          );
        }
        tiles.push(...(await Promise.all(row)));
      }
      assert(frame.equals(rejoined), 'Non-identical raw tile mosaic at ' + sky + '/' + level);
    }
    console.log('oblique', sky, tiles.length, 'tiles, pre-encode mosaic OK');
  }
  const [width, height] = meta.hit.size;
  emit(
    meta.hit.file,
    await sharp(hit, { raw: { width, height, channels: 1 } })
      .toColourspace('b-w')
      .png()
      .toBuffer(),
  );
  return layers;
}
module.exports = { reduce, bounds, slice, stitch, encode };
