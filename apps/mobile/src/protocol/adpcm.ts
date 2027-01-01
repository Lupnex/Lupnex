// IMA ADPCM (4 bits/amostra) — codec de voz do PTT enquanto o Opus nativo não
// entra. 16 kHz mono PCM16 -> 8 kB/s (64 kbps), metade do PCM cru e sem
// dependência nativa nova. Espelho exato do Adpcm.kt do módulo nativo.

const STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
  50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230,
  253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
  1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327,
  3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442,
  11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
  32767,
];
const INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];

export interface AdpcmState {
  predicted: number;
  index: number;
}

export function newAdpcmState(): AdpcmState {
  return { predicted: 0, index: 0 };
}

function clamp16(value: number): number {
  return Math.max(-32768, Math.min(32767, value));
}

function decodeNibble(state: AdpcmState, nibble: number): number {
  const step = STEP_TABLE[state.index];
  let diff = step >> 3;
  if (nibble & 4) diff += step;
  if (nibble & 2) diff += step >> 1;
  if (nibble & 1) diff += step >> 2;
  state.predicted = clamp16(state.predicted + (nibble & 8 ? -diff : diff));
  state.index = Math.max(0, Math.min(88, state.index + INDEX_TABLE[nibble]));
  return state.predicted;
}

function encodeSample(state: AdpcmState, sample: number): number {
  const step = STEP_TABLE[state.index];
  let delta = sample - state.predicted;
  let nibble = 0;
  if (delta < 0) {
    nibble = 8;
    delta = -delta;
  }
  if (delta >= step) {
    nibble |= 4;
    delta -= step;
  }
  if (delta >= step >> 1) {
    nibble |= 2;
    delta -= step >> 1;
  }
  if (delta >= step >> 2) nibble |= 1;
  decodeNibble(state, nibble); // mantém preditor sincronizado com o decoder
  return nibble;
}

/** PCM16 -> ADPCM empacotado (nibble baixo = primeira amostra). */
export function adpcmEncode(state: AdpcmState, pcm: Int16Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(pcm.length / 2));
  for (let i = 0; i < pcm.length; i++) {
    const nibble = encodeSample(state, pcm[i]);
    if (i % 2 === 0) out[i >> 1] = nibble;
    else out[i >> 1] |= nibble << 4;
  }
  return out;
}

/** ADPCM empacotado -> PCM16 (2 amostras por byte). */
export function adpcmDecode(state: AdpcmState, data: Uint8Array): Int16Array {
  const out = new Int16Array(data.length * 2);
  for (let i = 0; i < data.length; i++) {
    out[i * 2] = decodeNibble(state, data[i] & 0x0f);
    out[i * 2 + 1] = decodeNibble(state, (data[i] >> 4) & 0x0f);
  }
  return out;
}
