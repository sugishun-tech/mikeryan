import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bytesToHex, hexToBytes, verifyEvent, verifySchnorr} from '../js/core/crypto.js';

test('Every byte round-trips through both cases of hexadecimal text', () => {
  const bytes = Uint8Array.from({length: 256}, (_, i) => i);
  const text = Buffer.from(bytes).toString('hex');
  assert.equal(bytesToHex(bytes), text);
  assert.deepEqual(hexToBytes(text), bytes);
  assert.deepEqual(hexToBytes(text.toUpperCase()), bytes);
  assert.equal(hexToBytes('').length, 0);
});

test('Different authors verify independently, even across concurrent valid and altered signatures', async () => {
  const {profiles} = JSON.parse(readFileSync(new URL('./fixtures/traffic.json', import.meta.url)));
  assert.ok(new Set(profiles.map(e => e.pubkey)).size >= 40);
  await Promise.all(profiles.map(async (event, i) => {
    // Flip the low or high nibble of different bytes in s without changing the event id.
    const at = 64 + i % 64;
    const digit = (parseInt(event.sig[at], 16) ^ 1).toString(16);
    const sig = event.sig.slice(0, at) + digit + event.sig.slice(at + 1);
    assert.deepEqual(await Promise.all([verifyEvent(event), verifyEvent({...event, sig})]), [true, false]);
  }));
});

test('Public scalar arithmetic handles zero, carries, infinity and opposite parity', async t => {
  // Exercise otherwise infeasible exact challenge values. For P = G and
  // r = G.x, R = (s-e)*G must be +G, never -G (same x) or infinity.
  // Only the 160-byte challenge digest in this test is injected. The other
  // tests and BIP-340 vectors check full signatures with real SHA-256.
  const gx = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const text = x => x.toString(16).padStart(64, '0');
  let e = 0n;
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', async (algorithm, bytes) =>
    bytes.length === 160 ? hexToBytes(text(e)).buffer : digest(algorithm, bytes));
  const scalars = [0n, 1n, 15n, 16n, 31n, 127n, 128n, 255n, 256n,
    (1n << 128n) - 1n, 1n << 128n, 1n << 255n, n - 2n, n - 1n];
  for (const s of scalars) {
    for (const d of [1n, -1n, 0n, 2n]) {
      e = (s - d + n) % n;
      assert.equal(await verifySchnorr(new Uint8Array(32), gx, gx + text(s)), d === 1n, String(s) + ' / ' + d);
    }
  }
});
