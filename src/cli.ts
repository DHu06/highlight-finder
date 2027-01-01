import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { analyzeAll, listVideos } from './core/analyze.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { json: { type: 'boolean', default: false } },
});

if (positionals.length === 0) {
  console.error('Usage: npm run detect -- <video or folder>... [--json]');
  process.exit(1);
}

const files = listVideos(positionals);
const started = performance.now();
const results = await analyzeAll(files);
const seconds = (performance.now() - started) / 1000;
if (results.some((result) => 'error' in result)) process.exitCode = 1;

if (values.json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const result of results) {
    if ('error' in result) {
      console.log(`\n${basename(result.file)}\n  ERROR ${result.error}`);
      continue;
    }
    console.log(`\n${basename(result.file)} (${result.duration.toFixed(0)}s)`);
    if (result.highlights.length === 0) console.log('  no highlights');
    for (const h of result.highlights) {
      console.log(
        `  ${h.start.toFixed(1)}-${h.end.toFixed(1)}s  score ${h.score.toFixed(2)}  [${h.basis}] ${h.reasons.join('; ')}`,
      );
    }
  }
  console.log(`\n${files.length} file(s) in ${seconds.toFixed(1)}s`);
}
