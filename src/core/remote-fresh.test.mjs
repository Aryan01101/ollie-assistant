// The phone app's "Ollie updated · Reload" bar (ui/remote/fresh.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { versionWatch } from '../ui/remote/fresh.js';

test('versionWatch: first stamp is the baseline; a different one shows the bar; failures and blanks stay quiet', async () => {
  const shown = [];
  let next;
  const check = versionWatch(async () => { if (next instanceof Error) throw next; return next; }, (v) => shown.push(v));
  next = new Error('offline'); await check();
  next = { version: '0.1.0+a' }; await check(); await check();
  assert.deepEqual(shown, [], 'the stamp this page loaded with is not an update');
  next = {}; await check();
  next = new Error('PC asleep'); await check();
  assert.deepEqual(shown, []);
  next = { version: '0.1.0+b' }; await check();
  assert.deepEqual(shown, ['0.1.0+b']);
});
