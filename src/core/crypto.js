// All cryptography lives here.
//  • Identity: PBKDF2(password, username) → 64 bytes → X25519 key pair + local-storage key.
//    The same username+password always recreates the same identity, on any device, with no server.
//  • Transport: NaCl box (X25519 + XSalsa20-Poly1305) shared key, random 24-byte nonce per frame,
//    on top of WebRTC's own DTLS encryption.
//  • At rest: messages are sealed with the local key before touching IndexedDB.
import nacl from 'tweetnacl';
import { utf8, fromUtf8, b64, unb64 } from './utils.js';

export async function deriveSeed(username, password) {
  const mat = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: utf8.encode('chatzonic.v1:' + username), iterations: 250000 },
    mat,
    512
  );
  return new Uint8Array(bits);
}

export function identityFromSeed(seed) {
  const kp = nacl.box.keyPair.fromSecretKey(seed.slice(0, 32));
  return { publicKey: kp.publicKey, secretKey: kp.secretKey, localKey: seed.slice(32, 64) };
}

export async function deriveIdentity(username, password) {
  const seed = await deriveSeed(username, password);
  return { ...identityFromSeed(seed), seed };
}

export const sharedKey = (theirPub, mySecret) => nacl.box.before(theirPub, mySecret);

export function sealBytes(key, bytes) {
  const n = nacl.randomBytes(24);
  const c = nacl.secretbox(bytes, n, key);
  const out = new Uint8Array(24 + c.length);
  out.set(n);
  out.set(c, 24);
  return out;
}
export function openBytes(key, bytes) {
  if (!bytes || bytes.length < 24 + 16) return null;
  return nacl.secretbox.open(bytes.subarray(24), bytes.subarray(0, 24), key);
}
export const sealJSON = (key, obj) => b64(sealBytes(key, utf8.encode(JSON.stringify(obj))));
export function openJSON(key, str) {
  try {
    const u = openBytes(key, unb64(str));
    return u ? JSON.parse(fromUtf8.decode(u)) : null;
  } catch {
    return null;
  }
}

// Human-comparable "safety code" for verifying a contact's public key in person / by call
export function fingerprint(pubB64) {
  if (!pubB64) return '';
  const h = nacl.hash(unb64(pubB64));
  const hex = Array.from(h.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.match(/.{4}/g).join(' ');
}

// Symmetric "safety number": both people derive the SAME code from the pair of public keys, so reading it out
// to each other over a call proves nobody sits in the middle. (The old per-contact fingerprint showed each side
// the other person's key only, so the two screens could never match.)
export function safetyCode(myPubB64, theirPubB64) {
  if (!myPubB64 || !theirPubB64) return '';
  const [a, b] = [myPubB64, theirPubB64].sort();
  const h = nacl.hash(utf8.encode('chatzonic.safety.v1|' + a + '|' + b));
  const digits = Array.from(h.slice(0, 15), (x) => (x % 100).toString().padStart(2, '0')).join('');   // 30 digits
  return digits.match(/.{5}/g).join(' ');
}

export function passwordStrength(pw) {
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(4, s);
}
