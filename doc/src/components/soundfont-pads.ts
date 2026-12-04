// The pads of a note grid read from a SoundFont preset: one pad per sound the
// preset plays, in key order from the bottom-left pad, each named as the file
// names it. A pad beyond the preset's sounds is left without one, so the grid
// draws it idle. Only the preset's zones are read; no audio is decoded.
import type {NoteInputPad} from '@webmusic/score/play/element';

interface Zone { readonly key: number; readonly instrument: string; readonly sample: string }

/** The chunks of the SoundFont's `pdta` list, by their four-letter IDs. */
function chunks(view: DataView): Map<string, {at: number; size: number}> {
  const found = new Map<string, {at: number; size: number}>();
  const id = (at: number) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  // RIFF, then LIST chunks; the `pdta` list holds the preset, instrument and sample headers.
  for (let at = 12; at + 8 <= view.byteLength;) {
    const size = view.getUint32(at + 4, true);
    if (id(at) === 'LIST' && id(at + 8) === 'pdta') {
      for (let inner = at + 12; inner + 8 <= at + 8 + size;) {
        const length = view.getUint32(inner + 4, true);
        found.set(id(inner), {at: inner + 8, size: length});
        inner += 8 + length + (length % 2);
      }
    }
    at += 8 + size + (size % 2);
  }
  return found;
}

/** The sounds of one preset, each at the lowest key of its zone. */
function zones(buffer: ArrayBuffer, bank: number, program: number): Zone[] {
  const view = new DataView(buffer);
  const pdta = chunks(view);
  const need = (name: string) => { const chunk = pdta.get(name); if (!chunk) throw new Error(`The SoundFont has no ${name} chunk.`); return chunk; };
  const [phdr, pbag, pgen, inst, ibag, igen, shdr] = ['phdr', 'pbag', 'pgen', 'inst', 'ibag', 'igen', 'shdr'].map(need) as [ReturnType<typeof need>, ...ReturnType<typeof need>[]];
  const text = (at: number) => { let name = ''; for (let i = 0; i < 20; i++) { const code = view.getUint8(at + i); if (!code) break; name += String.fromCharCode(code); } return name.trim(); };
  const bagOf = (chunk: {at: number}, record: number, size: number, offset: number) => view.getUint16(chunk.at + record * size + offset, true);
  /** The generators of each zone of a bag range: key range (43), instrument (41) and sample (53). */
  const generators = (bag: {at: number}, gen: {at: number}, from: number, to: number) => {
    const list: {keys?: [number, number]; instrument?: number; sample?: number}[] = [];
    for (let zone = from; zone < to; zone++) {
      const first = view.getUint16(bag.at + zone * 4, true), last = view.getUint16(bag.at + (zone + 1) * 4, true);
      const entry: {keys?: [number, number]; instrument?: number; sample?: number} = {};
      for (let g = first; g < last; g++) {
        const at = gen.at + g * 4, operator = view.getUint16(at, true);
        if (operator === 43) entry.keys = [view.getUint8(at + 2), view.getUint8(at + 3)];
        else if (operator === 41) entry.instrument = view.getUint16(at + 2, true);
        else if (operator === 53) entry.sample = view.getUint16(at + 2, true);
      }
      list.push(entry);
    }
    return list;
  };
  const presets = phdr.size / 38;
  for (let p = 0; p < presets - 1; p++) {
    if (bagOf(phdr, p, 38, 20) !== program || bagOf(phdr, p, 38, 22) !== bank) continue;
    const found: Zone[] = [];
    for (const zone of generators(pbag, pgen, bagOf(phdr, p, 38, 24), bagOf(phdr, p + 1, 38, 24))) {
      if (zone.instrument === undefined) continue;
      const instrument = zone.instrument;
      for (const part of generators(ibag, igen, bagOf(inst, instrument, 22, 20), bagOf(inst, instrument + 1, 22, 20))) {
        if (part.sample === undefined) continue;
        const [low] = part.keys ?? zone.keys ?? [0, 127];
        found.push({key: low, instrument: text(inst.at + instrument * 22), sample: text(shdr.at + part.sample * 46)});
      }
    }
    return found;
  }
  throw new Error(`The SoundFont has no preset ${bank}:${program}.`);
}

/** Names with what every one of them shares at the start and the end taken off, as `808-KIK 1-D` → `KIK 1`. */
function distinct(names: readonly string[]): string[] {
  if (names.length < 2) return [...names];
  let start = 0, end = 0;
  const shortest = Math.min(...names.map((name) => name.length));
  while (start < shortest && names.every((name) => name[start] === names[0]![start])) start += 1;
  while (end < shortest - start && names.every((name) => name[name.length - 1 - end] === names[0]![names[0]!.length - 1 - end])) end += 1;
  return names.map((name) => name.slice(start, name.length - end).replace(/^[\s\-_]+|[\s\-_]+$/g, '') || name);
}

/**
 * Pads for a grid of `count` cells from one preset of the SoundFont at `url`:
 * its sounds in key order, named by their instruments when those differ and
 * by their samples when one instrument holds them all.
 */
export async function soundFontPads(url: string, options: {bank?: number; program?: number; count?: number; signal?: AbortSignal} = {}): Promise<NoteInputPad[]> {
  const response = await fetch(url, options.signal ? {signal: options.signal} : {});
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const found = zones(await response.arrayBuffer(), options.bank ?? 0, options.program ?? 0);
  const byKey = new Map<number, Zone>();
  for (const zone of found.sort((a, b) => a.key - b.key)) if (!byKey.has(zone.key)) byKey.set(zone.key, zone);
  const sounds = [...byKey.values()].slice(0, options.count ?? 30);
  const oneInstrument = new Set(sounds.map((zone) => zone.instrument)).size === 1;
  const names = distinct(sounds.map((zone) => oneInstrument ? zone.sample : zone.instrument));
  return sounds.map((zone, index) => ({midi: zone.key, label: names[index]!}));
}
