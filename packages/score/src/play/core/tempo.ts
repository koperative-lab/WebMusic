// Tap tempo is Kernel's (DEC-167): one history and one median for Score's
// metronome and tempo controller and for Audio's beat grid. `/play` re-exports
// it, as it does `formatTime`.
export {TAP_RESET_GAP, TAP_WINDOW, appendTap, tapTempo} from '@webmusic/kernel/transport';
