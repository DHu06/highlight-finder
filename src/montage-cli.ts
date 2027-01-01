import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { analyzeAll, listVideos } from './core/analyze.ts';
import { makeMontage } from './core/montage.ts';
import { pickBest } from './core/pick.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    top: { type: 'string', default: '5' },
    tall: { type: 'boolean', default: false },
    music: { type: 'string' },
    output: { type: 'string', default: 'montage.mp4' },
  },
});

const top = Number(values.top);
if (positionals.length === 0 || !Number.isInteger(top) || top < 1) {
  console.error('Usage: npm run montage -- <video or folder>... [--top 5] [--tall] [--music song.mp3] [--output montage.mp4]');
  process.exit(1);
}
if (existsSync(values.output)) {
  console.error(`${values.output} already exists. Choose another name with --output.`);
  process.exit(1);
}

const results = await analyzeAll(listVideos(positionals));
for (const result of results) {
  if ('error' in result) console.error(`Skipped ${basename(result.file)}: ${result.error}`);
}
const parts = pickBest(results, top);
if (parts.length === 0) {
  console.error('No kills found, so there is nothing to put in a montage.');
  process.exit(1);
}
for (const { file, start, end, reasons } of parts) {
  console.log(`${basename(file)}  ${start.toFixed(1)}-${end.toFixed(1)}s  ${reasons.join('; ')}`);
}
await makeMontage(parts, values.output, { shape: values.tall ? 'tall' : 'wide', music: values.music });
console.log(`\nSaved ${values.output}`);
