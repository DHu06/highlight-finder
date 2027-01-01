import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { compare } from '../src/core/score.ts';
import { createLabelServer } from '../src/label/server.ts';
import { loadLabels, parseClipLabels } from '../src/label/store.ts';

const range = (start: number, end: number) => ({ start, end });

test('a pick around a short highlight catches it', () => {
  const result = compare([range(10, 12)], [range(5, 15)]);
  assert.deepEqual([result.caught.length, result.missed.length, result.wrong.length], [1, 0, 0]);
});

test('touching or barely overlapping is not a match', () => {
  const result = compare([range(10, 20)], [range(0, 10), range(18, 30)]);
  assert.deepEqual([result.caught.length, result.missed.length, result.wrong.length], [0, 1, 2]);
});

test('one huge pick catches only one highlight', () => {
  const result = compare([range(10, 15), range(40, 45)], [range(0, 60)]);
  assert.deepEqual([result.caught.length, result.missed.length, result.wrong.length], [1, 1, 0]);
});

test('clips with nothing marked or nothing picked are handled', () => {
  assert.equal(compare([], [range(0, 5)]).wrong.length, 1);
  assert.equal(compare([range(0, 5)], []).missed.length, 1);
});

test('labels are checked and sorted', () => {
  const clip = parseClipLabels({ done: true, highlights: [range(9, 10), range(1, 2)], extra: 1 });
  assert.deepEqual(clip, { done: true, highlights: [range(1, 2), range(9, 10)] });
  for (const bad of [null, {}, { done: true, highlights: [range(5, 5)] }, { done: true, highlights: [{ start: '1', end: 2 }] }, { done: true, highlights: [null] }]) {
    assert.throws(() => parseClipLabels(bad));
  }
});

async function startServer(t: TestContext, readKills?: (file: string) => Promise<number[]>) {
  const folder = mkdtempSync(join(tmpdir(), 'label-'));
  const video = join(folder, 'a.mp4');
  writeFileSync(video, '0123456789');
  const labels = join(folder, 'labels.json');
  const server = createLabelServer([video], labels, readKills);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true });
  });
  return { url: `http://localhost:${(server.address() as AddressInfo).port}`, labels };
}

test('saves labels and gives them back', async (t) => {
  const { url, labels } = await startServer(t);
  const clip = { done: true, highlights: [range(1, 2)] };
  const saved = await fetch(`${url}/labels/0`, { method: 'PUT', body: JSON.stringify(clip) });
  assert.equal(saved.status, 200);
  assert.deepEqual(loadLabels(labels), { 'a.mp4': clip });
  assert.deepEqual(await (await fetch(`${url}/clips`)).json(), [{ name: 'a.mp4', ...clip }]);
});

test('rejects bad labels without touching saved ones', async (t) => {
  const { url, labels } = await startServer(t);
  writeFileSync(labels, '{"b.mp4":{"done":true,"highlights":[]}}');
  const before = readFileSync(labels, 'utf8');
  for (const body of ['nope', '{"done":true}']) {
    assert.equal((await fetch(`${url}/labels/0`, { method: 'PUT', body })).status, 400);
  }
  assert.equal((await fetch(`${url}/labels/7`, { method: 'PUT', body: '{}' })).status, 404);
  assert.equal(readFileSync(labels, 'utf8'), before);
});

test('sends the part of a video that was asked for', async (t) => {
  const { url } = await startServer(t);
  const get = (header: string) => fetch(`${url}/video/0`, { headers: { Range: header } });
  const part = await get('bytes=2-4');
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(await part.text(), '234');
  assert.equal(await (await get('bytes=7-')).text(), '789');
  assert.equal((await get('bytes=10-')).status, 416);
  assert.equal(await (await fetch(`${url}/video/0`)).text(), '0123456789');
});

test('reads the kills in a clip once, and tries again after a failure', async (t) => {
  let reads = 0;
  const { url } = await startServer(t, async () => {
    if (++reads === 1) throw new Error('No luck');
    return [4.8, 9.2];
  });
  const failed = await fetch(`${url}/kills/0`);
  assert.equal(failed.status, 400);
  assert.deepEqual(await failed.json(), { error: 'No luck' });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await fetch(`${url}/kills/0`)).json(), [4.8, 9.2]);
  }
  assert.equal(reads, 2);
  assert.equal((await fetch(`${url}/kills/7`)).status, 404);
});

test('refuses requests from other sites', async (t) => {
  const { url } = await startServer(t);
  const status = (headers: Record<string, string>) =>
    new Promise((done, fail) => {
      request(`${url}/clips`, { headers }, (response) => {
        response.resume();
        done(response.statusCode);
      }).on('error', fail).end();
    });
  assert.equal(await status({ Origin: 'https://example.com' }), 403);
  assert.equal(await status({ Host: 'example.com' }), 403);
  assert.equal(await status({}), 200);
});
