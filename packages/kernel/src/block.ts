// @webmusic/kernel/block
//
// What a building block of a sound is, how blocks are connected, and who makes
// them: the browser's own nodes, Tone.js, or code of your own. The blocks
// themselves are in `/source`, `/signal`, `/filter`, `/dynamics` and
// `/channel`; an envelope on a level is `/modulation`'s.

export {connectAudio, type AudioBlock, type BlockDestination, type BlockSource, type ConnectOptions} from './block/block';
export {nativeBlocks, type BlockProvider, type EffectProvider} from './block/provider';
