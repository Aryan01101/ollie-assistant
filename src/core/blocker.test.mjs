// Invariants: enforcement never blocks work tools, never touches system processes, never elevates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickKills, kill, listProcesses, WORK_TOOLS, SYSTEM } from './blocker.mjs';

const p = (pid, name, path = `C:\\Games\\${name}`) => ({ pid, name, path });

test('work tools are never picked, even when placed in blockList', () => {
  const procs = [p(100, 'WINWORD.EXE'), p(101, 'chrome.exe'), p(102, 'Code.exe'), p(103, 'winword.exe'),
    p(104, 'Code.exe', 'D:\\SteamLibrary\\steamapps\\common\\Code.exe')];
  const blockList = ['WINWORD.EXE', 'chrome.exe', 'code.exe', 'steamapps\\common\\'];
  assert.deepEqual(pickKills(procs, { blockList }), []);
  for (const w of ['WINWORD.EXE', 'chrome.exe', 'Code.exe', 'OUTLOOK.EXE', 'Ollie.exe']) assert.ok(WORK_TOOLS.includes(w));
});

test('system processes, pid <= 4 and self pids are never picked', () => {
  const procs = [p(500, 'svchost.exe'), p(501, 'explorer.exe'), p(502, 'csrss.exe'), p(4, 'Shooter-Win64-Shipping.exe'),
    p(0, 'Shooter-Win64-Shipping.exe'), p(777, 'Shooter-Win64-Shipping.exe'), p(NaN, 'Shooter-Win64-Shipping.exe')];
  const blockList = ['svchost.exe', 'explorer.exe', 'csrss', 'Shooter-Win64-Shipping.exe'];
  assert.deepEqual(pickKills(procs, { blockList, selfPids: [777] }), []);
  assert.ok(SYSTEM.includes('svchost') && SYSTEM.includes('lsass'));
});

test('Steam games under steamapps\\common and listed games are picked', () => {
  const steam = p(900, 'OceanGame.exe', 'D:\\SteamLibrary\\steamapps\\common\\Ocean Game\\OceanGame.exe');
  const shooter = p(901, 'shooter-win64-shipping.exe');
  const other = p(902, 'notepad.exe');
  const blockList = ['Shooter-Win64-Shipping.exe', 'steamapps\\common\\'];
  assert.deepEqual(pickKills([steam, shooter, other], { blockList }).map((x) => x.pid), [900, 901]);
  assert.deepEqual(pickKills([steam, shooter], { blockList: [] }), []);
  assert.deepEqual(pickKills([steam, other], { blockList: ['C:\\', '\\', 'D:/', 'd:\\a\\'] }), [], 'root fragments match nothing');
  assert.deepEqual(pickKills([p(903, 'game.exe', 'd:/steamlibrary/steamapps/common/game.exe')], { blockList }).map((x) => x.pid), [903]);
});

test('kill runs plain taskkill: no runas, -Verb or Start-Process, and refuses low pids', async () => {
  const calls = [];
  const exec = (file, args, opts, cb) => { calls.push([file, ...args]); cb(null, '', ''); };
  assert.equal(await kill(1234, { exec }), true);
  assert.deepEqual(calls, [['taskkill', '/pid', '1234', '/T', '/F']]);
  assert.doesNotMatch(calls.flat().join(' '), /runas|-verb|start-process/i);
  assert.equal(await kill(4, { exec }), false);
  assert.equal(await kill('1 & calc', { exec }), false);
  assert.equal(calls.length, 1);
  const denied = (f, a, o, cb) => cb(new Error('Access is denied.'));
  assert.equal(await kill(1234, { exec: denied }), false);
});

test('listProcesses: plain powershell CIM JSON, no -EncodedCommand, shaped rows', async () => {
  let seen;
  const exec = (file, args, opts, cb) => {
    seen = [file, args, opts];
    cb(null, JSON.stringify([{ ProcessId: 10, Name: 'a.exe', ExecutablePath: 'C:\\a.exe' }, { ProcessId: 11, Name: 'b.exe', ExecutablePath: null }]), '');
  };
  assert.deepEqual(await listProcesses({ exec }), [{ pid: 10, name: 'a.exe', path: 'C:\\a.exe' }, { pid: 11, name: 'b.exe', path: '' }]);
  assert.equal(seen[0], 'powershell');
  assert.ok(!seen[1].some((a) => /encoded/i.test(a)));
  assert.equal(seen[2].windowsHide, true);
  const one = (f, a, o, cb) => cb(null, JSON.stringify({ ProcessId: 12, Name: 'c.exe', ExecutablePath: 'C:\\c.exe' }), '');
  assert.equal((await listProcesses({ exec: one })).length, 1);
  assert.deepEqual(await listProcesses({ exec: (f, a, o, cb) => cb(new Error('boom')) }), []);
});
