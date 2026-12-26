import { Rational } from '../../../core';
import {
  attrsOf,
  childList,
  childOf,
  childText,
  childrenOf,
  requireNumber,
  tagOf,
  textOf,
  type OrderedXmlNode,
} from './ordered-tree';

export interface MusicXmlNoteEvent {
  kind: 'note';
  node: OrderedXmlNode;
  onsetQuarters: Rational;
  durationQuarters: Rational;
  isChord: boolean;
  isRest: boolean;
  isGrace: boolean;
  voiceLabel: string;
}

export interface MusicXmlTempoEvent {
  kind: 'tempo';
  bpm: number;
  atQuarters: Rational;
}

export interface MusicXmlAttributesEvent {
  kind: 'attributes';
  node: OrderedXmlNode;
  /** Position of the declaration within this measure. */
  atQuarters: Rational;
}

export interface MusicXmlDirectionEvent {
  kind: 'direction';
  node: OrderedXmlNode;
  /** Exact position after applying the direction's signed offset. */
  atQuarters: Rational;
}

/** A `<sound>`, alone or in a direction: how the music plays from here on. */
export interface MusicXmlSoundEvent {
  kind: 'sound';
  attributes: Record<string, unknown>;
  atQuarters: Rational;
}

export type MusicXmlMeasureEvent = MusicXmlSoundEvent | MusicXmlNoteEvent | MusicXmlTempoEvent | MusicXmlAttributesEvent | MusicXmlDirectionEvent;

/**
 * The meter of an `<attributes>`. `<beats>` may be a sum (3+2), and an additive
 * meter has several pairs (2/4+3/8): both are one bar length. Senza misura is
 * no meter.
 */
export function readMeter(attributes: OrderedXmlNode): {numerator: number; denominator: number} | undefined {
  const time = childOf(attributes, 'time');
  if (!time || childOf(time, 'senza-misura')) return undefined;
  const units = childList(time, 'beat-type').map((node) => requireNumber(textOf(node) ?? 4, '<time><beat-type>'));
  const beats = childList(time, 'beats').map((node) => (textOf(node) ?? '4').split('+')
    .reduce((sum, term) => sum + requireNumber(term, '<time><beats>'), 0));
  if (beats.length === 0) return {numerator: 4, denominator: 4};
  if (beats.length === 1) return {numerator: beats[0], denominator: units[0] ?? 4};
  const denominator = Math.max(4, ...units);
  return {numerator: beats.reduce((sum, count, index) => sum + count * denominator / (units[index] ?? 4), 0), denominator};
}

/** What holds from bar to bar of a part. */
export interface MusicXmlWalkState {
  divisions: number;
  /** The length of a bar by its meter, once one is stated. */
  barQuarters?: number;
}

/**
 * Walk one measure in document order with the one cursor `<backup>` and
 * `<forward>` move. Some files leave these out and write the voices one after
 * another: where that overfills the bar, each voice starts at its beginning.
 */
export function walkMusicXmlMeasure(
  measure: OrderedXmlNode,
  state: MusicXmlWalkState,
  emit?: (event: MusicXmlMeasureEvent) => void,
): Rational {
  const elements = childrenOf(measure);
  const hasMoves = elements.some((element) => {
    const tag = tagOf(element);
    return tag === 'backup' || tag === 'forward';
  });
  const oneCursor = fillsOneAfterAnother(elements, state) || hasMoves;
  let cursor = Rational.ZERO;
  const voiceCursors = new Map<string, Rational>();
  let maximum = Rational.ZERO;
  let lastOnset = Rational.ZERO;

  // Files that omit explicit <backup>/<forward> moves still commonly put a
  // direction or a second <attributes> after the preceding single voice. In
  // that compact form `cursor` remains at zero while `maximum` is the only
  // reliable musical position. Explicit moves, on the other hand, make the
  // document cursor authoritative (including after a backup).
  const declarationPosition = () => (oneCursor ? cursor : maximum);

  for (const element of elements) {
    const tag = tagOf(element);
    if (tag === 'attributes') {
      const divisions = childText(element, 'divisions');
      if (divisions != null) {
        state.divisions = requireNumber(divisions, '<divisions>') || 1;
      }
      emit?.({
        kind: 'attributes',
        node: element,
        atQuarters: declarationPosition(),
      });
      continue;
    }
    if (tag === 'backup' || tag === 'forward') {
      const duration = new Rational(
        requireNumber(childText(element, 'duration'), `<${tag}><duration>`),
        state.divisions,
      );
      cursor = tag === 'backup' ? cursor.sub(duration) : cursor.add(duration);
      if (cursor.lt(Rational.ZERO)) cursor = Rational.ZERO;
      if (cursor.gt(maximum)) maximum = cursor;
      continue;
    }
    if (tag === 'sound') {
      const tempo = attrsOf(element).tempo;
      if (tempo != null) {
        const offsetText = childText(element, 'offset');
        const offset = offsetText == null ? Rational.ZERO :
          new Rational(requireNumber(offsetText, '<sound><offset>'), state.divisions);
        emit?.({
          kind: 'tempo',
          bpm: requireNumber(tempo, '<sound tempo>'),
          atQuarters: declarationPosition().add(offset),
        });
      }
      emit?.({kind: 'sound', attributes: attrsOf(element), atQuarters: declarationPosition()});
      continue;
    }
    if (tag === 'direction') {
      const offsetText = childText(element, 'offset');
      const offset =
        offsetText == null
          ? Rational.ZERO
          : new Rational(requireNumber(offsetText, '<direction><offset>'), state.divisions);
      emit?.({kind: 'direction', node: element, atQuarters: declarationPosition().add(offset)});
      for (const sound of childList(element, 'sound')) {
        const tempo = attrsOf(sound).tempo;
        emit?.({kind: 'sound', attributes: attrsOf(sound), atQuarters: declarationPosition().add(offset)});
        if (tempo != null) {
          // MusicXML sound offsets override their enclosing direction offset.
          const soundOffsetText = childText(sound, 'offset');
          const soundOffset = soundOffsetText == null ? offset :
            new Rational(requireNumber(soundOffsetText, '<sound><offset>'), state.divisions);
          emit?.({
            kind: 'tempo',
            bpm: requireNumber(tempo, '<sound tempo>'),
            atQuarters: declarationPosition().add(soundOffset),
          });
        }
      }
      continue;
    }
    if (tag !== 'note') continue;

    const isGrace = childOf(element, 'grace') != null;
    const isChord = childOf(element, 'chord') != null;
    const isRest = childOf(element, 'rest') != null;
    const voiceLabel = childText(element, 'voice') ?? '1';
    const durationText = childText(element, 'duration');
    const durationQuarters =
      isGrace || durationText == null
        ? Rational.ZERO
        : new Rational(requireNumber(durationText, '<note><duration>'), state.divisions);
    const base = oneCursor ? cursor : (voiceCursors.get(voiceLabel) ?? Rational.ZERO);
    const onsetQuarters = isChord ? lastOnset : base;

    emit?.({
      kind: 'note',
      node: element,
      onsetQuarters,
      durationQuarters,
      isChord,
      isRest,
      isGrace,
      voiceLabel,
    });
    if (!isChord) lastOnset = onsetQuarters;
    if (!isChord && !isGrace) {
      const next = base.add(durationQuarters);
      if (oneCursor) cursor = next;
      else voiceCursors.set(voiceLabel, next);
      if (next.gt(maximum)) maximum = next;
    }
  }

  return maximum;
}

/** Whether the notes of a bar, one after another, fit into its meter. Notes the meter to `state`. */
function fillsOneAfterAnother(elements: readonly OrderedXmlNode[], state: MusicXmlWalkState): boolean {
  let {divisions} = state;
  let quarters = 0;
  for (const element of elements) {
    if (tagOf(element) === 'attributes') {
      divisions = Number(childText(element, 'divisions')) || divisions;
      const meter = readMeter(element);
      if (meter) state.barQuarters = meter.numerator * 4 / meter.denominator;
    } else if (tagOf(element) === 'note' && !childOf(element, 'chord') && !childOf(element, 'grace')) {
      quarters += Number(childText(element, 'duration') ?? 0) / divisions;
    }
  }
  return state.barQuarters !== undefined && quarters <= state.barQuarters + 1e-9;
}
