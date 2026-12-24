// What a play button says of a start that is not heard yet. It offers Pause
// from the press on, so that a second press gives the start up, and it shows
// a wait that lasts as busy. While the browser alone withholds the sound it
// offers Play instead, because only a press can get it.

/** A start that sounds within this many milliseconds is an ordinary one: only a longer wait is shown as busy. */
const BUSY_MS = 250;
/** How long, in milliseconds, a press may take to get the browser's permission before the button offers Play again. */
const PERMISSION_MS = 2000;

/** What an `AudioContext` tells of itself. */
type WatchedContext = {readonly state: string} & Partial<Pick<EventTarget, 'addEventListener' | 'removeEventListener'>>;

/** Watches the starts of one Element. */
export class StartWatch {
  /** Makes a wait one that lasts. */
  private timer?: ReturnType<typeof setTimeout>;
  private lasts = false;
  /** Counts the sound as withheld when its context has not run for long. */
  private missing?: ReturnType<typeof setTimeout>;
  /** The last start may count on the browser's permission: it came with a press, or nothing says that it did not. */
  private permitted = true;
  /** The context that the wait goes on in. */
  private context?: WatchedContext;

  constructor(
    private readonly host: HTMLElement,
    /** Whether something was asked to play that is not heard, and the context it will be heard through. */
    private readonly read: () => {readonly waiting: boolean; readonly context?: WatchedContext},
    private readonly repaint: () => void,
  ) {}

  /** A play was asked for: whether the browser counts it as the user's press, where it says so. It may find a start on its way, of which nothing more is told until it is heard. */
  press(): void {
    this.stop();
    this.permitted = this.host.ownerDocument.defaultView?.navigator.userActivation?.isActive ?? true;
    this.follow();
  }

  /** Call it whenever the wait may have begun or ended. */
  follow(): void {
    const {waiting, context} = this.read();
    if (!waiting) { this.stop(); return; }
    if (context !== this.context) {
      this.context?.removeEventListener?.('statechange', this.changed);
      this.context = context;
      context?.addEventListener?.('statechange', this.changed);
    }
    if (!this.lasts) this.timer ??= setTimeout(() => { this.lasts = true; this.repaint(); }, BUSY_MS);
    if (this.stands) this.missing ??= setTimeout(() => { this.permitted = false; this.repaint(); }, PERMISSION_MS);
  }

  /** Forget the wait, and release what it holds. */
  stop(): void {
    clearTimeout(this.timer);
    clearTimeout(this.missing);
    this.timer = this.missing = undefined;
    this.lasts = false;
    this.context?.removeEventListener?.('statechange', this.changed);
    this.context = undefined;
  }

  /** Whether the button offers Pause for a start that is on its way. */
  get pending(): boolean { return this.read().waiting && !this.withheld; }

  /** Whether the wait is shown. */
  get busy(): boolean { return this.lasts && !this.withheld; }

  /** Once it runs the browser has given its permission. Stopped again, as by a phone call, it may want another press. */
  private readonly changed = (): void => {
    if (!this.stands) {
      clearTimeout(this.missing);
      this.missing = undefined;
      this.permitted = true;
    }
    this.follow();
    this.repaint();
  };

  /** Whether the context is there and does not run. */
  private get stands(): boolean {
    const state = (this.context ?? this.read().context)?.state;
    return state !== undefined && state !== 'running';
  }

  /** Whether the start waits for the browser's permission. */
  private get withheld(): boolean { return !this.permitted && this.stands; }
}
