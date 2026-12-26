'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { pipeline } = require('node:stream/promises');
const { asset } = require('../maps/paths.cjs');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.wasm': 'application/wasm',
  '.ci': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};
// 校外申请的私密链接，和两份 nginx 配置一致：只认这两个精确地址，不缓存、不带 Referer、不收录
const receipt = new Set(['/invite-result', '/invite-result.html']);
const forbidden =
  /(^|\/)\.|players\.json|playerheads|\.(php|phtml|phar|sql|env|log|bak|pem|key)(\.gz)?(\/|$)/i;
// 点开头的路径一律不给，只有网站根目录下的 .well-known/ 是公开的；它里面的文件照样过一遍同一条规则
const blocked = (name) =>
  forbidden.test(name.replace(/^\/?\.well-known\/(?=.)/, ''));
// 没有扩展名的文件，按约定的类型给
const named = {
  '/.well-known/api-catalog':
    'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
};

// Ignore unsupported units and multipart ranges. Reject unsatisfiable single byte ranges.
function rangeOf(header, size) {
  if (!header || !/^bytes=/i.test(header) || header.includes(',')) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!size || !match || (!match[1] && !match[2])) return false;
  const a = Number(match[1]),
    b = Number(match[2]);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return false;
  const start = match[1] ? a : Math.max(0, size - b);
  const end = match[1] && match[2] ? Math.min(b, size - 1) : size - 1;
  return start <= end ? { start, end } : false;
}

async function locate(root, name) {
  let file;
  try {
    file = await fs.promises.realpath(path.resolve(root, '.' + name));
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
  const relative = path.relative(root, file);
  if (
    path.isAbsolute(relative) ||
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    blocked(relative.split(path.sep).join('/'))
  )
    throw Error('invalid file');
  return { file, stat: await fs.promises.stat(file) };
}

async function serve(root, req, res, maps) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader(
    'Content-Security-Policy',
    "object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'none'",
  );
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (
    !p.startsWith('/') ||
    p.includes('//') ||
    /[\\:\x00-\x1f\x7f]/.test(p) ||
    blocked(p)
  ) {
    return res.writeHead(404).end();
  }
  const campus = p.startsWith('/campus-maps/');
  const data =
    campus && !/^[/]campus-maps[/](?:2d|3d)(?:[/](?:index[.]html)?)?$/.test(p);
  if (campus) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  let url = p;
  if (receipt.has(p)) {
    url = '/invite-result.html';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  if (data) {
    const rel = p.slice('/campus-maps/'.length);
    if (!asset.test(rel)) return res.writeHead(404).end();
    if (maps) {
      root = maps;
      url = '/' + rel;
    }
  }
  if (p.startsWith('/api/')) {
    res.writeHead(503, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    return res.end(
      req.method === 'HEAD'
        ? undefined
        : '{"error":"demo_static","message":"Static preview"}',
    );
  }
  const name = url.endsWith('/') ? url + 'index.html' : url;
  let resource = await locate(root, name);
  if (resource?.stat.isDirectory() && !p.endsWith('/')) {
    return res
      .writeHead(308, {
        Location: p.split('/').map(encodeURIComponent).join('/') + '/',
      })
      .end();
  }
  let coding;
  if (data) {
    res.setHeader('Vary', 'Accept-Encoding');
    if (resource?.stat.isFile() && !req.headers.range) {
      const prefs = new Map(
        (req.headers['accept-encoding'] || '')
          .toLowerCase()
          .split(',')
          .map((item) => {
            const [key, q] = item.trim().split(/\s*;\s*q\s*=\s*/);
            const value = q === undefined ? 1 : Number(q);
            return [key, value >= 0 && value <= 1 ? value : 0];
          }),
      );
      const quality = (key) => prefs.get(key) ?? prefs.get('*') ?? 0;
      for (const key of ['br', 'gzip'].sort(
        (a, b) => quality(b) - quality(a),
      )) {
        if (!/\.(?:json|ci|bin)$/.test(name)) break;
        if (!quality(key) || quality(key) < (prefs.get('identity') ?? 0))
          continue;
        const alt = await locate(root, name + (key === 'br' ? '.br' : '.gz'));
        if (alt?.stat.isFile()) {
          resource = alt;
          coding = key;
          break;
        }
      }
      if (!coding && (prefs.get('identity') ?? prefs.get('*')) === 0)
        return res.writeHead(406).end();
    }
  } else if (!resource) {
    resource = await locate(root, name + '.gz');
    coding = 'gzip';
  }
  let status = 200;
  let type =
    named[name] ||
    types[path.extname(name).toLowerCase()] ||
    'application/octet-stream';
  if (!resource?.stat.isFile()) {
    if (data) return res.writeHead(404).end();
    status = 404;
    resource = await locate(root, '/404.html');
    if (!resource?.stat.isFile()) return res.writeHead(404).end();
    type = types['.html'];
  } else if (coding) {
    res.setHeader('Content-Encoding', coding);
  }

  if (campus && status === 200) {
    const version = new URL(req.url, 'http://localhost').searchParams.get('v');
    if (
      data &&
      !p.startsWith('/campus-maps/oblique/') &&
      !/[/](manifest|map-meta|landmarks|materials|routes)[.]json$/.test(name) &&
      (/^[0-9]+-v[0-9]+$/.test(version) || /-[0-9a-f]{20}[.]ci$/.test(name))
    ) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    const etag =
      'W/"' +
      resource.stat.size +
      '-' +
      resource.stat.mtimeMs +
      '-' +
      (coding || 'raw') +
      '"';
    res.setHeader('ETag', etag);
    if (
      req.headers['if-none-match']
        ?.split(',')
        .some((t) => t.trim() === etag || t.trim() === '*')
    )
      return res.writeHead(304).end();
  }
  const size = resource.stat.size;
  if (!Number.isSafeInteger(size)) throw Error('invalid size');
  const ranged = status === 200 && !coding;
  if (ranged) res.setHeader('Accept-Ranges', 'bytes');
  // A weak validator cannot authorize If-Range.
  const part =
    ranged && req.method === 'GET' && !req.headers['if-range']
      ? rangeOf(req.headers.range, size)
      : null;
  if (part === false)
    return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
  if (part) {
    status = 206;
    res.setHeader(
      'Content-Range',
      'bytes ' + part.start + '-' + part.end + '/' + size,
    );
  }
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': part ? part.end - part.start + 1 : size,
  });
  if (req.method === 'HEAD' || !size) return res.end();
  await pipeline(fs.createReadStream(resource.file, part || {}), res);
}

function createPreview(directory, mount) {
  const maps = mount && fs.realpathSync(mount);
  if (maps && !fs.statSync(path.join(maps, 'manifest.json')).isFile())
    throw Error('Expected campus manifest');
  const root = fs.realpathSync(directory);
  if (!fs.existsSync(path.join(root, 'index.html')))
    throw Error('Pass the built wwwroot directory and optional port');
  return http.createServer((req, res) => {
    serve(root, req, res, maps).catch(() => {
      if (res.headersSent || res.destroyed) res.destroy();
      else res.writeHead(404).end();
    });
  });
}

module.exports = { createPreview, rangeOf };
if (require.main === module) {
  const i = process.argv.indexOf('--maps');
  if (i >= 0 && !process.argv[i + 1]) throw Error('Missing --maps directory');
  const mount = i >= 0 ? process.argv.splice(i, 2)[1] : undefined;
  const server = createPreview(process.argv[2] || 'apps/web/dist', mount);
  server.listen(Number(process.argv[3] || 8783), '127.0.0.1', () =>
    console.log('Demo 01: http://127.0.0.1:' + server.address().port + '/'),
  );
}
