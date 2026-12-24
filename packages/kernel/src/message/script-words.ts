// What a script is told it lacks for a message it had no function for (DEC-190).

/** What can name a function: so no word of a message is ever read as more than a name. */
export const FUNCTION_NAME = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u;
/** Words of the language, and `eval`, by which a message finds the functions. */
const RESERVED = new Set('break case catch class const continue debugger default delete do else enum eval export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with'.split(' '));

/** The function a script needs to take a message of this selector, in words. `called` names those its host calls itself, which take no message. */
export function scriptHandlerFor(selector: string, first?: unknown, called: ReadonlySet<string> = new Set()): string {
  const alone = selector === 'symbol' && typeof first === 'string', word = alone ? first : selector;
  const own = selector === 'int' ? 'msg_int(n)' : selector === 'float' ? 'msg_float(x)'
    : !FUNCTION_NAME.test(word) || RESERVED.has(word) || called.has(word) ? undefined : alone || word === 'bang' ? `${word}()` : `${word}(…)`;
  return `what its code has a function for; this one needs ${own ? `function ${own} or ` : ''}function anything(word, …)`;
}
