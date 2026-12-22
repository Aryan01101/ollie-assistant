// Fleet signatures (protected core): followers install only bundles signed by the hub's ed25519 key.
import { generateKeyPairSync, sign as edSign, verify as edVerify, createPublicKey, createHash } from 'node:crypto';

export const newKeyPair = () => generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

export const sign = (buf, privatePem) => edSign(null, buf, privatePem).toString('base64');

// Never throws: any bad input is simply "not signed".
export function verify(buf, sigB64, publicPem) {
  try {
    if (typeof sigB64 !== 'string' || typeof publicPem !== 'string' || !publicPem.includes('PUBLIC KEY')) return false;
    const key = createPublicKey(publicPem);
    if (key.asymmetricKeyType !== 'ed25519') return false;
    return edVerify(null, Buffer.from(buf), key, Buffer.from(sigB64, 'base64'));
  } catch { return false; }
}

// Short enough to compare by eye when pairing a follower.
export const fingerprint = (publicPem) => createHash('sha256')
  .update(createPublicKey(publicPem).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16).match(/.{4}/g).join('-');
