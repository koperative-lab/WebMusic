// ============================================================================
// The packed codecs a WAV or AIFF file may hold beside plain PCM: the two
// companded ones of telephony (G.711 A-law and mu-law) and the two ADPCM
// codecs of early multimedia. Each turns the bytes of the data chunk into
// deinterleaved float channels, scaled as 16-bit PCM is.
// ============================================================================

// The tables are marked as pure, so that a page that decodes nothing does not carry this file.
const expand = (value: (code: number) => number): Float32Array => Float32Array.from({length: 256}, (_, code) => value(code) / 0x8000);

/** The sample each mu-law byte stands for. */
export const MU_LAW = /* @__PURE__ */ expand((code) => {
  const bits = ~code & 0xff;
  const size = (((bits & 0x0f) << 3) + 0x84 << (bits >> 4 & 7)) - 0x84;
  return bits & 0x80 ? -size : size;
});

/** The sample each A-law byte stands for. */
export const A_LAW = /* @__PURE__ */ expand((code) => {
  const bits = code ^ 0x55, exponent = bits >> 4 & 7;
  const mantissa = ((bits & 0x0f) << 4) + 8;
  const size = exponent ? mantissa + 0x100 << exponent - 1 : mantissa;
  return bits & 0x80 ? size : -size;
});

/** Called with the size of what is about to be decoded, before memory is taken for it; it throws to refuse. */
export type AcceptSize = (channels: number, frames: number) => void;

const IMA_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];
const IMA_STEP = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
  130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060,
  1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
  7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];

const clamp16 = (value: number): number => Math.max(-0x8000, Math.min(0x7fff, value));

/**
 * IMA ADPCM as WAV has it: each block starts with a sample and a step index
 * per channel, then the channels take turns with four bytes of eight samples.
 * A last block that is cut short gives the samples it has.
 */
export function decodeImaAdpcm(bytes: Uint8Array, channels: number, blockAlign: number, accept?: AcceptSize): Float32Array[] {
  const head = 4 * channels;
  const framesOf = (size: number): number => size < head ? 0 : 1 + Math.floor((size - head) / head) * 8;
  const out = blocks(bytes, channels, blockAlign, framesOf, accept);
  for (let block = 0, first = 0; block < bytes.length; block += blockAlign, first += framesOf(blockAlign)) {
    const frames = framesOf(Math.min(blockAlign, bytes.length - block));
    for (let ch = 0; ch < channels && frames; ch++) {
      const at = block + 4 * ch, channel = out[ch];
      let sample = int16(bytes, at), index = Math.min(88, bytes[at + 2]);
      channel[first] = sample / 0x8000;
      for (let frame = 1; frame < frames; frame++) {
        const nibble = frame - 1;
        const byte = bytes[at + head + (nibble >> 3) * head + (nibble >> 1 & 3)];
        const code = nibble & 1 ? byte >> 4 : byte & 15;
        const step = IMA_STEP[index];
        const delta = (step >> 3) + (code & 1 ? step >> 2 : 0) + (code & 2 ? step >> 1 : 0) + (code & 4 ? step : 0);
        sample = clamp16(code & 8 ? sample - delta : sample + delta);
        index = Math.max(0, Math.min(88, index + IMA_INDEX[code & 7]));
        channel[first + frame] = sample / 0x8000;
      }
    }
  }
  return out;
}

const MS_ADAPT = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];

/**
 * Microsoft ADPCM: each block starts with a predictor, a step and two samples
 * per channel, then four bits per sample, the channels in turn. `coefficients`
 * are the pairs of the `fmt ` chunk.
 */
export function decodeMsAdpcm(
  bytes: Uint8Array, channels: number, blockAlign: number, coefficients: readonly (readonly [number, number])[], accept?: AcceptSize,
): Float32Array[] {
  const head = 7 * channels;
  const framesOf = (size: number): number => size < head ? 0 : 2 + Math.floor((size - head) * 2 / channels);
  const out = blocks(bytes, channels, blockAlign, framesOf, accept);
  for (let block = 0, first = 0; block < bytes.length; block += blockAlign, first += framesOf(blockAlign)) {
    const frames = framesOf(Math.min(blockAlign, bytes.length - block));
    for (let ch = 0; ch < channels && frames; ch++) {
      const [now, before] = coefficients[bytes[block + ch]] ?? [256, 0], channel = out[ch];
      let step = int16(bytes, block + channels + 2 * ch);
      let last = int16(bytes, block + 3 * channels + 2 * ch), older = int16(bytes, block + 5 * channels + 2 * ch);
      channel[first] = older / 0x8000;
      channel[first + 1] = last / 0x8000;
      for (let frame = 2; frame < frames; frame++) {
        const nibble = (frame - 2) * channels + ch, byte = bytes[block + head + (nibble >> 1)];
        const code = nibble & 1 ? byte & 15 : byte >> 4;
        const sample = clamp16(Math.trunc((last * now + older * before) / 256) + (code & 8 ? code - 16 : code) * step);
        older = last;
        last = sample;
        step = Math.max(16, MS_ADAPT[code] * step >> 8);
        channel[first + frame] = sample / 0x8000;
      }
    }
  }
  return out;
}

/** Empty channels for all blocks, the last one perhaps cut. */
function blocks(bytes: Uint8Array, channels: number, blockAlign: number, framesOf: (size: number) => number, accept?: AcceptSize): Float32Array[] {
  if (framesOf(blockAlign) < 1) throw new Error(`ADPCM blocks of ${blockAlign} bytes are too short for ${channels} channel(s)`);
  const frames = Math.floor(bytes.length / blockAlign) * framesOf(blockAlign) + framesOf(bytes.length % blockAlign);
  accept?.(channels, frames);
  return Array.from({length: channels}, () => new Float32Array(frames));
}

function int16(bytes: Uint8Array, at: number): number {
  return (bytes[at] | bytes[at + 1] << 8) << 16 >> 16;
}
