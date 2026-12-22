import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listSessions } from './sessions.mjs';

test('listSessions: title and cwd from transcripts, filter, huge files skipped, missing root is empty', () => {
  const root = mkdtempSync(join(tmpdir(), 'sessions-'));
  mkdirSync(join(root, 'p'));
  const line = (o) => JSON.stringify(o) + '\n';
  writeFileSync(join(root, 'p', 'a1.jsonl'), line({ cwd: 'C:\\projects\\demo' }) + line({ type: 'ai-title', aiTitle: 'Sales report Q3' }));
  writeFileSync(join(root, 'p', 'big.jsonl'), line({ cwd: 'C:\\x' }));
  truncateSync(join(root, 'p', 'big.jsonl'), 21 * 1024 * 1024);
  const all = listSessions('', 10, root);
  assert.deepEqual(all.map((s) => [s.id, s.title, s.cwd]), [['a1', 'Sales report Q3', 'C:\\projects\\demo']]);
  assert.equal(listSessions('nothing', 10, root).length, 0);
  assert.deepEqual(listSessions('', 10, join(root, 'missing')), []);
});
