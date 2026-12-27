// @webmusic/kernel/filter
//
// What changes the colour of a sound by delaying it: filters and a
// plain delay. Each is a building block.

export {
  DelayLine, Filter,
  type DelayBlock, type DelayLineOptions, type FilterBlock, type FilterOptions, type FilterRolloff,
} from './block/filter';
