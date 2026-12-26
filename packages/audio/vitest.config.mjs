import {optionalDecoders} from '../../test/optional-decoders.mjs';
import {workletDefines} from './scripts/worklets.mjs';

export default {
  // Source tests exercise the same standalone worklets as packaged audio.
  define: workletDefines(),
  resolve: {alias: optionalDecoders},
};
