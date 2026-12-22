import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { newKeyPair, sign, verify, fingerprint } from './sign.mjs';

const k = newKeyPair();
const msg = Buffer.from('bundle bytes');

test('round trip verifies', () => {
  assert.match(k.publicKey, /BEGIN PUBLIC KEY/);
  assert.match(k.privateKey, /BEGIN PRIVATE KEY/);
  assert.equal(verify(msg, sign(msg, k.privateKey), k.publicKey), true);
});

test('a flipped byte fails', () => {
  const sig = sign(msg, k.privateKey);
  const bad = Buffer.from(msg); bad[0] ^= 1;
  assert.equal(verify(bad, sig, k.publicKey), false);
  const s = Buffer.from(sig, 'base64'); s[3] ^= 1;
  assert.equal(verify(msg, s.toString('base64'), k.publicKey), false);
});

test('a wrong key fails', () => {
  assert.equal(verify(msg, sign(msg, k.privateKey), newKeyPair().publicKey), false);
});

test('garbage gives false without throwing', () => {
  const sig = sign(msg, k.privateKey);
  for (const [b, s, p] of [[msg, 'garbage', k.publicKey], [msg, sig, 'not a pem'], [msg, null, k.publicKey],
    [msg, sig, null], [null, sig, k.publicKey], [msg, sig, k.privateKey], [msg, {}, k.publicKey]]) {
    assert.equal(verify(b, s, p), false);
  }
  // A non-ed25519 public key is never accepted, even for its own signature scheme.
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  assert.equal(verify(msg, sig, rsa.publicKey), false);
});

test('fingerprint is stable, 4 groups of 4 hex', () => {
  assert.match(fingerprint(k.publicKey), /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
  assert.equal(fingerprint(k.publicKey), fingerprint(k.publicKey));
  assert.equal(fingerprint(k.publicKey), fingerprint(k.publicKey.replace(/\n/g, '\r\n'))); // a CRLF copy of hub.pem
  assert.notEqual(fingerprint(k.publicKey), fingerprint(newKeyPair().publicKey));
});
