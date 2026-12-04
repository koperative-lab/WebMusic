import {InteractivePlayer, Sound} from '@webmusic/score/play/headless';
// The SoundFont engine's AudioWorklet, which Vite serves as a file of its own.
import workletUrl from 'spessasynth_lib/dist/spessasynth_processor.min.js?url';
import type {DemoScope} from './demo-lifecycle';

type Layout = 'piano' | 'grid' | 'chords';
type Surface = HTMLElement & {
  layout: Layout;
  onNote?: (midi: number, velocity: number, on: boolean) => void;
};

/** A SoundFont shipped beside the Arabesque files, by its file name, played through the engine's worklet. */
const soundFont = (name: string): Sound => Sound.soundfont2(`${import.meta.env.BASE_URL}soundfont/${name}.sf2`, {workletUrl});

export function monitorNoteInput(input: Surface, scope: DemoScope): void {
  const player = new InteractivePlayer();
  // Each layout sounds as what it is played like: a grand piano for the keys,
  // the TR-808 kit for the pads, whose default map is written for its
  // program 0 on channel 0 (DEFAULT_TR808_GRID_MAP), and a violin for the chords.
  player.addVoice('piano', soundFont('YamahaGP'));
  player.addVoice('grid', soundFont('TR-808'));
  player.addVoice('chords', soundFont('Violin'));

  // A layout change releases held notes after the new attribute is visible.
  // Remember their original voice so those releases reach the route that
  // actually started each note.
  const heldVoices = new Map<number, {voice: Layout; press: symbol}>();
  scope.add(() => {
    input.onNote = undefined;
    heldVoices.clear();
    player.dispose();
  });
  input.onNote = (midi, velocity, on) => {
    if (on) {
      const voice = input.layout;
      const press = Symbol();
      heldVoices.set(midi, {voice, press});
      scope.run(player.preload().then(() => {
        if (scope.active && heldVoices.get(midi)?.press === press) player.noteOn(voice, midi, velocity, 3600);
      }));
      return;
    }
    const voice = heldVoices.get(midi)?.voice ?? input.layout;
    heldVoices.delete(midi);
    player.noteOff(voice, midi);
  };
}
