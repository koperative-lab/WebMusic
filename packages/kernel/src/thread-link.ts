// The page's end of an exchange with another thread that runs an author's code:
// a Worker with a script or a drawing, or a processor on the audio thread.
// Neither end waits for the other: code that sends without end fills the
// page's queue, a graph that sends to code that never returns fills the
// thread's, and a page with a full queue answers nobody. So each end counts
// what the other has not taken yet. At MAX_WAITING_MESSAGES the exchange is
// cut: what waits is dropped, the author is told, and both ends begin again at
// nothing, the thread once it has come to the end of its queue. The page takes
// what arrives a turn at a time, and keeps what is more than the thread needs
// ahead, for only what is still here can be dropped.
//
// A processor gets at once what the graph sends of itself, however much it is:
// a note must not sound before the table it plays, nor a render begin without
// one. Only what comes of what a thread said waits here, and that is all there
// is of a loop.
//
// What is sent after the cut finds both ends new, so the next message always
// passes. Not one of the descent that filled the queue: that is over as a
// whole, for a loop through a timer or another script has thousands of them
// under way, and would begin again with those. So each end says to the other
// what a message descends from (`cascade.ts`). Code that waits for something
// before it answers cannot say it. After a flood of such answers the exchange
// rests, and what threads bring about meanwhile is dropped, until none is
// under way.
//
// The thread's end is in `message/worker-link.ts` and `processor/worklet.ts`.
// A Worker's is always of this build. A processor's is in the author's worklet
// file, which may have been built with an earlier kit, and that never says what
// it has come to. This one says first that it does; until the page has heard
// it, everything is handed over at once and nothing is cut for what waits there.

import {MANY, MAX_WAITING_MESSAGES, MessageStackOverflowError, comesOfThread, descent, endThoseWithMany, hear, isOver} from './module/cascade';
import {Turns} from './turns';
import {wakeEvery} from './wake';
import {weigh} from './weigh';

/**
 * What crosses between the page and a thread: its `type` says what it is. What
 * the author's code or the graph brings about has a `cost`, by which it is
 * counted, and goes when the exchange is cut; `from` is the number of the
 * descent it is of. An answer the page waits for has none, and stays. `taken`
 * and `handled` tell the other end the `amount` that was taken there.
 */
export interface ThreadData { readonly type?: unknown; readonly cost?: unknown; readonly from?: unknown; readonly [key: string]: unknown }

/** The page's side of a Worker or of a processor's port. */
export interface ThreadPort {
  onmessage: ((event: {data: unknown}) => void) | null;
  postMessage(data: unknown, transfer?: readonly unknown[]): void;
}

/** A message counts as one more for each so many bytes, so that a queue of long ones stays within some 100 MB. */
export const LONG_MESSAGE = 1024;
/** Each end says what it has taken after so much of it. */
export const TAKEN_STEP = 250;
/** How much is handed to the thread ahead of what it says it has come to; the rest waits here. */
const AHEAD = 1000;

/** Why the exchange was cut, in the words both ends use. */
export const MOST_WAITED = `More than ${MAX_WAITING_MESSAGES} messages were waiting`;
/** So many bytes may wait. A message that takes more by itself is refused, and the exchange goes on. */
export const MOST_BYTES = MAX_WAITING_MESSAGES * LONG_MESSAGE;
export const TOO_LONG = `A message holds as much as ${MAX_WAITING_MESSAGES} others, which is more than may wait; it probably grows each time the graph feeds back into itself.`;

/** First in, first out, without moving the rest at every step. */
class Queue<T> {
  #items: (T | undefined)[] = [];
  #next = 0;
  get length(): number { return this.#items.length - this.#next; }
  push(item: T): void { this.#items.push(item); }
  shift(): T {
    const item = this.#items[this.#next]!;
    this.#items[this.#next++] = undefined;
    if (!this.length || this.#next > 10_000) { this.#items.splice(0, this.#next); this.#next = 0; }
    return item;
  }
  /** Take out every item `which` returns true for. */
  drop(which: (item: T) => boolean): T[] {
    const out: T[] = [], items = this.#items.slice(this.#next) as T[];
    this.#items = items.filter(item => !which(item) || (out.push(item), false));
    this.#next = 0;
    return out;
  }
}

/** What the page says to the thread, or will. */
interface Told {
  readonly data: ThreadData;
  readonly cost: number;
  readonly transfer?: readonly unknown[];
  /** True when it comes of what a thread said. */
  readonly heard?: boolean;
}

/** What a `ThreadLink` needs: the thread, and who hears it. */
export interface ThreadLinkOptions {
  readonly port: ThreadPort;
  /** What runs there, as an error names it: `script`, `drawing` or `processor`. */
  readonly name: string;
  /** Takes what the thread says, in order and a turn at a time. */
  readonly take: (data: ThreadData) => void;
  /** True for a thread that is known to say what it has come to; another is taken to do so once it has. */
  readonly counts?: boolean;
  /** What waits here while the thread is behind: `all` by default, only what is `heard` of a thread, or `none`. */
  readonly holds?: 'all' | 'heard' | 'none';
  /** Told, as soon as it arrives, of what only a thread that takes its messages says: while that comes, its code returns. */
  readonly arrived?: (data: ThreadData) => void;
  /** Told of a limit that was passed. */
  readonly fail: (error: Error) => void;
}

/** How often the page looks after messages that a turn left, in milliseconds: as often as its clocks, on whose tick it runs. */
const LOOK = 15;
/** Cut again so soon after it began anew, or after it took more than this share of the page's time since, the exchange rests as well. */
const SOON = 5000, SHARE = 0.1;
/** How long it rests, in milliseconds: longer each time, and as long as it took to fill the queue, for that is how long another thread needs to empty its own. */
const REST = 250, LONGEST = 5000;

/** The page's end of a thread that runs an author's code. */
export class ThreadLink {
  readonly #options: ThreadLinkOptions;
  readonly #port: ThreadPort;
  readonly #turns = new Turns();
  readonly #inbox = new Queue<ThreadData>();
  readonly #outbox = new Queue<Told>();
  #working = false;
  /** Whether the thread says what it has come to. */
  #counts: boolean;
  /** The cost of what the thread was told and has not come to, and of the part that was handed to it. */
  #waiting = 0;
  #ahead = 0;
  /** Since when many wait. */
  #many?: number;
  /** The cost of what was taken since the thread was last told so. */
  #taken = 0;
  /** From a cut until the thread has come to the end of its queue: what it says meanwhile is of before. */
  #draining = false;
  /** While the graph still delivers what was cut. */
  #dropping = false;
  #began = -Infinity;
  /** How long the page has worked on what arrived since it began. */
  #worked = 0;
  #pause = 0;
  #rest?: ReturnType<typeof setTimeout>;
  /** Parameter values that found no room: state, which is late but not lost. */
  #values?: Record<string, unknown>;
  #ended = false;
  #look?: () => void;

  constructor(options: ThreadLinkOptions) {
    this.#options = options;
    this.#counts = options.counts === true;
    this.#port = options.port;
    this.#port.onmessage = event => this.#receive(event.data);
  }

  /** Hand over what the thread must have, after what it was told before. */
  post(data: ThreadData, transfer?: readonly unknown[]): void {
    if (this.#ended) return;
    if (this.#outbox.length) this.#outbox.push({data, cost: 0, transfer}); else this.#hand({data, cost: 0, transfer});
  }

  /** Hand over what has a time to keep, a note or where the Session is: also after what it was told before, but a rest does not keep them waiting. */
  postTimed(data: ThreadData): void {
    if (this.#rest !== undefined) this.#flush(Infinity);
    this.post(data);
  }

  /** Hand over a message, a note or another event, whose `values` may be long, unless too much waits. */
  tell(data: ThreadData, values?: unknown): void {
    if (this.#rest === undefined || !comesOfThread()) this.#put(data, values);
  }

  /** Hand it over, now or in its turn; false when it is dropped, because too much waits. */
  #put(data: ThreadData, values?: unknown): boolean {
    if (this.#ended || this.#dropping) return false;
    const cost = values === undefined ? 1 : 1 + Math.floor(weigh(values, MOST_BYTES) / LONG_MESSAGE);
    if (this.#counts && this.#waiting + cost > MAX_WAITING_MESSAGES) {
      if (cost > MAX_WAITING_MESSAGES) this.#options.fail(new MessageStackOverflowError('waiting', TOO_LONG));
      else if (!this.#draining) this.#cut(`${MOST_WAITED} for the ${this.#options.name}: its code never returns, or the graph is feeding back into itself.`);
      return false;
    }
    const from = descent(), heard = comesOfThread(), {holds = 'all'} = this.#options;
    const item: Told = {data: from === undefined ? {...data, cost} : {...data, cost, from}, cost, heard};
    const behind = this.#counts && this.#ahead >= AHEAD && (holds === 'all' || (heard && holds === 'heard'));
    if (behind || this.#outbox.length || this.#rest !== undefined) this.#outbox.push(item); else this.#hand(item);
    this.#waiting += cost;
    if (this.#waiting < MANY) this.#many = undefined; else this.#many ??= performance.now();
    return true;
  }

  /** Hand over parameter values, with `more` about them: now, or together with later ones when there is room. */
  setValues(values: Readonly<Record<string, number>>, more: ThreadData = {}): void {
    const all = {...this.#values, ...values};
    this.#values = this.#put({...more, type: 'params', values: all}) ? undefined : all;
  }

  /** End the exchange. Nothing the thread said is taken any more. */
  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#inbox.drop(() => true);
    this.#outbox.drop(() => true);
    this.#look?.();
    if (this.#rest !== undefined) clearTimeout(this.#rest);
    this.#port.onmessage = null;
  }

  #hand({data, cost, transfer}: Told): void {
    if (transfer) this.#port.postMessage(data, transfer); else this.#port.postMessage(data);
    this.#ahead += cost;
  }

  /** Hand the thread more of what waits here, until it has so much ahead. */
  #flush(ahead = AHEAD): void {
    while (this.#outbox.length && this.#ahead < ahead) {
      const item = this.#outbox.shift();
      if (item.cost && isOver(item.data.from)) this.#waiting -= item.cost; else this.#handLate(item);
    }
  }

  /** Hand over what had to wait: nobody is left to catch what cannot be cloned. */
  #handLate(item: Told): void {
    try { this.#hand(item); } catch (error) { this.#options.fail(error instanceof Error ? error : new Error(String(error))); }
  }

  #receive(said: unknown): void {
    if (this.#ended || !said || typeof said !== 'object') return;
    const data = said as ThreadData, authored = data.cost !== undefined;
    if (!authored) this.#options.arrived?.(data);
    switch (data.type) {
      case 'handled': {
        const amount = Number(data.amount) || 0;
        this.#counts = true;
        // What it was handed before a cut is out of the count.
        if (this.#draining) return;
        this.#ahead -= amount;
        this.#waiting -= amount;
        this.#flush();
        return;
      }
      case 'drained': this.#begin(); return;
      case 'full':
        if (!this.#draining) this.#cut(`${MOST_WAITED} from the ${this.#options.name}: it sends without end, or the graph is feeding back into itself.`);
        return;
    }
    if (authored && this.#draining) { this.#refuse(data); return; }
    this.#inbox.push(data);
    // Once behind, only take note of it: work done here comes before a timer that was due after what already arrived.
    if (!this.#look) this.#work();
  }

  /** Take what arrived, for one turn of the page. */
  #work(): void {
    if (this.#working || this.#ended) return;
    if (this.#turns.begin()) {
      this.#working = true;
      const start = performance.now();
      while (this.#inbox.length) {
        this.#take(this.#inbox.shift());
        if (this.#turns.over()) break;
      }
      this.#worked += performance.now() - start;
      this.#working = false;
    }
    if (this.#ended) return;
    if (this.#inbox.length) this.#look ??= wakeEvery(LOOK, () => this.#work());
    else { this.#look?.(); this.#look = undefined; }
  }

  #take(data: ThreadData): void {
    if (data.cost) {
      this.#taken += Number(data.cost);
      if (this.#taken >= TAKEN_STEP) { this.#port.postMessage({type: 'taken', amount: this.#taken}); this.#taken = 0; }
    }
    // A listener of the host that throws is its own failure: what else arrived is still taken.
    try { hear(data.from, () => this.#options.take(data)); } catch (error) { queueMicrotask(() => { throw error; }); }
  }

  /** Too much waits on one side. Nothing the code said counts any more, and it is told nothing new, until it has emptied its queue. */
  #cut(reason: string): void {
    this.#draining = this.#dropping = true;
    // What the graph is delivering now belongs to what was cut. What comes later does not.
    queueMicrotask(() => { this.#dropping = false; });
    const said = this.#inbox.drop(data => data.cost !== undefined), told = this.#outbox.drop(() => true);
    endThoseWithMany([...said, ...told.map(item => item.data)].map(data => data.from));
    for (const data of said) this.#refuse(data);
    for (const item of told) if (!item.cost) this.#handLate(item);
    const drain = () => {
      this.#rest = undefined;
      this.#port.postMessage({type: 'drain'});
      // The thread begins to count anew there, and so does the page.
      this.#waiting -= this.#ahead;
      this.#ahead = 0;
      this.#flush();
    };
    this.#waiting = this.#ahead = 0;
    const now = performance.now(), since = now - this.#began;
    // What floods again as soon as it may, as code does that sends without end at each bang of a metro, is given less and less of the page.
    const again = since < SOON || this.#worked > since * SHARE;
    // Answers that do not say to what: a loop through several threads, of which the others still have theirs.
    const astray = told.filter(item => item.heard && !isOver(item.data.from)).length > MANY;
    this.#pause = again || astray ? Math.min(LONGEST, Math.max(REST, again ? 2 * this.#pause : 0, now - (this.#many ?? now))) : 0;
    this.#many = undefined;
    if (this.#pause) this.#rest = setTimeout(drain, this.#pause); else drain();
    this.#options.fail(new MessageStackOverflowError('waiting', reason));
  }

  /** The thread has come to where it was told to begin again. */
  #begin(): void {
    this.#draining = false;
    this.#began = performance.now();
    this.#worked = this.#taken = 0;
    if (this.#values) this.setValues({});
  }

  /** Something the code said is dropped. A call of the host is answered, for the code waits for it. */
  #refuse(data: ThreadData): void {
    if (data.type === 'host') this.#port.postMessage({type: 'reply', id: data.id, error: {name: 'MessageStackOverflowError', message: `${MOST_WAITED}; this call was not made.`}});
  }
}
