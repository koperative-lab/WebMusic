// The optional decoders are installed under names of their own. Under the ones
// the Audio package imports, every site that links the packages would bundle them.
const decoder = (name, installed) => ({find: new RegExp(`^${name}$`), replacement: installed});

/** For `resolve.alias` of a workspace whose tests decode audio. */
export const optionalDecoders = [
  decoder('mpg123-decoder', 'test-mpg123-decoder'),
  decoder('@wasm-audio-decoders/flac', 'test-flac-decoder'),
  decoder('@wasm-audio-decoders/ogg-vorbis', 'test-ogg-vorbis-decoder'),
  decoder('ogg-opus-decoder', 'test-ogg-opus-decoder'),
];
