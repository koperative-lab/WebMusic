import type {
  MediaPlaybackAdapter,
  MediaPlaybackAdapterFactory,
} from "../../headless/engines/media-engine";

/**
 * A media element and its one node in an audio graph: the browser connects
 * an element once, and may grant sound to each element on its own.
 */
interface MediaStage {
  readonly media: HTMLAudioElement;
  node?: MediaElementAudioSourceNode;
  /** The browser lets it sound without another press. */
  granted: boolean;
}

/** Granted elements of a context that no stream uses at the moment. */
const spares = new WeakMap<BaseAudioContext, MediaStage[]>();
const MAX_SPARES = 2;

/** How long a start or a move takes before a stream that has no data counts as waiting, in seconds. */
const STARTING_SECONDS = 0.25;
/** A clock that stands this long, in seconds, has nothing to play, even where the element does not say so. */
const STANDING_SECONDS = 0.35;

/**
 * A media clock and the sound that it sends into an audio graph go apart, in
 * seconds, as measured. WebKit's runs ahead of the sound by LEAD after a start or
 * a move, stops until the sound has passed it, and is BEHIND it from then on.
 * Where it had to load first it can stand for a second and more while the stream
 * is heard: it then goes on with a JUMP, and does not lead. More than ASTRAY ahead
 * of the time since its start, it has not played from there at all.
 * Chromium's is ahead all the time, and Firefox's goes with the sound.
 */
const WEBKIT = {LATENCY: 0.25, LEAD: 0.18, SETTLING: 0.65, BEHIND: 0.095, JUMP: 0.05, ASTRAY: 1};
const CHROMIUM_AHEAD = 0.022;
/** How long the gate of a paused stream takes to close, in seconds: too short to be heard as a sound, long enough not to click. */
const CLOSING_SECONDS = 0.01;
/**
 * When a closed gate opens for a new start. WebKit first lets out up to a quarter of a second that its
 * graph still holds from before the pause. Counted in seconds of the recording, as measured at rates from
 * 0.5 to 4, that is over 0.23 s after the element is at its place with its data, and the new sound comes
 * 0.25 s after it at the earliest: the gate opens ARRIVED in between. An element says too early that it is
 * at a place which has to load first. There the clock tells: the old sound is over when it is 0.1 s past the
 * start, and the new one comes when it is 0.14 s past it. That takes SECONDS at most, since some streams are
 * heard before the clock moves. The element is asked every MS milliseconds.
 */
const OPENING = {ARRIVED: 0.24, PAST: 0.12, SECONDS: 1, MS: 10};
/** How often WebKit is told to play again while its clock stands, and after how many milliseconds each. */
const INSIST = {TIMES: 20, MS: 50};
/** Whether this is the browser whose media elements alone have such a member. */
const has = (member: string) => typeof HTMLMediaElement !== "undefined" && member in HTMLMediaElement.prototype;

/** A browser that saves data loads no more before the start: this long without a word, in milliseconds, and there is nothing to wait for. */
const IDLE_MS = 1000;
/** How often a stream that broke off is asked whether it has played what had come, in milliseconds. */
const DRAIN_MS = 100;
/** What breaks off this close to the length that it told, in seconds, was all of it. */
const WHOLE_SECONDS = 0.5;

const HAVE_FUTURE_DATA = 3;
const NETWORK_IDLE = 1;
/** The connection broke: nothing more comes, and what has come can be played. */
const NETWORK_ERROR = 2;
const DECODE_ERROR = 3;

function createStage(): MediaStage {
  const media = document.createElement("audio");
  media.crossOrigin = "anonymous";
  media.preload = "auto";
  return {media, granted: false};
}

/** Inside the user's press: a start that is taken back at once is not heard, and the element may sound from then on. */
function grant(stage: MediaStage): void {
  if (stage.granted || !stage.media.paused) return;
  const started = stage.media.play() as Promise<void> | undefined;
  stage.media.pause();
  // Taken back it rejects as aborted, refused as not allowed.
  void started?.then(() => { stage.granted = true; }, (error: unknown) => {
    stage.granted = (error as {name?: string} | null)?.name !== "NotAllowedError";
  });
}

/** What went wrong in plain words, then the browser's own, which name the inside of its decoder or are missing. */
function mediaError(media: HTMLAudioElement): Error {
  const {code, message} = media.error ?? {};
  const said = code === NETWORK_ERROR ? "The audio stream broke off."
    : code === DECODE_ERROR ? "The browser could not decode the audio stream."
    : "The audio stream cannot be played: the browser does not know its format, or its address gives no audio.";
  return new Error(message ? `${said} (${message})` : said);
}

/** Browser-only bridge used by the styled element for streaming playback. */
export const browserMediaAdapterFactory: MediaPlaybackAdapterFactory = Object.assign((
  context: BaseAudioContext,
  sourceUrl: string,
): MediaPlaybackAdapter => {
  const spare = spares.get(context)?.pop(), stage = spare ?? createStage();
  const {media} = stage;
  const webkit = has("webkitShowPlaybackTargetPicker");
  const ahead = !webkit && has("webkitAudioDecodedByteCount") ? CHROMIUM_AHEAD : 0;
  media.src = sourceUrl;
  // A place that an element was given before it knew its file stays with it, for the next file as well.
  if (spare) media.currentTime = 0;
  // Faster than 1, WebKit's graph repeats the last quarter of a second for a second
  // and more after a pause. The gate stays connected, so that this runs out unheard
  // and is not kept for the next start.
  let gate: GainNode | undefined;
  /** When the gate was closed, until it opens again. */
  let closedAt: number | undefined;
  let opening: ReturnType<typeof setTimeout> | undefined;
  const closeGate = () => {
    clearTimeout(opening);
    if (!gate) return;
    const {gain} = gate, at = closedAt = context.currentTime;
    gain.cancelScheduledValues(at);
    gain.setValueAtTime(gain.value, at);
    gain.linearRampToValueAtTime(0, at + CLOSING_SECONDS);
  };
  let endedListener: (() => void) | null = null;
  let errorListener: ((error: unknown) => void) | null = null;
  let disposed = false;
  /** Ends the wait of a preparation that is no longer wanted. */
  const releases = new Set<() => void>();
  /** Tells a preparation under way that the stream failed. */
  const refusals = new Set<() => void>();
  // Set while an element that has run out is on its way to another place.
  // WebKit, told to play before it has left its end, runs into that end again
  // at the new place, takes it for the length of the file and stops there.
  let leavingEnd: Promise<void> | null = null;
  let command = 0;
  /** The start that waits for that. */
  let starting = -1;
  /** It stands because its context does, and goes on with it. */
  let held = false;
  const paused = () => media.paused && !held && starting !== command;
  // The length that the file told when it was opened. WebKit reckons that of a
  // FLAC file anew at each seek, and where it takes the file for longer than it
  // is, it does not say that it has run out. An element that plays on behind
  // that length has not: a browser can only guess the length of some files.
  let length = NaN;
  const opened = () => { length = media.duration; };
  media.addEventListener("loadedmetadata", opened);

  // Where and when the last start or move put it, its clock's last new reading, and when it was last read.
  let from = 0, since = 0, movedAt: number | undefined, seen = 0, seenAt = 0, readAt = 0;
  /** Whether it was put there again, because it had gone astray. */
  let again = false;
  /** What was heard when it paused, which its clock does not say. */
  let heard: number | undefined;
  /** The length that it told when its connection broke. */
  let told = NaN;
  /** Firefox ends a stream that broke off, at the length that it told, as if all of it had been played. */
  const cut = () => media.ended && !!media.error && !(told - seen < WHOLE_SECONDS);
  const now = () => context.currentTime;
  const begin = (place: number, repeated = false) => {
    from = seen = place;
    since = seenAt = readAt = now();
    movedAt = undefined;
    again = repeated;
  };
  const read = () => {
    const time = cut() ? seen : media.currentTime, at = now();
    if (time !== seen) {
      if (movedAt === undefined && time > from) {
        const seconds = (time - from) / media.playbackRate;
        if (webkit && !again && seconds > at - since + WEBKIT.ASTRAY) {
          // Its page stood still for seconds, and WebKit let a stream run on that was told to pause.
          begin(media.currentTime = from, true);
          return from;
        }
        // Further on than it can have come by itself since it was last read, or past the moment in which it leads.
        const jumped = webkit && seconds > Math.min(at - readAt + WEBKIT.JUMP, WEBKIT.SETTLING - WEBKIT.LEAD - WEBKIT.BEHIND);
        movedAt = jumped ? -Infinity : at;
      }
      seen = time;
      seenAt = at;
    }
    readAt = at;
    return time;
  };
  /** Whether the data at the place of the start was there before it. */
  const loaded = () => {
    const {buffered} = media;
    return Array.from({length: buffered.length}, (_, i) => buffered.start(i) <= from + 1e-3 && from < buffered.end(i)).includes(true);
  };
  /**
   * Opens a closed gate for the sound of a new start. The opening is always scheduled in the graph, as early
   * as that sound can come, and put off while the element is not there yet: where nobody asks it, as in a page
   * in the background, the gate opens by itself.
   */
  const openGate = (known = loaded(), started = now(), away = started) => {
    clearTimeout(opening);
    if (!gate || closedAt === undefined || disposed) return;
    const at = now(), rate = media.playbackRate;
    if (media.seeking || media.readyState < HAVE_FUTURE_DATA) away = at;
    const opens = Math.min(started + OPENING.SECONDS, known ? away + OPENING.ARRIVED / rate : at + (OPENING.PAST - Math.max(0, read() - from)) / rate);
    // What closes it may still be under way.
    gate.gain.cancelScheduledValues(Math.max(at, closedAt + 2 * CLOSING_SECONDS));
    gate.gain.setValueAtTime(1, Math.max(at, opens));
    if (opens > at) opening = setTimeout(openGate, OPENING.MS, known, started, away);
    else closedAt = undefined;
  };
  let insisting: ReturnType<typeof setTimeout> | undefined;
  /** WebKit loses a start that comes while it still carries out a pause, such as that of a grant. Told once more, it goes. */
  const insist = (times = INSIST.TIMES) => {
    clearTimeout(insisting);
    insisting = setTimeout(() => {
      read();
      if (disposed || media.paused || movedAt !== undefined || times === 0) return;
      if (media.readyState >= HAVE_FUTURE_DATA) void (media.play() as Promise<void> | undefined)?.catch(() => {});
      insist(times - 1);
    }, INSIST.MS);
  };
  const position = () => {
    const time = read();
    if (media.paused) return heard ?? time;
    // Until the first sound it stands at its start. A loop of the element's own brings it before that.
    if (!webkit) return Math.max(time < from ? 0 : from, time - ahead * media.playbackRate);
    const passed = movedAt === undefined ? 0 : now() - movedAt;
    const settled = time + WEBKIT.BEHIND * media.playbackRate;
    return passed < WEBKIT.SETTLING
      ? Math.min(settled, from + Math.max(0, passed - WEBKIT.LEAD) * media.playbackRate)
      : settled;
  };
  /** Whether its clock has stood for so long that it has nothing to play. */
  const stands = () => {
    read();
    // WebKit's clock stops for a moment after it has begun to move.
    const settled = webkit && movedAt !== undefined ? movedAt + WEBKIT.SETTLING : since;
    return now() - Math.max(seenAt, settled) > STANDING_SECONDS;
  };
  let draining: ReturnType<typeof setTimeout> | undefined;
  /** Plays what has come of a stream that broke off, and has failed where that ends. */
  const drain = () => {
    clearTimeout(draining);
    draining = undefined;
    if (disposed || !media.error || media.paused && !cut()) return;
    if (cut() || stands()) errorListener?.(mediaError(media));
    else draining = setTimeout(drain, DRAIN_MS);
  };
  const failed = () => {
    told = media.duration;
    // They hear of it first: the listener gives the adapter up, which ends their wait as if nothing were wrong.
    for (const broken of [...refusals]) broken();
    if (media.error?.code === NETWORK_ERROR) drain();
    else if (!disposed) errorListener?.(mediaError(media));
  };
  media.addEventListener("error", failed);

  const halted = () => context.state === "suspended" || (context.state as string) === "interrupted";
  // The element serves another stream once this one is disposed: what comes late must not touch it.
  const start = (): Promise<void> | undefined => {
    if (disposed) return undefined;
    starting = -1;
    held = halted();
    if (held) {
      grant(stage);
      return undefined;
    }
    // WebKit goes on from its clock, the others from what was heard.
    if (webkit && heard !== undefined && heard !== media.currentTime) media.currentTime = heard;
    begin(heard ?? media.currentTime);
    heard = undefined;
    if (closedAt !== undefined) openGate();
    // Firefox refuses the start of what it cannot play before its element tells the error.
    const started = (media.play() as Promise<void> | undefined)?.catch((error: unknown) => {
      throw (error as {name?: string} | null)?.name === "NotSupportedError" ? mediaError(media) : error;
    });
    void started?.then(() => {
      stage.granted = true;
      if (webkit && !disposed && !media.paused) insist();
    }, () => {});
    drain();
    return started;
  };
  /** Pause where it is heard. Taken back before its first sound it has no data at hand that it could go on with at once. */
  const stand = () => {
    if (!media.paused) {
      const place = position();
      heard = movedAt === undefined ? undefined : place;
    }
    media.pause();
  };
  /** Where its context stops, as in a phone call, an element plays on unheard in most browsers: it would come back further on. */
  const keepWithContext = () => {
    if (halted()) {
      if (media.paused) return;
      stand();
      closeGate();
      held = true;
    } else if (held) {
      held = false;
      if (context.state === "running") void start();
    }
  };
  context.addEventListener?.("statechange", keepWithContext);

  return {
    get duration() {
      return media.duration;
    },
    get paused() {
      return paused();
    },
    get ended() {
      return media.ended && !cut();
    },
    get currentTime() {
      return media.currentTime;
    },
    set currentTime(value: number) {
      heard = undefined;
      const ended = media.ended || (media.paused && media.duration > length && media.currentTime >= length - 1e-3);
      if (ended) media.pause();
      media.currentTime = value;
      begin(value);
      if (!ended || !media.seeking) return;
      const left = (leavingEnd = seekSettled(media).then(() => {
        if (leavingEnd === left) leavingEnd = null;
      }));
    },
    get position() {
      return position();
    },
    get waiting() {
      if (held) return true;
      if (paused() || media.ended || now() - since < STARTING_SECONDS) return false;
      return stands() || media.readyState < HAVE_FUTURE_DATA || media.seeking;
    },
    get latency() {
      if (webkit) return WEBKIT.LATENCY;
      // Paused, the others keep their data and go on at once.
      return heard === undefined ? 0.05 : 0;
    },
    get playbackRate() {
      return media.playbackRate;
    },
    set playbackRate(value: number) {
      media.playbackRate = value;
    },
    get preservesPitch() {
      return media.preservesPitch;
    },
    set preservesPitch(value: boolean | undefined) {
      media.preservesPitch = value ?? true;
    },
    get loop() {
      return media.loop;
    },
    set loop(value: boolean) {
      media.loop = value;
    },
    get onended() {
      return endedListener;
    },
    set onended(listener: (() => void) | null) {
      endedListener = listener;
      media.onended = listener ? () => {
        // It may have been given another place since the browser found it at its end.
        if (!media.ended) return;
        if (!cut()) listener();
        else if (draining !== undefined) drain();
      } : null;
    },
    get onerror() {
      return errorListener;
    },
    set onerror(listener: ((error: unknown) => void) | null) {
      errorListener = listener;
    },
    prepare() {
      if (disposed) return Promise.resolve();
      if (media.error && media.error.code !== NETWORK_ERROR) return Promise.reject(mediaError(media));
      if (media.readyState >= HAVE_FUTURE_DATA) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const settle = (finish: () => void) => {
          clearTimeout(timer);
          releases.delete(release);
          media.removeEventListener("canplay", release);
          media.removeEventListener("suspend", idle);
          refusals.delete(broken);
          finish();
        };
        const release = () => settle(resolve);
        const refuse = () => settle(() => reject(mediaError(media)));
        // Loaded to the end it is idle as well, and can play in a moment. So it may be when its connection broke off.
        const idle = () => {
          clearTimeout(timer);
          if (media.error) timer = setTimeout(refuse, IDLE_MS);
          else if (media.networkState === NETWORK_IDLE) timer = setTimeout(() => { if (media.networkState === NETWORK_IDLE) release(); }, IDLE_MS);
        };
        const broken = () => { if (media.error?.code === NETWORK_ERROR) idle(); else refuse(); };
        releases.add(release);
        media.addEventListener("canplay", release);
        media.addEventListener("suspend", idle);
        refusals.add(broken);
        idle();
      });
    },
    unlock() {
      if (!disposed) grant(stage);
    },
    play() {
      if (disposed) return;
      const issued = ++command;
      if (!leavingEnd) return start();
      starting = issued;
      return leavingEnd.then(() => issued === command ? start() : undefined);
    },
    pause() {
      if (disposed) return;
      command++;
      clearTimeout(insisting);
      clearTimeout(draining);
      held = false;
      stand();
      // What has played out is only told to pause once more, and its last sound may still be on its way.
      if (!media.ended) closeGate();
    },
    connect(destination: AudioNode) {
      const online = context as BaseAudioContext & {
        createMediaElementSource?: (
          source: HTMLMediaElement,
        ) => MediaElementAudioSourceNode;
      };
      if (typeof online.createMediaElementSource !== "function") {
        throw new Error("Streaming playback requires an online AudioContext");
      }
      stage.node ??= online.createMediaElementSource(media);
      if (webkit) {
        gate ??= context.createGain();
        stage.node.connect(gate);
        gate.connect(destination);
      } else stage.node.connect(destination);
    },
    disconnect() {
      stage.node?.disconnect();
      gate?.disconnect();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(opening);
      clearTimeout(insisting);
      clearTimeout(draining);
      endedListener = errorListener = null;
      media.onended = null;
      media.removeEventListener("error", failed);
      media.removeEventListener("loadedmetadata", opened);
      context.removeEventListener?.("statechange", keepWithContext);
      media.pause();
      for (const release of [...releases]) release();
      media.removeAttribute("src");
      media.load();
      keep(context, stage);
    },
  };
}, {
  unlock(context: BaseAudioContext) {
    const kept = spares.get(context) ?? [];
    if (kept.length === 0) keep(context, createStage(), true);
    for (const stage of spares.get(context) ?? []) grant(stage);
  },
});

/** Settles when a running seek is over, or the element has let go of its file. */
function seekSettled(media: HTMLMediaElement): Promise<void> {
  return new Promise((resolve) => {
    const names = ["seeked", "emptied", "error"];
    const settle = () => {
      for (const name of names) media.removeEventListener(name, settle);
      resolve();
    };
    for (const name of names) media.addEventListener(name, settle);
  });
}

/** Keep an element the browser lets sound for the next stream of its context. */
function keep(context: BaseAudioContext, stage: MediaStage, asked = false): void {
  if (!asked && !stage.granted) return;
  const kept = spares.get(context) ?? [];
  if (kept.length < MAX_SPARES) spares.set(context, [...kept, stage]);
}
