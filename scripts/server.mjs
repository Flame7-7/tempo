import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.TEMPO_PORT || 4173);
const host = '127.0.0.1';
const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.webm', 'video/webm'],
]);

async function serve(request, response) {
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/') {
      response.writeHead(302, { Location: '/test-pages/' }).end();
      return;
    }
    const match = /^\/(test-pages|demo)(?:\/|$)/.exec(pathname);
    if (!match) {
      response.writeHead(404).end();
      return;
    }
    const directory = resolve(root, match[1]);
    const file = resolve(root, '.' + pathname + (pathname.endsWith('/') || pathname === '/' + match[1] ? '/index.html' : ''));
    if (!file.startsWith(directory + sep)) {
      response.writeHead(404).end();
      return;
    }
    const info = await stat(file);
    const type = mime.get(file.slice(file.lastIndexOf('.')));
    if (!info.isFile() || !type) {
      response.writeHead(404).end();
      return;
    }
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    if (range && (start > end || start >= info.size)) {
      response.writeHead(416, { 'Content-Range': 'bytes */' + info.size }).end();
      return;
    }
    if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + info.size;
    headers['Content-Length'] = String(end - start + 1);
    response.writeHead(range ? 206 : 200, headers);
    if (request.method === 'HEAD' || info.size === 0) response.end();
    else createReadStream(file, { start, end }).on('error', () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
}

export function createFixtureServer() {
  return createServer(serve);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  createFixtureServer().listen(port, host, () => console.log('Tempo test pages at http://' + host + ':' + port + '/test-pages/'));
}
