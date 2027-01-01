import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { analyzeAll, listVideos } from './core/analyze.ts';
import { compare } from './core/score.ts';
import { DEFAULT_LABELS_FILE, loadLabels, type Range } from './label/store.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { labels: { type: 'string', default: DEFAULT_LABELS_FILE } },
});

if (positionals.length === 0) {
  console.error('Usage: npm run score -- <video or folder>... [--labels labels.json]');
  process.exit(1);
}

const labels = loadLabels(values.labels);
const files = listVideos(positionals).filter((file) => labels[basename(file)]?.done);
if (files.length === 0) {
  console.error('No finished clips to score. Mark some first with: npm run label -- <folder>');
  process.exit(1);
}

const clips = [];
for (const result of await analyzeAll(files)) {
  const name = basename(result.file);
  if ('error' in result) {
    console.log(`${name}\n  ERROR ${result.error}\n`);
    process.exitCode = 1;
  } else {
    clips.push({ name, marked: labels[name]!.highlights, picks: result.highlights });
  }
}

const show = ({ start, end }: Range) => `${start.toFixed(1)}-${end.toFixed(1)}s`;
const percent = (part: number, whole: number) =>
  whole ? `${Math.round((100 * part) / whole)}%` : 'n/a';

for (const { name, marked, picks } of clips) {
  const { missed, wrong } = compare(marked, picks);
  if (missed.length + wrong.length === 0) continue;
  console.log(name);
  for (const range of missed) console.log(`  missed  ${show(range)}`);
  for (const pick of wrong) {
    console.log(`  wrong   ${show(pick)}  score ${pick.score.toFixed(2)}  ${pick.reasons.join('; ')}`);
  }
}

const markedCount = clips.reduce((sum, clip) => sum + clip.marked.length, 0);
console.log(`\n${clips.length} finished clip(s), ${markedCount} marked highlight(s)\n`);
console.log('Picks kept     Caught           Right picks');
for (const [label, minimum] of [['all', 0], ['score 0.3+', 0.3], ['score 0.5+', 0.5]] as const) {
  let caught = 0;
  let kept = 0;
  for (const { marked, picks } of clips) {
    const strong = picks.filter((pick) => pick.score >= minimum);
    caught += compare(marked, strong).caught.length;
    kept += strong.length;
  }
  const caughtText = `${caught}/${markedCount} (${percent(caught, markedCount)})`;
  console.log(`${label.padEnd(15)}${caughtText.padEnd(17)}${caught}/${kept} (${percent(caught, kept)})`);
}
if (markedCount < 30) console.log('\nFew highlights marked so far, so treat these numbers as rough.');
