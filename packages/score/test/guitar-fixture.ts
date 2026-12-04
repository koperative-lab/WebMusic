// A small deterministic MusicXML guitar part for automated tests only: two bars
// marked with every technique the model holds (DEC-130). Documentation and
// demos use Arabesque No. 1; this fixture never leaves the test suite.

/** A quarter note of a guitar part, with what its notations say. */
function note(step: string, octave: number, notations = '', alter = 0): string {
  return `<note><pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>
    <duration>1</duration><voice>1</voice><type>quarter</type>${notations ? `<notations>${notations}</notations>` : ''}</note>`;
}
const words = (text: string, dashes?: string) => `<direction placement="above"><direction-type><words>${text}</words></direction-type>
  ${dashes ? `<direction-type><dashes type="${dashes}" number="1"/></direction-type>` : ''}</direction>`;
const stopDashes = '<direction><direction-type><dashes type="stop" number="1"/></direction-type></direction>';
const place = (string: number, fret: number, more = '') => `<technical><string>${string}</string><fret>${fret}</fret>${more}</technical>`;

/** Two bars of a guitar part marked with every technique the model holds. */
export const GUITAR = `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
    ${words('P.M.', 'start')}
    ${note('E', 3, place(4, 2, '<hammer-on type="start">H</hammer-on>'))}
    ${note('F', 3, place(4, 4, '<hammer-on type="stop"/><pull-off type="start">P</pull-off>'), 1)}
    ${stopDashes}
    ${note('E', 3, `${place(4, 2, '<pull-off type="stop"/>')}<slide type="start" line-type="solid"/>`)}
    ${note('G', 3, `${place(4, 5)}<slide type="stop" line-type="solid"/>`)}
  </measure><measure number="2">
    ${note('B', 3, place(3, 4, '<bend><bend-alter>2</bend-alter></bend><bend><bend-alter>-2</bend-alter><release/></bend>'))}
    ${words('let ring')}
    ${note('E', 4, place(2, 5))}
    ${note('E', 5, place(1, 12, '<harmonic><natural/></harmonic>'))}
    ${note('A', 4, `<ornaments><wavy-line type="start"/><wavy-line type="stop"/></ornaments>${place(1, 5)}`)}
  </measure></part></score-partwise>`;

