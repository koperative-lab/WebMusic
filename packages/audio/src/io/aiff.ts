// ============================================================================
// Pure-JS AIFF / AIFF-C decode. Like WAV it is uncompressed audio in a list of
// chunks, so it needs no decoder: it reads alike in Node, in workers and in
// the browsers whose `decodeAudioData` refuses it (Chromium and Firefox).
// ============================================================================

import {A_LAW, MU_LAW, type AcceptSize} from '../core/serialize/wav-codecs';
import {finiteSample} from '../core/serialize/wav';
import type {DecodedAudio} from './decode';

type SampleReader = (view: DataView, offset: number) => number;

/**
 * Parse an AIFF or AIFF-C buffer into deinterleaved float channels: 8/16/24/32-bit
 * integer PCM of either byte order, 32- and 64-bit float, A-law and mu-law.
 * Throws a clear Error on a malformed header or another codec.
 */
export function parseAiff(buffer: ArrayBuffer): DecodedAudio {
  return readAiff(buffer);
}

/** `parseAiff`, with a caller that may refuse the size. */
export function readAiff(buffer: ArrayBuffer, accept?: AcceptSize): DecodedAudio {
  const view = new DataView(buffer), end = buffer.byteLength;
  const kind = end >= 12 && tag(view, 0) === 'FORM' ? tag(view, 8) : '';
  if (kind !== 'AIFF' && kind !== 'AIFC') throw new Error('Not an AIFF file (missing "FORM" and "AIFF" or "AIFC")');

  let common: {channels: number; frames: number; bits: number; sampleRate: number; codec: string} | undefined;
  let sound: {start: number; length: number} | undefined;
  // The chunks come in any order: the sound may stand before its description.
  for (let offset = 12; offset + 8 <= end;) {
    const id = tag(view, offset), size = view.getUint32(offset + 4), body = offset + 8;
    if (id === 'COMM') {
      if (body + 18 > end) throw new Error('Truncated AIFF "COMM" chunk');
      common = {
        channels: view.getUint16(body), frames: view.getUint32(body + 2), bits: view.getUint16(body + 6),
        sampleRate: extended(view, body + 8),
        codec: kind === 'AIFC' && size >= 22 && body + 22 <= end ? tag(view, body + 18) : 'NONE',
      };
    } else if (id === 'SSND' && body + 8 <= end) {
      const start = Math.min(end, body + 8 + view.getUint32(body));
      sound = {start, length: Math.max(0, Math.min(end, body + size) - start)};
    }
    offset = body + size + (size & 1);
  }
  if (!common || common.channels <= 0) throw new Error('AIFF "COMM" chunk missing or declares no channels');
  if (!(common.sampleRate > 0)) throw new Error('AIFF declares a non-positive sample rate');
  if (!sound && common.frames > 0) throw new Error('AIFF missing a "SSND" chunk');

  const {channels, sampleRate} = common, [bytes, read] = sampleReader(common.codec, common.bits);
  const start = sound?.start ?? 0, frameSize = bytes * channels;
  const frames = Math.min(common.frames, Math.floor((sound?.length ?? 0) / frameSize));
  accept?.(channels, frames);
  const channelData = Array.from({length: channels}, () => new Float32Array(frames));
  for (let ch = 0; ch < channels; ch++) {
    const channel = channelData[ch];
    for (let frame = 0, at = start + ch * bytes; frame < frames; frame++, at += frameSize) channel[frame] = read(view, at);
  }
  return {sampleRate, channelData};
}

/** How many bytes a sample takes, and its reader. */
function sampleReader(codec: string, bits: number): [bytes: number, read: SampleReader] {
  // A depth between two whole bytes, such as 20 bits, fills the high bits of the next one.
  const bytes = bits + 7 >> 3;
  switch (codec) {
    case 'NONE': case 'twos': case 'in24': case 'in32': return [bytes, integer(bytes, false, codec)];
    case 'sowt': return [bytes, integer(bytes, true, codec)];
    case 'raw ': return [1, (v, o) => (v.getUint8(o) - 128) / 128];
    case 'fl32': case 'FL32': return [4, (v, o) => finiteSample(v.getFloat32(o))];
    case 'fl64': case 'FL64': return [8, (v, o) => finiteSample(v.getFloat64(o))];
    // Their COMM chunk may give the depth of the samples before they were packed.
    case 'ulaw': case 'ULAW': return [1, (v, o) => MU_LAW[v.getUint8(o)]];
    case 'alaw': case 'ALAW': return [1, (v, o) => A_LAW[v.getUint8(o)]];
    default: throw new Error(`Unsupported AIFF codec: "${codec}"${codec === 'ima4' ? ' (IMA ADPCM)' : ''}`);
  }
}

function integer(bytes: number, little: boolean, codec: string): SampleReader {
  switch (bytes) {
    case 1: return (v, o) => v.getInt8(o) / 0x80;
    case 2: return (v, o) => v.getInt16(o, little) / 0x8000;
    case 3: return little
      ? (v, o) => (v.getInt8(o + 2) << 16 | v.getUint16(o, true)) / 0x800000
      : (v, o) => (v.getInt8(o) << 16 | v.getUint16(o + 1)) / 0x800000;
    case 4: return (v, o) => v.getInt32(o, little) / 0x80000000;
    default: throw new Error(`Unsupported AIFF bit depth: ${bytes * 8} ("${codec}")`);
  }
}

/** An 80-bit extended float, the form AIFF gives its sample rate in. */
function extended(view: DataView, at: number): number {
  const head = view.getUint16(at), exponent = (head & 0x7fff) - 16383;
  const value = view.getUint32(at + 2) * 2 ** (exponent - 31) + view.getUint32(at + 6) * 2 ** (exponent - 63);
  return head & 0x8000 ? -value : value;
}

function tag(view: DataView, at: number): string {
  return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
}
