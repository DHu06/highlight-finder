import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { basename, extname } from 'node:path';
import { readOwnKills } from '../core/killfeed.ts';
import { loadLabels, parseClipLabels, saveLabels } from './store.ts';

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
};
const MAX_BODY = 100_000;

async function readJson(request: IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY) throw new Error('Too much data');
  }
  return JSON.parse(body);
}

/** Sends a video, or the part of it the browser asked for, which is what makes seeking work. */
function sendVideo(request: IncomingMessage, response: ServerResponse, file: string): void {
  const { size } = statSync(file);
  const headers = {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
  };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) {
    response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    return;
  }
  response.writeHead(range ? 206 : 200, {
    ...headers,
    'Content-Length': end - start + 1,
    ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
  });
  const stream = createReadStream(file, { start, end });
  stream.on('error', () => response.destroy());
  // The browser drops requests all the time while seeking.
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

export function createLabelServer(files: string[], labelsFile: string, readKills = readOwnKills): Server {
  const page = readFileSync(new URL('./page.html', import.meta.url));
  const names = files.map((file) => basename(file));
  const kills = new Map<number, Promise<number[]>>();

  /** Reads each clip once. A failed read is forgotten, so opening the clip again retries it. */
  function killsIn(index: number): Promise<number[]> {
    let reading = kills.get(index);
    if (!reading) {
      reading = readKills(files[index]!);
      reading.catch(() => kills.delete(index));
      kills.set(index, reading);
    }
    return reading;
  }

  return createServer(async (request, response) => {
    const sendJson = (status: number, value: unknown) =>
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    try {
      // Other websites open in the browser must not be able to read clips or change labels.
      const host = (request.headers.host ?? '').replace(/:\d+$/, '');
      const origin = request.headers.origin;
      if (!['localhost', '127.0.0.1'].includes(host) || (origin && origin !== `http://${request.headers.host}`)) {
        sendJson(403, { error: 'Forbidden' });
        return;
      }
      const { pathname } = new URL(request.url ?? '/', 'http://localhost');
      const [, kind, id] = /^\/(video|labels|kills)\/(\d+)$/.exec(pathname) ?? [];
      const index = Number(id);

      if (request.method === 'GET' && pathname === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
      } else if (request.method === 'GET' && pathname === '/clips') {
        const labels = loadLabels(labelsFile);
        sendJson(200, names.map((name) => ({ name, ...(labels[name] ?? { done: false, highlights: [] }) })));
      } else if (request.method === 'GET' && kind === 'video' && files[index]) {
        sendVideo(request, response, files[index]);
      } else if (request.method === 'GET' && kind === 'kills' && files[index]) {
        sendJson(200, await killsIn(index));
      } else if (request.method === 'PUT' && kind === 'labels' && names[index]) {
        const clip = parseClipLabels(await readJson(request));
        // Read again right before saving, with nothing in between, so no save is lost.
        saveLabels(labelsFile, { ...loadLabels(labelsFile), [names[index]]: clip });
        sendJson(200, clip);
      } else {
        sendJson(404, { error: 'Not found' });
      }
    } catch (error) {
      if (response.headersSent) response.destroy();
      else sendJson(400, { error: (error as Error).message });
    }
  });
}
