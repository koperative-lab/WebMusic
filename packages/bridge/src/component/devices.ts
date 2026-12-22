// The control devices a component's bindings follow (DEC-100). A project's
// bindings and mappings name their sources — a MIDI controller, a pitch
// bend, a program change, a pressure, a computer key — and the runtime
// applies an event to them when it is handed one; it listens to no device
// itself. A mounted component is handed the keys pressed inside it by
// `mountComponent`. This file is the other device: it hears the MIDI inputs
// for a project that names one, so a controller bound in an editor still
// drives the exported component in a page.
//
// Ownership: `listenToMidiControls` borrows the `MidiAccessSource` it is
// given, whose one access request the project's MIDI modules share, and owns
// a `MidiControlSource` over each input it hears, through the source's
// hub — so a `ctlin` on the same input keeps hearing it. The function it
// returns releases them all; it may be called more than once.

import type {ControlEvent, ModuleProject, ProjectBindingInput} from '@webmusic/kernel/module';
import {MidiControlSource, type MidiAccessLike, type MidiAccessSource, type MidiDeviceInput} from '@webmusic/score/play/headless';

const MIDI_SOURCES: readonly string[] = ['cc', 'pitchbend', 'program', 'pressure'];

/**
 * Whether a project's bindings or mappings follow a MIDI device: a
 * controller, a pitch bend, a program change or a channel pressure, alone or
 * as an input of an expression. A project that follows none asks for no MIDI
 * access.
 */
export function projectFollowsMidi(project: Pick<ModuleProject, 'bindings' | 'mappings'>): boolean {
  const device = (input: Pick<ProjectBindingInput, 'kind'>): boolean => MIDI_SOURCES.includes(input.kind);
  return (project.mappings ?? []).some(mapping => device(mapping.source))
    || (project.bindings ?? []).some(binding => binding.enabled !== false
      && (binding.source.kind === 'expression' ? binding.source.inputs.some(device) : device(binding.source)));
}

/**
 * The control event a MIDI message is, as `MidiControlSource` reads one off
 * an input: a control change, a pitch bend (−8192…8191), a program change
 * or a channel pressure. Undefined for any other message — a note, a
 * polyphonic pressure, a clock.
 */
export function midiControlEvent(bytes: ArrayLike<number>): ControlEvent | undefined {
  if (!bytes || bytes.length < 2) return undefined;
  const status = Number(bytes[0]) & 0xf0, channel = Number(bytes[0]) & 0x0f;
  const first = Number(bytes[1]) & 0x7f, second = Number(bytes[2] ?? 0) & 0x7f;
  if (status === 0xb0 && bytes.length >= 3) return {kind: 'cc', controller: first, value: second, channel};
  if (status === 0xe0 && bytes.length >= 3) return {kind: 'pitchbend', value: (second << 7 | first) - 8192, channel};
  if (status === 0xc0) return {kind: 'program', value: first, channel};
  if (status === 0xd0) return {kind: 'pressure', value: first, channel};
  return undefined;
}

/**
 * Hear every MIDI input `midi` gives access to and hand each control event
 * to `control`: every input there when access is granted, and one plugged in
 * later where the access tells of it. A refusal — no Web MIDI in the
 * browser, or the user says no — is no failure: nothing is heard, and
 * `refused` is told why, once. Returns what stops listening.
 */
export function listenToMidiControls(midi: MidiAccessSource, control: (event: ControlEvent) => void, refused: (reason: unknown) => void = () => {}): () => void {
  let stopped = false;
  let unwatch: (() => void) | undefined;
  const heard = new Map<MidiDeviceInput, () => void>();
  const attach = (access: MidiAccessLike) => {
    for (const device of access.inputs.values()) {
      if (heard.has(device)) continue;
      const lease = midi.listen(device);
      const source = new MidiControlSource(lease.input, {id: `component-midi-${heard.size + 1}`});
      source.onControl(control);
      heard.set(device, () => { source.dispose(); lease.release(); });
    }
  };
  midi.access().then(access => {
    if (stopped) return;
    attach(access);
    // A real MIDIAccess is an event target: a listener of our own leaves `onstatechange` to whoever set it.
    const target = access as unknown as {addEventListener?(type: string, listener: () => void): void; removeEventListener?(type: string, listener: () => void): void};
    if (typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') return;
    const changed = () => { if (!stopped) attach(access); };
    target.addEventListener('statechange', changed);
    unwatch = () => target.removeEventListener!('statechange', changed);
  }, reason => { if (!stopped) refused(reason); });
  return () => {
    stopped = true;
    unwatch?.();
    unwatch = undefined;
    for (const release of [...heard.values()]) release();
    heard.clear();
  };
}
