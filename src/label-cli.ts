import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { listVideos } from './core/analyze.ts';
import { createLabelServer } from './label/server.ts';
import { DEFAULT_LABELS_FILE, loadLabels } from './label/store.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    labels: { type: 'string', default: DEFAULT_LABELS_FILE },
    port: { type: 'string', default: '4321' },
  },
});

const files = positionals.length ? listVideos(positionals) : [];
if (files.length === 0) {
  console.error('Usage: npm run label -- <video or folder>... [--labels labels.json] [--port 4321]');
  process.exit(1);
}
if (new Set(files.map((file) => basename(file))).size < files.length) {
  console.error('Two videos have the same file name. Labels are saved by name, so rename one first.');
  process.exit(1);
}

const labelsFile = resolve(values.labels);
loadLabels(labelsFile); // Fail now, not on the first save, if the file is damaged.

const server = createLabelServer(files, labelsFile);
server.on('error', (error) => {
  console.error(`Could not start: ${error.message}`);
  process.exit(1);
});
server.listen(Number(values.port), '127.0.0.1', () => {
  console.log(`${files.length} clip(s) ready at http://localhost:${values.port}`);
  console.log(`Saving to ${labelsFile}\nPress Ctrl+C to stop.`);
});
