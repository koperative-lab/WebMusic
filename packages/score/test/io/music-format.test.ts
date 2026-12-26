import {afterEach, describe, expect, it, vi} from 'vitest';
import {scoreNotes} from '../../src/core';
import {loadScore, loadScoreFromUrl} from '../../src/io';
import {createParserWorker} from '../../src/io/worker-client';
import {musicFiles, readMusic} from '../../../../test/music';

afterEach(() => vi.unstubAllGlobals());
const bytes = (text: string) => new TextEncoder().encode(text);
const serve = (body: Uint8Array) => vi.stubGlobal('fetch', async () => new Response(body as unknown as BodyInit));
const noise = Uint8Array.from({length: 5000}, (_, index) => (index * 7919 + 13) * 31 % 256);
const [midi, musicxml, mxl, abc] = ['midi', 'musicxml', 'mxl', 'abc'].map((format) => musicFiles(format)[0]!);

describe('what a score file is', () => {
  it.each([[midi, 'tune.musicxml'], [musicxml, 'tune.abc'], [mxl, 'tune.xml'], [mxl, 'tune.mid'], [abc, 'tune'], [midi, 'tune']])('%s served as %s loads', async (file, name) => {
    const music = readMusic(file!);
    serve(music);
    const notes = scoreNotes(await loadScore(music)).length;
    expect(notes).toBeGreaterThan(0);
    expect(scoreNotes(await loadScoreFromUrl(`/${name}`))).toHaveLength(notes);
    const parser = createParserWorker();
    expect(scoreNotes(await parser.loadFromUrl(`/${name}`))).toHaveLength(notes);
    parser.dispose();
  });

  it.each([
    ['an empty file', new Uint8Array(0), /empty/],
    ['a web page', bytes('\n<!DOCTYPE html><html><body>Not found</body></html>'), /web page/],
    ['an error in JSON', bytes('{"error": "not found"}'), /not a score/],
    ['words', bytes('File not found. Please ask again.'), /not a score/],
    ['noise', noise, /not a score/],
    ['an MP3', readMusic(musicFiles('mp3')[0]!), /not a score/],
    ['a WAV', readMusic(musicFiles('wav')[0]!), /not a score/],
  ])('%s is refused, not read as a silent ABC tune', async (_, body, message) => {
    await expect(loadScore(body)).rejects.toThrow(message);
    serve(body);
    await expect(loadScoreFromUrl('/tune')).rejects.toThrow(message);
  });

  it.each([['an empty file', new Uint8Array(0), /empty/], ['a web page', bytes('<html></html>'), /web page/], ['noise', noise, /not a score/]])('%s named .abc is refused', async (_, body, message) => {
    serve(body);
    await expect(loadScoreFromUrl('/tune.abc')).rejects.toThrow(message);
  });

  it('says of a compressed score that was cut off that the file is damaged', async () => {
    const music = readMusic(mxl!);
    for (const part of [0.1, 0.5, 0.99]) await expect(loadScore(music.slice(0, music.length * part))).rejects.toThrow('This compressed MusicXML (.mxl) file is damaged or incomplete');
  });

  it('reads a scrap of ABC as text, by its name and by its fields', async () => {
    expect(scoreNotes(await loadScore('CDE'))).toHaveLength(3);
    expect(scoreNotes(await loadScore(bytes('% a tune\nX:1\nK:C\nCDE')))).toHaveLength(3);
    serve(bytes('CDE'));
    expect(scoreNotes(await loadScoreFromUrl('/scrap.abc'))).toHaveLength(3);
  });
});
