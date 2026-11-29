/** WaspJS — dependency-free streaming SHA-256 (FIPS 180-4) for content fingerprints. */

const ROUND_CONSTANTS = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const INITIAL_STATE = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const schedule = new Int32Array(64);

// Process the 64-byte blocks of bytes[start, end) into state.
function compress(state, bytes, start, end) {
  let [a0, a1, a2, a3, a4, a5, a6, a7] = state;
  for (let offset = start; offset < end; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      schedule[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const w2 = schedule[i - 2];
      const w15 = schedule[i - 15];
      const sigma1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      const sigma0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      schedule[i] = (sigma1 + schedule[i - 7] + sigma0 + schedule[i - 16]) | 0;
    }
    let a = a0;
    let b = a1;
    let c = a2;
    let d = a3;
    let e = a4;
    let f = a5;
    let g = a6;
    let h = a7;
    for (let i = 0; i < 64; i++) {
      const sum1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + sum1 + ((e & f) ^ (~e & g)) + ((ROUND_CONSTANTS[i] + schedule[i]) | 0)) | 0;
      const sum0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (sum0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    a0 = (a0 + a) | 0;
    a1 = (a1 + b) | 0;
    a2 = (a2 + c) | 0;
    a3 = (a3 + d) | 0;
    a4 = (a4 + e) | 0;
    a5 = (a5 + f) | 0;
    a6 = (a6 + g) | 0;
    a7 = (a7 + h) | 0;
  }
  state.set([a0, a1, a2, a3, a4, a5, a6, a7]);
}

/**
 * Create an incremental SHA-256 over the UTF-8 encoding of the text chunks passed
 * to update(). Chunk boundaries do not affect the digest.
 * @internal
 * @returns {{update: (text: string) => void, digestHex: () => string}}
 */
export function createSha256() {
  const state = new Int32Array(INITIAL_STATE);
  const pending = new Uint8Array(64);
  const encoder = new globalThis.TextEncoder();
  let pendingLength = 0;
  let byteLength = 0;

  const write = (bytes) => {
    byteLength += bytes.length;
    let offset = 0;
    if (pendingLength > 0) {
      offset = Math.min(64 - pendingLength, bytes.length);
      pending.set(bytes.subarray(0, offset), pendingLength);
      pendingLength += offset;
      if (pendingLength < 64) return;
      compress(state, pending, 0, 64);
      pendingLength = 0;
    }
    const end = offset + Math.floor((bytes.length - offset) / 64) * 64;
    compress(state, bytes, offset, end);
    pending.set(bytes.subarray(end), 0);
    pendingLength = bytes.length - end;
  };

  return {
    update(text) {
      write(encoder.encode(text));
    },
    digestHex() {
      const bitLength = byteLength * 8;
      const padding = new Uint8Array((pendingLength < 56 ? 56 : 120) - pendingLength + 8);
      padding[0] = 0x80;
      const view = new DataView(padding.buffer);
      view.setUint32(padding.length - 8, Math.floor(bitLength / 0x100000000));
      view.setUint32(padding.length - 4, bitLength >>> 0);
      write(padding);
      return Array.from(state, (word) => (word >>> 0).toString(16).padStart(8, '0')).join('');
    },
  };
}
