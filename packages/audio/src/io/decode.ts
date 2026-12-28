// ============================================================================
// Audio decoding. Strategy, in priority order:
//   1. WAV, AIFF        → pure-JS parseWav / parseAiff (Node, worker, zero deps)
//   2. a context given  → native `decodeAudioData` (hardware-accelerated, broad
//                          codec coverage on the main thread / OfflineContext)
//   3. otherwise        → an optional WASM decoder for the sniffed format,
//                          dynamically imported and guarded so the build /
//                          typecheck pass without the peer installed.
// Everything returns deinterleaved float channels — the AudioClip currency.
// ============================================================================

import type {AudioFormat} from '../core';
import {readWav} from '../core/serialize/wav';
import type {AcceptSize} from '../core/serialize/wav-codecs';
import {readAiff} from './aiff';
import {AudioDecodeLimitError} from './errors';
import {audioEnd, audioStart, firstFrame, formatToDecode, mpegFrameLength} from './format-detect';
import {oggCodec, oggRecordings, opusHeader, wholeOggPages} from './ogg';

/** Result of any decode: deinterleaved float channels + the sample rate. */
export interface DecodedAudio {
  sampleRate: number;
  channelData: Float32Array[];
}

export interface DecodeOptions {
  /** The format to assume when the bytes do not show one; what they show comes first. */
  format?: AudioFormat;
  /** A context to decode compressed formats with `decodeAudioData`. */
  context?: BaseAudioContext;
}

/**
 * Decode `bytes` into float channels. WAV and AIFF take the pure-JS path;
 * compressed formats prefer a provided context's native decoder, then fall back
 * to an optional WASM decoder. Throws an error that names the format and what
 * is missing: a peer that isn't installed, a codec, or audio in the file.
 */
export function decodeAudio(
  bytes: ArrayBuffer | Uint8Array,
  opts: DecodeOptions = {},
): Promise<DecodedAudio> {
  return decodeWithin(bytes, opts);
}

/**
 * `decodeAudio`, with a caller that may refuse the size. It is asked before
 * the memory is taken where the bytes tell the size for certain, in WAV and
 * AIFF: the samples take up to eight times the room of the file.
 */
export async function decodeWithin(bytes: ArrayBuffer | Uint8Array, opts: DecodeOptions, accept?: AcceptSize): Promise<DecodedAudio> {
  const whole = new Uint8Array(toArrayBuffer(bytes));
  if (whole.length === 0) throw new Error('The audio file is empty');
  const format = formatToDecode(whole, opts.format);
  // Not every decoder knows an ID3 tag, and Safari refuses an MP3 with a gap behind it: they all get the stream alone.
  const start = audioStart(whole), stream = start > 0 ? whole.slice(start) : whole;
  // Safari and the optional decoders make noise of Ogg pages that are damaged.
  const data = format === 'ogg' || format === 'opus' ? wholeOggPages(stream) : stream;
  const buffer = data.buffer as ArrayBuffer;

  let failure: unknown;
  if (format === 'wav' || format === 'aiff') {
    try {
      return format === 'wav' ? readWav(buffer, accept) : readAiff(buffer, accept);
    } catch (error) {
      if (error instanceof AudioDecodeLimitError) throw error;
      failure = error; // perhaps a codec that the browser knows, such as MP3 in a WAV
    }
  }

  // Native decode covers mp3/aac/m4a/flac/ogg on most browsers — try it first
  // whenever a context is available (cheapest, hardware-accelerated).
  let refused: unknown;
  if (opts.context && typeof opts.context.decodeAudioData === 'function') {
    try {
      return await decodeWithContext(opts.context, buffer);
    } catch (error) {
      refused = error; // fall through to the WASM decoders
    }
  }
  if (failure) throw failure;

  try {
    return await decodeWithWasm(format, data);
  } catch (error) {
    if (refused === undefined) throw error;
    // Asking for a context would mislead someone who gave one: say that it refused the file.
    const both = new Error(`The context's decodeAudioData refused the file. ${messageOf(error)}`);
    Object.defineProperty(both, 'cause', {value: refused, configurable: true, writable: true});
    throw both;
  }
}

/**
 * Streaming decode in chunks. Real signature, real behaviour for the WAV path
 * (it slices the decoded channels into windows); compressed formats currently
 * decode whole then chunk, which keeps the streaming-peaks call sites working
 * today and leaves room for a true chunked codec path later. `chunkFrames` is a
 * positive integer, by default the frames of a second.
 */
export async function* decodeAudioChunked(
  bytes: ArrayBuffer | Uint8Array,
  opts: DecodeOptions & {chunkFrames?: number} = {},
): AsyncGenerator<DecodedAudio, void, unknown> {
  const {chunkFrames} = opts;
  if (chunkFrames !== undefined && !(Number.isSafeInteger(chunkFrames) && chunkFrames > 0)) throw new RangeError('decodeAudioChunked chunkFrames must be a positive integer');
  const decoded = await decodeAudio(bytes, opts);
  const chunk = chunkFrames ?? decoded.sampleRate; // ~1s windows
  const total = decoded.channelData[0]?.length ?? 0;
  for (let start = 0; start < total; start += chunk) {
    const end = Math.min(total, start + chunk);
    yield {
      sampleRate: decoded.sampleRate,
      channelData: decoded.channelData.map((ch) => ch.subarray(start, end)),
    };
  }
}

// ---------------------------------------------------------------------------
// Native decode
// ---------------------------------------------------------------------------

async function decodeWithContext(context: BaseAudioContext, buffer: ArrayBuffer): Promise<DecodedAudio> {
  // decodeAudioData detaches the buffer it's handed on some engines; pass a copy.
  const copy = buffer.slice(0);
  const audioBuffer = await context.decodeAudioData(copy);
  const channelData: Float32Array[] = [];
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    channelData.push(Float32Array.from(audioBuffer.getChannelData(c)));
  }
  return {sampleRate: audioBuffer.sampleRate, channelData};
}

// ---------------------------------------------------------------------------
// WASM fall-backs (all dynamically imported, all optional)
// ---------------------------------------------------------------------------

async function decodeWithWasm(format: AudioFormat | undefined, data: Uint8Array): Promise<DecodedAudio> {
  switch (format) {
    case 'mp3':
      return decodeMp3(data);
    case 'flac':
      return decodeFlac(data);
    case 'opus':
    case 'ogg': {
      const codec = oggCodec(data);
      if (codec === 'speex') throw new Error('No decoder available for Speex, the codec of this Ogg file.');
      return decodeRecordings(oggRecordings(data), codec === 'flac' ? decodeFlac : codec === 'opus' || !codec && format === 'opus' ? decodeOpus : decodeVorbis);
    }
    case undefined:
      throw new Error(
        'The bytes are in no audio format known here (WAV, AIFF, MP3, FLAC, Ogg Vorbis, Opus, AAC, M4A, WebM).',
      );
    default:
      throw new Error(
        `No decoder available for format "${format}": there is no optional WASM decoder for it. ` +
          'Provide an AudioContext or OfflineAudioContext of a browser that reads it.',
      );
  }
}

/** Shape every `@wasm-audio-decoders` family decoder exposes. */
interface WasmDecoderLike {
  ready: Promise<unknown>;
  decode?(data: Uint8Array): Promise<DecodedChannels>;
  decodeFile?(data: Uint8Array): Promise<DecodedChannels>;
  free?(): void;
}
interface DecodedChannels {
  channelData: Float32Array[];
  samplesDecoded?: number;
  sampleRate: number;
  bitDepth?: number;
}

async function decodeMp3(data: Uint8Array): Promise<DecodedAudio> {
  // mpg123 looks for anything like a frame and plays it: of another file it makes noise far beyond full scale.
  const first = firstFrame(data, audioStart(data), data.length, mpegFrameLength);
  if (first < 0) throw new Error('The bytes given to the MP3 decoder hold no MPEG audio frames: the file is damaged or in another format.');
  const mod = await importPeer<{MPEGDecoder: new () => WasmDecoderLike}>('mpg123-decoder', 'mp3');
  const {sampleRate, channelData} = await decodeWith(new mod.MPEGDecoder(), data, 'MP3');
  // The peer gives a mono file two equal channels; the file and every browser have one.
  const [left, right] = channelData;
  const mono = data[first + 3] >> 6 === 3 && right !== undefined && left.every((sample, i) => sample === right[i]);
  return {sampleRate, channelData: mono ? [left] : channelData};
}

async function decodeFlac(data: Uint8Array): Promise<DecodedAudio> {
  const mod = await importPeer<{FLACDecoder: new () => WasmDecoderLike}>('@wasm-audio-decoders/flac', 'flac');
  // The peer takes a tag behind the last block for a part of it, and drops the block.
  const {sampleRate, channelData, bitDepth} = await decodeWith(new mod.FLACDecoder(), data.subarray(0, audioEnd(data)), 'FLAC');
  return {sampleRate, channelData: bitDepth && bitDepth <= 24 ? channelData.map((channel) => exactPcm(channel, bitDepth)) : channelData};
}

/**
 * The recordings of an Ogg file in a row. Each gets a decoder of its own: a
 * peer goes on with the tables of the first, and makes noise of the second.
 * One without sound, or in another rate or number of channels, is left out.
 */
async function decodeRecordings(recordings: Uint8Array[], decode: (data: Uint8Array) => Promise<DecodedAudio>): Promise<DecodedAudio> {
  if (recordings.length === 1) return decode(recordings[0]);
  const decoded: DecodedAudio[] = [];
  let failure: unknown;
  for (const recording of recordings) {
    try {
      const next = await decode(recording), first = decoded[0] ?? next;
      if (next.sampleRate === first.sampleRate && next.channelData.length === first.channelData.length) decoded.push(next);
    } catch (error) {
      failure ??= error;
    }
  }
  if (!decoded.length) throw failure;
  const frames = decoded.reduce((sum, {channelData}) => sum + channelData[0].length, 0);
  return {
    sampleRate: decoded[0].sampleRate,
    channelData: decoded[0].channelData.map((_, ch) => {
      const channel = new Float32Array(frames);
      let at = 0;
      for (const {channelData} of decoded) {
        channel.set(channelData[ch], at);
        at += channelData[ch].length;
      }
      return channel;
    }),
  };
}

async function decodeVorbis(data: Uint8Array): Promise<DecodedAudio> {
  const mod = await importPeer<{OggVorbisDecoder: new () => WasmDecoderLike}>('@wasm-audio-decoders/ogg-vorbis', 'ogg');
  const decoder = new mod.OggVorbisDecoder();
  await decoder.ready;
  endVorbisPackets(decoder);
  return inWaveOrder(await decodeWith(decoder, data, 'Ogg Vorbis'));
}

async function decodeOpus(data: Uint8Array): Promise<DecodedAudio> {
  const mod = await importPeer<{OggOpusDecoder: new () => WasmDecoderLike}>('ogg-opus-decoder', 'opus');
  const decoded = await decodeWith(new mod.OggOpusDecoder(), data, 'Opus');
  const header = opusHeader(data);
  if (!header) return decoded;
  // In a file of a single page, up to a second long, the peer forgets that the end counts the skipped start as well.
  const extra = decoded.channelData[0].length - header.frames;
  const channelData = extra > 0 && extra <= header.skip && header.frames > 0
    ? decoded.channelData.map((channel) => channel.slice(0, header.frames)) : decoded.channelData;
  // The level the header asks for, which Chrome, Firefox and ffmpeg give and the peer does not.
  if (header.gain !== 1) for (const channel of channelData) for (let i = 0; i < channel.length; i++) channel[i] *= header.gain;
  // Only mapping family 1 has the channels of Vorbis.
  const whole = {sampleRate: decoded.sampleRate, channelData};
  return header.family === 1 ? inWaveOrder(whole) : whole;
}

/** Where each channel of WAV and Web Audio (left, right, centre, LFE, …) stands in Vorbis and Opus, by their number. */
const VORBIS_ORDER: Record<number, number[]> = {
  3: [0, 2, 1], 5: [0, 2, 1, 3, 4], 6: [0, 2, 1, 5, 3, 4], 7: [0, 2, 1, 6, 5, 3, 4], 8: [0, 2, 1, 7, 5, 6, 3, 4],
};

function inWaveOrder({sampleRate, channelData}: DecodedAudio): DecodedAudio {
  const order = VORBIS_ORDER[channelData.length];
  return {sampleRate, channelData: order ? order.map((from) => channelData[from]) : channelData};
}

/** Decode the whole file and free the decoder; a file with no audio in it is an error, not a clip of no channels. */
async function decodeWith(decoder: WasmDecoderLike, data: Uint8Array, name: string): Promise<DecodedChannels> {
  await decoder.ready;
  try {
    const result = await callDecode(decoder, data);
    if (!(result.sampleRate > 0) || !result.channelData[0]?.length) throw new Error(`The ${name} decoder found no audio in the file.`);
    return result;
  } finally {
    decoder.free?.();
  }
}

/**
 * The FLAC peer divides by the largest sample, 32767 of 16 bits, where
 * everything else divides by 32768: its samples are a trace too loud, and -1
 * lies beyond full scale. Bring them to the scale of WAV, so that a lossless
 * file gives exactly its samples. Values that are not on the peer's scale are
 * left as they are.
 */
function exactPcm(channel: Float32Array, bitDepth: number): Float32Array {
  const scale = 2 ** (bitDepth - 1), out = new Float32Array(channel.length);
  for (let i = 0; i < channel.length; i++) {
    const sample = channel[i] * (scale - 1), whole = Math.round(sample);
    if (Math.abs(sample - whole) > .3) return channel;
    out[i] = whole / scale;
  }
  return out;
}

/**
 * Version 0.1 of the Vorbis peer writes each packet over the one before it and
 * reads on past its end, into what the former packet left there. A packet may
 * end early, and older bitrate-managed files are full of those: the rest is
 * then zeros by the specification, and was loud noise. Clear what a longer
 * packet left. A peer built another way has no such buffer and is left alone.
 */
function endVorbisPackets(peer: object): void {
  const input = (peer as {_decoder?: {_input?: {buf?: unknown}}})._decoder?._input?.buf;
  if (!(input instanceof Uint8Array)) return;
  let used = input.length;
  input.set = (packet: ArrayLike<number>, offset = 0): void => {
    const end = offset + packet.length;
    Uint8Array.prototype.set.call(input, packet, offset);
    if (used > end) input.fill(0, end, used);
    used = end;
  };
}

async function callDecode(decoder: WasmDecoderLike, data: Uint8Array): Promise<DecodedChannels> {
  if (typeof decoder.decodeFile === 'function') return decoder.decodeFile(data);
  if (typeof decoder.decode === 'function') return decoder.decode(data);
  throw new Error('WASM decoder exposes neither decode() nor decodeFile()');
}

/**
 * Each optional decoder, imported by its literal name. A bundler then puts an
 * installed decoder in the build, where an import by a computed name would
 * leave the browser a bare specifier it cannot resolve; one that is not
 * installed is the consumer's bundler's to leave out, as for every optional
 * peer of this package (Vite does it from `peerDependenciesMeta`). The
 * `as string` only spares TypeScript the peer's types.
 */
const DECODER_PEERS = {
  'mpg123-decoder': () => import('mpg123-decoder' as string),
  '@wasm-audio-decoders/flac': () => import('@wasm-audio-decoders/flac' as string),
  '@wasm-audio-decoders/ogg-vorbis': () => import('@wasm-audio-decoders/ogg-vorbis' as string),
  'ogg-opus-decoder': () => import('ogg-opus-decoder' as string),
} as const;

/** Dynamically import an optional peer, raising a clear error when it is absent. */
async function importPeer<T>(name: keyof typeof DECODER_PEERS, format: string): Promise<T> {
  try {
    return (await DECODER_PEERS[name]()) as T;
  } catch {
    throw new Error(
      `Decoding ${format} requires the optional peer "${name}". ` +
        `Install it (npm i ${name}) or decode on a thread with an AudioContext.`,
    );
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toArrayBuffer(bytes: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
