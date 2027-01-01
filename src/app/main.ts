import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell, utilityProcess } from 'electron';
import { createReadStream } from 'node:fs';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { listVideos } from '../core/analyze.ts';
import { makeMontage, sameFile, type Shape } from '../core/montage.ts';
import { isVideo, videoPart } from '../core/video.ts';
import type { Analyzed, Cut, Exported, Recording, Review } from './api.ts';
import { exportCut } from './export.ts';
import { Reviews } from './reviews.ts';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

/** Every recording opened so far. The window only ever sees the index, never a path it could change. */
const recordings: string[] = [];
const exported = new Set<string>();
let music: string | undefined;

/** Turns what the window asked for into a part of a real recording. */
function checkCut({ id, start, end }: Cut) {
  const file = recordings[id];
  if (!file || !(start >= 0 && end > start && Number.isFinite(end))) throw new Error('Invalid clip');
  return { file, start, end };
}

// The window plays videos from recording://video/<index>, so it needs no access to the disk.
protocol.registerSchemesAsPrivileged([
  { scheme: 'recording', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);

function playVideo(request: Request): Response {
  const file = recordings[Number(new URL(request.url).pathname.slice(1))];
  if (!file) return new Response('Not found', { status: 404 });
  const { status, headers, bytes } = videoPart(file, request.headers.get('range'));
  const body = bytes ? (Readable.toWeb(createReadStream(file, bytes)) as ReadableStream) : null;
  return new Response(body, { status, headers });
}

async function start() {
  Menu.setApplicationMenu(null);
  protocol.handle('recording', playVideo);

  const reviews = new Reviews(join(app.getPath('userData'), 'reviews.json'));
  app.on('will-quit', () => reviews.flush());

  const analyzer = utilityProcess.fork(path('./analyzer.ts'));
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 560,
    title: 'Highlight Finder',
    backgroundColor: '#262626',
    webPreferences: { preload: path('./preload.cjs') },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  const send = (channel: string, value: unknown) => {
    if (!window.isDestroyed()) window.webContents.send(channel, value);
  };

  const waiting = new Set<number>();
  analyzer.on('message', (result: Analyzed) => {
    if (!('progress' in result)) waiting.delete(result.id);
    send('analyzed', result);
  });
  analyzer.on('exit', () => {
    for (const id of waiting) send('analyzed', { id, error: 'Reading stopped unexpectedly. Restart the app to try again.' });
  });

  function openRecordings(paths: string[]): Recording[] {
    const added = listVideos(paths)
      .filter((file) => isVideo(file) && !recordings.includes(file))
      .map((file) => ({ id: recordings.push(file) - 1, name: basename(file), file, review: reviews.get(file) }));
    const unread = added.filter(({ review }) => !review);
    for (const { id } of unread) waiting.add(id);
    if (unread.length) analyzer.postMessage(unread.map(({ id, file }) => ({ id, file })));
    return added.map(({ id, name, review }) => ({ id, name, review }));
  }

  ipcMain.handle('initial', () => {
    const paths = process.argv.slice(app.isPackaged ? 1 : 2).filter((argument) => !argument.startsWith('-'));
    return openRecordings(paths);
  });

  ipcMain.handle('choose', async (_event, kind: unknown) => {
    const { filePaths } = await dialog.showOpenDialog(window, kind === 'folder'
      ? { properties: ['openDirectory'] }
      : {
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'Videos', extensions: ['mp4', 'mkv', 'mov'] }],
        });
    return openRecordings(filePaths);
  });

  ipcMain.handle('drop', (_event, paths: string[]) => openRecordings(paths.filter(Boolean)));

  ipcMain.on('review', (_event, id: number, review: Review) => {
    const file = recordings[id];
    // The recording may have been moved or deleted since it was opened.
    try { if (file) reviews.set(file, review); } catch { /* Then there is nothing to remember. */ }
  });

  ipcMain.handle('export', async (_event, cuts: Cut[]): Promise<Exported | null> => {
    const { filePaths: [folder] } = await dialog.showOpenDialog(window, {
      title: 'Where should the clips go?',
      buttonLabel: 'Save clips here',
      defaultPath: app.getPath('videos'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (!folder) return null;
    const result: Exported = { files: [], errors: [] };
    for (const [i, cut] of cuts.entries()) {
      const source = recordings[cut.id];
      try {
        const { file: recording, start, end } = checkCut(cut);
        const file = await exportCut(recording, start, end, folder);
        exported.add(file);
        result.files.push(file);
      } catch (error) {
        result.errors.push(`${source ? basename(source) : 'Clip'}: ${(error as Error).message}`);
      }
      send('export-progress', i + 1);
    }
    return result;
  });

  ipcMain.handle('music', async () => {
    const { filePaths: [file] } = await dialog.showOpenDialog(window, {
      title: 'Choose music for the montage',
      properties: ['openFile'],
      filters: [{ name: 'Music', extensions: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'] }],
    });
    if (!file) return null;
    music = file;
    return basename(file);
  });

  ipcMain.handle('montage', async (_event, cuts: Cut[], look: { shape: Shape; music: boolean }): Promise<Exported | null> => {
    const parts = cuts.map(checkCut);
    const { filePath } = await dialog.showSaveDialog(window, {
      title: 'Where should the montage go?',
      defaultPath: join(app.getPath('videos'), 'Montage.mp4'),
      filters: [{ name: 'Video', extensions: ['mp4'] }],
    });
    if (!filePath) return null;
    if (recordings.some((file) => sameFile(file, filePath))) {
      throw new Error('That would replace one of your recordings. Choose another name.');
    }
    await makeMontage(parts, filePath, {
      shape: look.shape === 'tall' ? 'tall' : 'wide',
      music: look.music ? music : undefined,
      onProgress: (done) => send('export-progress', done),
    });
    exported.add(filePath);
    return { files: [filePath], errors: [] };
  });

  ipcMain.handle('reveal', (_event, file: string) => {
    if (exported.has(file)) shell.showItemInFolder(file);
  });

  app.on('window-all-closed', () => app.quit());
  await window.loadFile(path('../../dist/index.html'));
}

void app.whenReady().then(start);
