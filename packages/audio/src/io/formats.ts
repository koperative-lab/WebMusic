// ============================================================================
// @webmusic/audio/io/formats — decoding, the WAV codec and the AIFF reader on their own, as
// `@webmusic/score/io/formats` holds Score's parsers and serializers (DEC-173).
// `@webmusic/audio/io/load` is the loader; `@webmusic/audio/io` carries both.
// ============================================================================

export {decodeAudio, decodeAudioChunked, type DecodedAudio, type DecodeOptions} from './decode';
export {parseAiff} from './aiff';
export {parseWav, serializeWav, type DecodedWav, type WavBitDepth} from './wav';
export {clipToWav, clipToBlob, type ClipToWavOptions} from './export';
