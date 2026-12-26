import {describe, expect, it} from 'vitest';
import {detectFormat, loadScore, loadScoreFromUrl, parseMXL, serializeMIDI, type ScoreInput} from '../../src/io';
import {parseMIDI} from '../../src/io/formats/midi';
import {createParserWorker} from '../../src/io/worker-client';
import {handleParseRequest} from '../../src/io/worker-protocol';
import {strToU8, zipSync} from 'fflate';
import {TestWorker} from '../../../../test/worker';

const xml = (encoding: string) => `<?xml version="1.0" encoding="${encoding}"?>
<score-partwise version="4.0"><work><work-title>Prélude à l’été</work-title></work>
<part-list><score-part id="P1"><part-name>Flûte</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>
<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note></measure></part></score-partwise>`;
const single = (text: string) => Uint8Array.from(text, (letter) => letter === '’' ? 0x92 : letter.charCodeAt(0));
function wide(text: string, little: boolean): Uint8Array {
  const view = new DataView(new ArrayBuffer(text.length * 2));
  for (let index = 0; index < text.length; index++) view.setUint16(index * 2, text.charCodeAt(index), little);
  return new Uint8Array(view.buffer);
}
const names = async (input: ScoreInput) => { const score = await loadScore(input); return [score.metadata.title, score.parts[0].name]; };
const wanted = ['Prélude à l’été', 'Flûte'];

const ENCODED: [string, Uint8Array][] = [
  ['UTF-8', new TextEncoder().encode(xml('UTF-8'))],
  ['UTF-8 with a byte order mark', new TextEncoder().encode(`\uFEFF${xml('UTF-8')}`)],
  ['UTF-16 little endian', wide(`\uFEFF${xml('UTF-16')}`, true)],
  ['UTF-16 big endian', wide(`\uFEFF${xml('UTF-16')}`, false)],
  ['UTF-16 without a byte order mark', wide(xml('UTF-16'), true)],
  ['a declared Windows-1252', single(xml('windows-1252'))],
  ['a declared ISO-8859-1', single(xml('ISO-8859-1'))],
  ['Latin-1 that says it is UTF-8', single(xml('UTF-8'))],
  ['UTF-8 that says it is Latin-1', new TextEncoder().encode(xml('ISO-8859-1'))],
  ['UTF-8 that says it is ASCII', new TextEncoder().encode(xml('US-ASCII'))],
  ['an encoding of an unknown name', new TextEncoder().encode(xml('x-none'))],
];

describe('the characters of a score text', () => {
  it.each(ENCODED)('are read from %s', async (_, bytes) => {
    expect(detectFormat(bytes)).toBe('musicxml');
    expect(await names(bytes)).toEqual(wanted);
    expect(await names(bytes.slice().buffer)).toEqual(wanted);
    expect(await names(new Blob([bytes.slice().buffer]))).toEqual(wanted);
    const answer = await handleParseRequest({id: 1, action: 'parse', data: bytes.slice().buffer});
    expect(answer.ok && (answer.score as {metadata: {title: string}}).metadata.title).toBe(wanted[0]);
    const packed = zipSync({'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>'), 'score.xml': bytes});
    expect((await parseMXL(packed.slice().buffer)).metadata.title).toBe(wanted[0]);
  });

  it('are read from ABC in Latin-1, by its field or without one', async () => {
    const abc = 'X:1\nT:Auprès de ma blonde\nM:4/4\nL:1/4\nK:C\nCDEF|\n';
    expect((await loadScore(single(abc))).metadata.title).toBe('Auprès de ma blonde');
    expect((await loadScore(single(`%%abc-charset iso-8859-1\n${abc}`))).metadata.title).toBe('Auprès de ma blonde');
    expect((await loadScore(new TextEncoder().encode(abc))).metadata.title).toBe('Auprès de ma blonde');
  });
});

describe('a file from a form or from a drop', () => {
  const bytes = async () => serializeMIDI(await loadScore(xml('UTF-8'))).slice().buffer;

  it('is loaded by what it holds, whatever its name says', async () => {
    for (const name of ['song.mid', 'song', 'song.musicxml', 'No. 1 #2?.MID']) {
      expect((await loadScore(new File([await bytes()], name))).notes).toHaveLength(1);
    }
    expect((await loadScore(new File([xml('UTF-8')], 'Étude #3?.musicxml'))).metadata.title).toBe(wanted[0]);
  });

  it('is loaded by a worker', async () => {
    const worker = await TestWorker.run(() => import('../../src/io/worker'));
    const parser = createParserWorker(worker as unknown as Worker);
    expect((await parser.parse(new File([await bytes()], 'song.mid'))).notes).toHaveLength(1);
    parser.dispose();
  });

  it('is loaded from an address that names another format', async () => {
    const original = globalThis.fetch;
    const data = await bytes();
    globalThis.fetch = (async () => new Response(data)) as typeof fetch;
    try { expect((await loadScoreFromUrl('https://example.test/song.xml')).notes).toHaveLength(parseMIDI(data).notes.length); } finally { globalThis.fetch = original; }
  });
});
