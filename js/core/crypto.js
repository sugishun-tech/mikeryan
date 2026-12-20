/* Public-data-only BIP-340 verification. Never use these non-constant-time
 * point operations with private keys. All signing is delegated to NIP-07.
 * Equations: BIP-340; Jacobian coordinates avoid an inverse per addition. */
import { isHex } from './utils.js?v=1.3.12';
import { LIMITS } from './config.js?v=1.3.12';
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n, 1n];
const INF = [0n, 1n, 0n];
const mod = x => { const r = x % P; return r < 0n ? r + P : r; };

// Field operations on public values. (P + 1) / 4 in binary consists of 223
// ones, a zero, 22 ones and 00001100. Build the long runs by concatenation.
function squares(x, count) {
  for (let i = 0; i < count; i++) x = x * x % P;
  return x;
}
function sqrtCandidate(x) {
  const x2 = x * x % P * x % P;     // x^(2^2 - 1)
  const x3 = x2 * x2 % P * x % P;  // x^(2^3 - 1)
  const x6 = squares(x3, 3) * x3 % P;
  const x9 = squares(x6, 3) * x3 % P;
  const x11 = squares(x9, 2) * x2 % P;
  const x22 = squares(x11, 11) * x11 % P;
  const x44 = squares(x22, 22) * x22 % P;
  const x88 = squares(x44, 44) * x44 % P;
  const x176 = squares(x88, 88) * x88 % P;
  const x220 = squares(x176, 44) * x44 % P;
  const x223 = squares(x220, 3) * x3 % P;
  const prefix = squares(x223, 23) * x22 % P;
  return squares(squares(prefix, 6) * x2 % P, 2);
}
// Extended Euclidean algorithm, called only with nonzero field elements.
function inverse(x) {
  let a = P, b = x, u = 0n, v = 1n;
  while (b) {
    const q = a / b;
    const r = a - q * b, next = u - q * v;
    a = b; b = r; u = v; v = next;
  }
  return mod(u);
}
function double([x, y, z]) {
  if (!z || !y) return INF;
  const yy = y * y % P, d = 4n * x * yy % P, e = 3n * x * x % P;
  const nx = mod(e * e - 2n * d);
  return [nx, mod(e * (d - nx) - 8n * yy * yy), 2n * y * z % P];
}
function add(a, b) {
  if (!a[2]) return b; if (!b[2]) return a;
  const [x1,y1,z1] = a, [x2,y2,z2] = b;
  const z1s = z1*z1%P, z2s = z2 === 1n ? 1n : z2*z2%P;
  const u1 = z2 === 1n ? x1 : x1*z2s%P, u2 = x2*z1s%P;
  const s1 = z2 === 1n ? y1 : y1*z2*z2s%P, s2 = y2*z1*z1s%P;
  if (u1 === u2) return s1 === s2 ? double(a) : INF;
  const h = mod(u2-u1), r = mod(s2-s1), hh = h*h%P, hhh = hh*h%P, v = u1*hh%P;
  const nx = mod(r*r-hhh-2n*v);
  return [nx, mod(r*(v-nx)-s1*hhh), h*z1*z2%P];
}

// secp256k1's GLV endomorphism phi(X,Y,Z) = (beta*X,Y,Z). The lattice
// basis (A,-B), (A+B,A) has determinant N and maps to zero under
// (u,v) -> u*G + v*phi(G). Subtracting a nearby lattice vector reduces
// the scalar to two signed ~128-bit components without changing the point.
const BETA = 0x7ae96a2b657c07106e64479eac3434e99cf0497512f58995c1396c28719501een;
const A = 0x3086d221a7d46bcde86c90e49284eb15n;
const B = 0xe4437ed6010e88286f547fa90abfe4c3n;
function split(k) {
  const c1 = (A * k + N / 2n) / N, c2 = (B * k + N / 2n) / N;
  return [k - A * c1 - (A + B) * c2, B * c1 - A * c2];
}
function oddMultiples(point, width) {
  const step = double(point), table = [point];
  for (let i = 1; i < 1 << (width - 2); i++) table.push(add(table[i-1], step));
  return table;
}
function phi([x, y, z]) { return [BETA * x % P, y, z]; }

// Windowed non-adjacent form. Each nonzero digit is odd and accounts
// for 'width' bits. Only fixed generator multiples persist across calls.
function terms(k, width, table) {
  const negative = k < 0n;
  if (negative) k = -k;
  const size = 1 << width, shift = BigInt(width), mask = BigInt(size - 1);
  const points = [];
  for (let i = 0; k;) {
    if (!(k & 1n)) { k >>= 1n; i++; continue; }
    let digit = Number(k & mask);
    if (digit >= size/2) digit -= size;
    const point = table[(Math.abs(digit) - 1) >> 1];
    points[i] = (digit < 0) === negative ? point : [point[0], P - point[1], point[2]];
    k = (k - BigInt(digit)) >> shift;
    i += width;
  }
  return points;
}
function affine([x,y,z]) {
  const zi = inverse(z), zz = zi*zi%P;
  return [x*zz%P, y*zz*zi%P, 1n];
}
let generators, images;
function linearCombination(s, point, t) {
  generators ??= oddMultiples(G, 8).map(affine);
  images ??= generators.map(phi);
  const [s1, s2] = split(s), [t1, t2] = split(t);
  const table = oddMultiples(point, 5);
  const a = terms(s1, 8, generators), b = terms(s2, 8, images);
  const c = terms(t1, 5, table), d = terms(t2, 5, table.map(phi));
  let result = INF;
  for (let i = Math.max(a.length, b.length, c.length, d.length) - 1; i >= 0; i--) {
    result = double(result);
    if (a[i]) result = add(result, a[i]);
    if (b[i]) result = add(result, b[i]);
    if (c[i]) result = add(result, c[i]);
    if (d[i]) result = add(result, d[i]);
  }
  return result;
}
const hexPairs = Array.from({length: 256}, (_, i) => i.toString(16).padStart(2, '0'));
export function bytesToHex(bytes) {
  let text = '';
  for (const byte of bytes) text += hexPairs[byte];
  return text;
}
export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 || !/^[0-9a-f]*$/i.test(hex)) throw new Error('Invalid hexadecimal data');
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
const encoder = new TextEncoder();
const encode = text => encoder.encode(text);
const sha256 = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
let challengeTag;
export async function verifySchnorr(message, pubkeyHex, signatureHex) {
  try {
    if (!/^[a-f0-9]{64}$/i.test(pubkeyHex) || !/^[a-f0-9]{128}$/i.test(signatureHex)) return false;
    const px = BigInt('0x' + pubkeyHex), r = BigInt('0x' + signatureHex.slice(0,64)), s = BigInt('0x' + signatureHex.slice(64));
    if (px >= P || r >= P || s >= N) return false;
    const y2 = (px*px%P*px+7n)%P; let py = sqrtCandidate(y2);
    if (py*py%P !== y2) return false; if (py&1n) py = P-py;
    challengeTag ??= sha256(encode('BIP0340/challenge'));
    const tag = await challengeTag;
    const input = new Uint8Array(128 + message.length);
    input.set(tag); input.set(tag,32); input.set(hexToBytes(signatureHex.slice(0,64)),64); input.set(hexToBytes(pubkeyHex),96); input.set(message,128);
    const e = BigInt('0x'+bytesToHex(await sha256(input))) % N;
    const [x, y, z] = linearCombination(s, [px,py,1n], N-e);
    if (!z || x !== r*z%P*z%P) return false;
    // The parity check must still use the affine Y coordinate.
    const zi = inverse(z);
    return (y*zi%P*zi%P*zi%P & 1n) === 0n;
  } catch { return false; }
}
export const isPublicList = e => [3, 10000, 10002].includes(e?.kind);
export const eventSizeLimit = e => isPublicList(e) ? LIMITS.listEventBytes : LIMITS.eventBytes;
export function validEventShape(e) {
  return !!e && isHex(e.id) && isHex(e.pubkey) && typeof e.sig === 'string' && /^[0-9a-f]{128}$/.test(e.sig)
    && Number.isSafeInteger(e.created_at) && e.created_at >= 0 && Number.isInteger(e.kind) && e.kind >= 0 && e.kind <= 65535
    && typeof e.content === 'string' && e.content.length <= eventSizeLimit(e)
    && Array.isArray(e.tags) && e.tags.length <= (isPublicList(e) ? LIMITS.listTags : LIMITS.tags) && e.tags.every(t => Array.isArray(t) && t.length > 0 && t.every(v => typeof v === 'string'));
}
function eventDigest(event) {
  return sha256(encode(JSON.stringify([0,event.pubkey,event.created_at,event.kind,event.tags,event.content])));
}
export async function eventHash(event) { return bytesToHex(await eventDigest(event)); }
export async function verifyEvent(event) {
  if (!validEventShape(event)) return false;
  if (encode(JSON.stringify(event)).length > eventSizeLimit(event)) return false;
  const hash = await eventDigest(event);
  return bytesToHex(hash) === event.id && await verifySchnorr(hash, event.pubkey, event.sig);
}
