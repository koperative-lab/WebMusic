import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {musicFiles, readMusic} from '../../../../test/music';
import {Rational} from '../../src/core';
import {loadScore} from '../../src/io';
import {ScorePlayer, type HeadlessSynth} from '../../src/play/headless';
import {ScoreTimeline} from '../../src/play/headless/score-timeline';
import {scoreToNoteSequence, secondsToQuarters} from '../../src/view/core/note-sequence';

/**
 * What each file sounds, read without this library: MIDI with mido, MusicXML
 * from its elements with the tempi of the file. The number of notes, the sums
 * in seconds of their starts and of their ends, and the sum of MIDI number
 * times start, which moves when a pitch goes to another place. Repeats are not
 * played out and grace notes take no time, as in the player's defaults; the five
 * cue notes of Satie are written to be silent.
 *
 * Tempi of all parts count. In bars 237 to 239 of Weber the piano has twice
 * what the metre holds; the next bar begins where that of the clarinet ends.
 */
const HEARD: Record<string, readonly [notes: number, starts: number, ends: number, pitchTimesStart: number]> = {
  'midi/albeniz-rumores-de-la-caleta.mid': [1428, 185781.7, 186388.93, 11270409.61],
  'midi/allegri-miserere.mid': [1549, 1059468.75, 1064925.75, 67081477.25],
  'midi/amazing-grace-bagpipe.mid': [115, 3978.66, 4050.52, 254898.25],
  'midi/aureolus-chiptune-title-screen.mid': [1176, 29039.97, 29268.89, 1717313.03],
  'midi/banzai-bushi-shamisen.mid': [41, 251.25, 264.45, 14629.65],
  'midi/groove-highlife-drum-kit.mid': [1371, 64521.37, 64647.95, 2726313.44],
  'midi/hall-tenth-regiment-march.mid': [6236, 593933.51, 595855.58, 40315734.0],
  'midi/komiku-disco-challenge.mid': [2220, 82242.99, 82618.79, 5194226.84],
  'midi/korp-ambiguity.mid': [2957, 451240.19, 453077.74, 25369645.45],
  'midi/malandro-math-metal.mid': [3821, 268115.52, 268881.45, 12858227.51],
  'midi/malandro-overture-2021.mid': [3867, 353201.04, 354075.65, 18902361.86],
  'midi/matsurika-jasmine-flower.mid': [1029, 30549.91, 31138.06, 1821784.15],
  'midi/schubert-erlkoenig.mid': [5567, 650760.23, 651791.69, 40693465.49],
  'midi/scott-frog-legs-rag.mid': [4848, 426652.37, 427864.88, 27703973.84],
  'midi/shuffle-blues-in-e.mid': [642, 17478.17, 17772.68, 903637.07],
  'midi/tozan-caribbean-steel-drums.mid': [511, 12365.92, 12527.78, 678045.42],
  'midi/vivaldi-spring-allegro.mid': [3173, 280730.8, 281406.71, 19185000.66],
  'musicxml/corelli-trio-sonata-op3-no1-grave.musicxml': [238, 8421.5, 8646.0, 540385.0],
  'musicxml/galician-moinheira-de-albite.musicxml': [91, 731.4, 747.6, 47021.55],
  'musicxml/irish-meeting-of-the-waters.musicxml': [242, 4633.53, 4825.5, 287522.19],
  'musicxml/linh-huong-ben-em-nhung-anh-nho-ai-2-step.musicxml': [1409, 109449.1, 110375.16, 6100181.93],
  'musicxml/linh-huong-ca-phe-sang-pho-co-bossa.musicxml': [1561, 142417.35, 143505.88, 8227128.24],
  'musicxml/luca-gloria-q15.musicxml': [755, 66604.91, 67108.91, 4207221.55],
  'musicxml/mack-general-grants-march.musicxml': [910, 39050.96, 39371.92, 2378615.62],
  'musicxml/mozart-kv265-variations.musicxml': [644, 25732.19, 25924.94, 1736324.42],
  'musicxml/mozart-voi-che-sapete.musicxml': [1218, 88286.82, 88778.52, 5704181.06],
  'musicxml/sor-op35-no7-guitar-study.musicxml': [828, 38543.25, 38814.5, 2176227.62],
  'musicxml/stickflow-samba-groove-906.musicxml': [30, 36.33, 41.33, 2562.67],
  'musicxml/tagore-tumi-robe-nirobe.musicxml': [225, 16303.21, 16449.64, 1117826.13],
  'musicxml/von-tilzer-ragtime-goblin-man.musicxml': [1192, 52897.0, 53283.0, 3240783.71],
  'musicxml/wand-dallas-blues.musicxml': [751, 35019.83, 35422.5, 2152501.29],
  'mxl/boulanger-demain-fera-un-an.mxl': [2538, 640000.86, 642663.14, 40987864.31],
  'mxl/burleigh-go-down-moses.mxl': [888, 74299.0, 75225.0, 4551369.75],
  'mxl/coleridge-taylor-too-late-for-love.mxl': [1738, 188056.12, 189241.12, 11396256.38],
  'mxl/gonzaga-feijoada-do-brasil.mxl': [1026, 29761.71, 30005.79, 1853654.87],
  'mxl/johnson-lift-every-voice.mxl': [388, 9162.0, 9349.0, 551564.75],
  'mxl/joplin-please-say-you-will.mxl': [1107, 87971.0, 88742.5, 5292688.0],
  'mxl/jung-lee-sujecheon-ensemble.mxl': [1706, 552897.02, 555396.21, 38317728.12],
  'mxl/liliuokalani-aloha-oe.mxl': [458, 14538.33, 14767.67, 873943.0],
  'mxl/lusitano-allor-che-ignuda.mxl': [385, 17204.38, 17454.38, 1044537.33],
  'mxl/obradors-del-cabello-mas-sutil.mxl': [504, 17605.09, 17756.73, 1183896.71],
  'mxl/saint-georges-quartet-op1-no4.mxl': [2383, 320695.62, 321613.62, 20821462.88],
  'mxl/satie-je-te-veux.mxl': [1065, 90359.84, 91173.27, 5250729.45],
  'mxl/tegner-betlehems-stjarna.mxl': [263, 6631.58, 6894.21, 412152.63],
  'mxl/weber-clarinet-concertino.mxl': [4663, 1385777.94, 1387672.19, 86334893.03],
  'mxl/webern-dormi-jesu.mxl': [92, 1930.28, 1990.56, 129931.94],
  'mxl/wolf-italian-serenade.mxl': [5876, 1012532.76, 1013798.46, 63110029.22],
};

interface Attack {midi: number; time: number; duration: number}

/** A synth that takes attacks ahead of time and keeps what it was given. */
function recorder(): HeadlessSynth & {attacks: Attack[]} {
  const attacks: Attack[] = [];
  return {
    attacks,
    connect() {},
    disconnect() {},
    supportsScheduledCancellation: true,
    noteOn(midi, _velocity, time, duration) {
      const attack = {midi, time, duration};
      attacks.push(attack);
      return attack;
    },
    noteOff() {},
    noteOffById() {},
    cancelScheduledNote(attack, time) { if (time <= (attack as Attack).time) attacks.splice(attacks.indexOf(attack as Attack), 1); },
  };
}

/** An AudioContext whose clock goes with the test's timers. */
function audio() {
  let now = 0;
  const param = () => ({value: 0, setValueAtTime() { return this; }, linearRampToValueAtTime() { return this; }, exponentialRampToValueAtTime() { return this; }, cancelScheduledValues() { return this; }});
  const node = (): object => ({gain: param(), pan: param(), connect: () => node(), disconnect() {}});
  return {
    context: {get currentTime() { return now; }, state: 'running', sampleRate: 44100, destination: {}, resume: async () => {}, createGain: node, createStereoPanner: node} as unknown as AudioContext,
    now: () => now,
    run(milliseconds: number) { for (let step = 0; step < milliseconds; step++) { now += 0.001; vi.advanceTimersByTime(1); } },
  };
}

const files = ['midi', 'musicxml', 'mxl'].flatMap(musicFiles);

describe('playback of real music', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(files)('sounds what other programs read: %s', async (file) => {
    const notes = new ScoreTimeline(await loadScore(readMusic(file))).prepare();
    const sum = (value: (note: (typeof notes)[number]) => number) => notes.reduce((total, note) => total + value(note), 0);
    const [count, starts, ends, pitches] = HEARD[file];
    expect(notes.length).toBe(count);
    expect(Math.abs(sum((note) => note.start) - starts)).toBeLessThan(0.05);
    expect(Math.abs(sum((note) => note.end) - ends)).toBeLessThan(0.05);
    // The keys of drums without a pitch of their own are the reader's choice.
    if (!file.includes('stickflow')) expect(Math.abs(sum((note) => note.midi * note.start) - pitches)).toBeLessThan(3);
  });

  it.each(files)('places every bar, tempo and metre, and comes back: %s', async (file) => {
    const score = await loadScore(readMusic(file));
    const {timeMap} = score;
    const sequence = scoreToNoteSequence(score);
    const places = [...timeMap.tempi, ...timeMap.meters].map(({atQuarters}) => atQuarters).concat(score.measures.map(({onsetQuarters}) => onsetQuarters));
    for (const place of places.flatMap((quarters) => [quarters, quarters.add(new Rational(1, 3))])) {
      const seconds = timeMap.quartersToSeconds(place);
      expect(timeMap.secondsToQuarters(seconds).toFloat()).toBeCloseTo(place.toFloat(), 2);
      expect(secondsToQuarters(sequence.tempos, seconds)).toBeCloseTo(place.toFloat(), 6);
      if (place.lt(score.durationQuarters)) expect(timeMap.mbsToQuarters(timeMap.quartersToMBS(place)).eq(place)).toBe(true);
    }
    expect(sequence.notes.every((note, index) => note.endTime >= note.startTime && (!index || note.startTime >= sequence.notes[index - 1].startTime))).toBe(true);
  });

  it.each(files)('seeks before a change of tempo and loops over it: %s', async (file) => {
    const score = await loadScore(readMusic(file));
    const notes = new ScoreTimeline(score).prepare();
    const {tempi} = score.timeMap;
    // The tempo in the middle of the piece, or its middle.
    const change = tempi.length > 1 ? score.timeMap.quartersToSeconds(tempi[tempi.length >> 1].atQuarters) : score.durationSeconds / 2;
    /** What sounds from one place to another: what is held there, clipped, and what begins. */
    const between = (from: number, to: number, after = 0) => notes.filter((note) => note.start < to - 1e-6 && note.end > from + 1e-6)
      .map((note) => ({midi: note.midi, at: Math.max(0, note.start - from) + after, duration: Math.min(note.end, to) - Math.max(note.start, from)}));
    const synth = recorder();
    const clock = audio();
    const player = new ScorePlayer(score, {audioContext: clock.context, synth, reverb: false});
    /** Every expected note once, at its place to 2 ms, a step of this clock, and nothing else. */
    const check = (wanted: ReturnType<typeof between>, origin: number, until: number) => {
      const heard = synth.attacks.map((attack) => ({...attack, at: attack.time - origin}));
      const missing = wanted.filter(({midi, at}) => {
        if (at > until) return false;
        const index = heard.findIndex((attack) => attack.midi === midi && Math.abs(attack.at - at) < 0.0021);
        if (index >= 0) heard.splice(index, 1);
        return index < 0;
      });
      expect({missing, extra: heard.filter(({at}) => at < until)}).toEqual({missing: [], extra: []});
    };

    const from = Math.max(0, change - 0.6);
    await player.seek(from);
    await player.play();
    let origin = clock.now();
    clock.run(1300);
    check(between(from, from + 2), origin, 1.2877);
    player.pause();

    synth.attacks.length = 0;
    const [start, end] = [Math.max(0, change - 0.3), Math.min(score.durationSeconds, change + 0.3)];
    player.setLoop(start, end);
    await player.seek(start);
    await player.play();
    origin = clock.now();
    clock.run(1300);
    check([0, 1, 2].flatMap((pass) => between(start, end, pass * (end - start))), origin, 2 * (end - start) + 0.0537);
    player.dispose();
  });
});
