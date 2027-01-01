import { analyzeAll } from '../core/analyze.ts';
import type { Analyzed } from './api.ts';

/** Runs in its own process, so reading frames never makes the window stutter. */
let queue = Promise.resolve();

process.parentPort.on('message', ({ data }: { data: { id: number; file: string }[] }) => {
  // One batch at a time, because each batch already uses as much of the computer as it should.
  queue = queue.then(async () => {
    const send = (message: Analyzed) => process.parentPort.postMessage(message);
    await analyzeAll(data.map(({ file }) => file), (index, result) => {
      const { id } = data[index]!;
      send('error' in result
        ? { id, error: result.error }
        : { id, duration: result.duration, highlights: result.highlights });
    }, (index, progress) => send({ id: data[index]!.id, progress }));
  });
});
