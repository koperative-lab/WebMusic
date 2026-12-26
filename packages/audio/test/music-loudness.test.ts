// Loudness and true peak of real recordings, against what ffmpeg reads from the
// same files (its `ebur128` filter with `peak=true`, version 9.0.1, which gives
// one decimal). Sample peak and RMS come from the reference of the test music.
import {describe, expect, it} from 'vitest';
import {measureLoudness} from '../src/analyze';
import {loadClip} from '../src/io';
import {musicReference, readMusic} from '../../../test/music';

// Integrated loudness in LUFS and true peak in dBTP. For the two files without a
// true peak ffmpeg is up to 0.4 dB from the band-limited curve.
const LOUDNESS: ReadonlyArray<readonly [string, number, number | null]> = [
  ['flac/algeria-taqerabt.flac', -17.1, -4.1],
  ['flac/bach-art-of-fugue-contrapunctus-9.flac', -19.0, -1.5],
  ['flac/gardel-pobre-madrecita.flac', -14.2, -1.3],
  ['flac/grieg-hall-of-the-mountain-king.flac', -29.4, -12.9],
  ['flac/home-resting-state-24.flac', -13.2, -0.3],
  ['flac/kerosyn-sweet-kiss-of-temptation.flac', -10.1, -0.7],
  ['flac/king-oliver-dippermouth-blues.flac', -19.9, -5.1],
  ['flac/laucke-danza.flac', -13.2, 0.1],
  ['flac/mills-red-wing-dobro.flac', -18.5, -2.0],
  ['flac/odisha-patua-gita.flac', -9.4, -1.0],
  ['flac/panigrahi-kitchenware-beat.flac', -15.9, null],
  ['flac/perez-electric-guitar-improvisation.flac', -28.7, -5.2],
  ['flac/square-punch-thundercat.flac', -7.1, 0.4],
  ['flac/tanzania-ngoma-dance-song.flac', -13.0, -3.6],
  ['mp3/andrus-farruca-improv.mp3', -18.0, -1.2],
  ['mp3/caruso-rossini-la-danza.mp3', -26.6, -5.4],
  ['mp3/chopin-waltz-op69-no1.mp3', -23.5, -6.6],
  ['mp3/fitzpatrick-irish-jigs.mp3', -13.2, 0.2],
  ['mp3/freak-fandango-no-means-no.mp3', -5.8, 1.3],
  ['mp3/fupi-glitch-stairs.mp3', -7.5, 1.3],
  ['mp3/juan-rodriguez-webmaster.mp3', -9.1, 0.2],
  ['mp3/lorca-trap-beat.mp3', -8.4, 1.1],
  ['mp3/mamie-smith-the-road-is-rocky.mp3', -21.6, -1.6],
  ['mp3/odjb-livery-stable-blues.mp3', -15.3, -2.7],
  ['mp3/sousa-king-cotton-march.mp3', -28.2, -7.6],
  ['mp3/sowa-the-king-party.mp3', -8.0, 0.4],
  ['mp3/uoki-toki-mail-from-1980.mp3', -16.4, -8.4],
  ['mp3/vukodlak-burnt-horizon.mp3', -6.9, 0.5],
  ['ogg/apoapsis-levitation.ogg', -14.5, -0.3],
  ['ogg/brock-djembe-discipline.ogg', -19.4, -3.9],
  ['ogg/cole-birds-string-quartet.ogg', -23.9, -6.1],
  ['ogg/coleman-harvest-home.ogg', -13.6, -4.1],
  ['ogg/dark-opera-winterframes.ogg', -6.7, 1.6],
  ['ogg/fantasy-musica-desert-01.ogg', -11.2, -0.1],
  ['ogg/halcyon-slam-funk.ogg', -10.1, 0.2],
  ['ogg/lully-bourree.oga', -20.6, -6.7],
  ['ogg/mintodog-jazzy-battle-theme.ogg', -10.4, -0.8],
  ['ogg/odonnell-upon-womans-love.ogg', -9.9, 0.4],
  ['ogg/sarna-acapulco-sunset.ogg', -10.6, 1.3],
  ['ogg/the-mora-kretiko-syrto.ogg', -21.8, -3.9],
  ['ogg/tozan-jaoan.ogg', -34.1, null],
  ['ogg/zanahary-cloud-rap-beat.ogg', -17.8, -3.4],
  ['opus/arrizabalaga-martinez-saxophone-duo.opus', -23.8, -8.2],
  ['opus/cloudkicker-here-wait-a-minute.opus', -9.3, 0.5],
  ['opus/guadeloupe-traditional-ensemble.opus', -11.2, 1.1],
  ['opus/haydn-lark-quartet-finale.opus', -20.3, -3.4],
  ['opus/hydrogene-perilous-dungeon.opus', -10.7, 0.1],
  ['opus/jan-sepulon-o-pali-e-ijo-sina.opus', -12.5, 0.0],
  ['opus/matcukito-kioto-c152-longest-night.opus', -6.2, 2.3],
  ['opus/peritune-amenoshita.opus', -7.5, 1.0],
  ['opus/pianoboy-ya-mozhu-vse.opus', -5.1, 2.0],
  ['opus/reid-jazz-funk-no-1.opus', -14.5, 0.3],
  ['opus/sonny-young-lets-party.opus', -18.8, -2.2],
  ['opus/soundaudio-forest.opus', -12.7, 0.1],
  ['opus/verdi-celeste-aida-caruso.opus', -13.3, -3.4],
  ['wav/chiptune-adventures-stage-1.wav', -11.6, 0.0],
  ['wav/djent-riff.wav', -8.1, -1.0],
  ['wav/galician-alborada-bagpipes.wav', -16.9, 1.5],
  ['wav/hausa-emirate-turbaning-music.wav', -13.5, -0.5],
  ['wav/hernandez-brothers-songo.wav', -19.0, -5.8],
  ['wav/hop-marjanneke-recorder.wav', -12.6, -1.6],
  ['wav/kharaharapriya-carnatic-violin.wav', -17.7, 0.0],
  ['wav/liv-antes-polska-nyckelharpa.wav', -21.3, -8.2],
  ['wav/mosquito-parade-cylinder.wav', -17.7, -2.9],
  ['wav/paganini-caprice-20-four-microphones.wav', -28.3, -21.1],
  ['wav/rock-and-roll-guitar-lick.wav', -10.7, 0.0],
  ['wav/samba-lets-party.wav', -19.3, -2.2],
  ['wav/sousa-glory-of-the-yankee-navy.wav', -16.7, 0.0],
];

describe('the loudness of real recordings', () => {
  it.each(LOUDNESS)('measures %s as ffmpeg does', async (file, integrated, truePeak) => {
    const clip = await loadClip(readMusic(file).buffer as ArrayBuffer);
    const {integratedLufs, truePeakDb, samplePeakDb, rms} = measureLoudness(clip.channels()!, clip.sampleRate);
    const {peak, rms: power} = musicReference[file];
    expect(Math.abs(integratedLufs - integrated)).toBeLessThan(.15); // 0.1 LU, and the rounding of one decimal.
    if (truePeak !== null) expect(Math.abs(truePeakDb - truePeak)).toBeLessThan(.15);
    expect(Math.abs(samplePeakDb - 20 * Math.log10(peak))).toBeLessThan(.1);
    expect(Math.abs(20 * Math.log10(rms / power))).toBeLessThan(.1);
  });
});
