import { statSync } from 'node:fs';
import { extname } from 'node:path';

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
};

export const isVideo = (file: string) => extname(file).toLowerCase() in TYPES;

/**
 * Works out which part of a video a player asked for, which is what makes seeking work.
 * `bytes` is missing when the request lies past the end of the file.
 */
export function videoPart(file: string, rangeHeader: string | null | undefined) {
  const { size } = statSync(file);
  const range = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader ?? '');
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  const headers: Record<string, string> = {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
  };
  if (start > end) return { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } };
  headers['Content-Length'] = String(end - start + 1);
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return { status: range ? 206 : 200, headers, bytes: { start, end } };
}
