// The `@webmusic/bridge/component/global` browser bundle (DEC-095): both
// halves of the component runtime — the components as data and the components
// on a page (DEC-174) — and `@webmusic/bridge/app` (DEC-142), as the one
// `WebMusicComponent` global, so a component or an app exported from an editor
// runs with nothing installed.
export * from '../component';
export * from './element';
export * from '../app';
