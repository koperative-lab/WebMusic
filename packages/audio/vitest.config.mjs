import {workletDefines} from './scripts/worklets.mjs';

// The optional decoders are installed under names of their own. Under the ones
// the package imports, every site that links the packages would bundle them.
const decoder = (name, installed) => ({find: new RegExp(`^${name}$`), replacement: installed});

export default {
  // Source tests exercise the same standalone worklets as packaged audio.
  define: workletDefines(),
  resolve: {alias: [
    decoder('mpg123-decoder', 'test-mpg123-decoder'),
    decoder('@wasm-audio-decoders/flac', 'test-flac-decoder'),
    decoder('@wasm-audio-decoders/ogg-vorbis', 'test-ogg-vorbis-decoder'),
    decoder('ogg-opus-decoder', 'test-ogg-opus-decoder'),
  ]},
};
