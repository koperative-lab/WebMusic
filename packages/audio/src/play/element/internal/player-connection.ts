import {observeModuleContext} from '@webmusic/kernel/element';
import type {AudioPlayer} from '../../headless/audio-player';
import type {AudioClip} from '../../../core';
import {AUDIO_PLAYER_OWNER} from '../../../core/player-owner';

/** Borrow a Headless owner directly, or its canonical browser adapter. */
export type AudioPlayerTarget = AudioPlayer | {readonly player?: AudioPlayer};

/** The element surface a companion commands instead of the Headless owner. */
export interface AudioPlayerAdapter {
  clip?: unknown;
  play(): Promise<void>;
  stop(): void;
  pause?(): void;
  seek?(seconds: number): void;
}

export {AUDIO_PLAYER_OWNER};

function resolveOwner(value: AudioPlayerTarget | undefined): AudioPlayer | undefined {
  if (!value) return undefined;
  const candidate = 'player' in value ? value.player : value;
  return candidate && 'setTransport' in candidate && 'setClip' in candidate &&
    typeof candidate.setTransport === 'function' &&
    typeof candidate.setClip === 'function' ? candidate : undefined;
}

/** Browser-only discovery; attaching and releasing playback is the companion's job. */
export class AudioPlayerConnection {
  private assigned?: AudioPlayerTarget;
  private owner?: AudioPlayer;
  private target?: AudioPlayerTarget;
  private observer?: MutationObserver;
  private active = false;
  private generation = 0;
  private waitingTag?: string;
  private contextOwner?: AudioPlayerTarget;
  private stopContext?: () => void;
  private stopOwner?: () => void;
  /** An owner of this target has been committed since it was linked. */
  private linked = false;
  /** The clip the target had from a transport, which is not one it was given. */
  private lentClip?: AudioClip;
  /** The target that was given a clip in the place of what this companion lends it. */
  private replacedIn?: AudioPlayerTarget;

  constructor(
    private readonly host: HTMLElement,
    private readonly changed: (owner: AudioPlayer | undefined) => void,
    private readonly failed: (error: unknown) => void,
    /** Attach to the enclosing player's scope without an explicit link. */
    private readonly implicit = true,
  ) {}

  /** An `input` attribute or an assigned object links explicitly. */
  get explicit(): boolean { return this.assigned !== undefined || this.selector !== null; }

  private get selector(): string | null {
    return this.host.getAttribute('input');
  }

  get player(): AudioPlayer | undefined { return this.owner; }

  /**
   * The linked browser adapter (an `<audio-player>`), when the link resolved
   * through one. Commands sent to it reach its Session; commands sent to the
   * Headless owner directly would bypass it (DEC-068).
   */
  get adapter(): AudioPlayerAdapter | undefined {
    const target = this.target as Partial<AudioPlayerAdapter> | undefined;
    return target && target !== this.owner && typeof target.play === 'function' && typeof target.stop === 'function'
      && 'clip' in target ? target as AudioPlayerAdapter : undefined;
  }
  /** Takes the transport commands of a companion: an adapter that has them all, or else the Headless owner. */
  get commands(): Pick<AudioPlayer, 'play' | 'pause' | 'stop' | 'seek'> | undefined {
    const {adapter, owner} = this;
    return owner && (adapter?.pause && adapter.seek ? adapter as Required<AudioPlayerAdapter> : owner);
  }
  get requested(): boolean {
    return this.explicit || (this.implicit && this.contextOwner !== undefined);
  }

  /**
   * Whether the linked player plays a clip it was given in the place of what
   * this companion lends. Its next engine has that clip too, and so has the
   * player after a move: only a command to the companion takes it away again.
   */
  get replaced(): boolean {
    return !!this.owner?.clip && !this.owner.transport && this.replacedIn === this.target;
  }

  set(value: AudioPlayerTarget | undefined): void {
    this.assigned = value;
    this.refresh();
  }

  connect(): void {
    if (this.active) return;
    this.active = true;
    const root = this.host.getRootNode?.();
    if (typeof MutationObserver !== 'undefined' && root && 'querySelectorAll' in root) {
      this.observer = new MutationObserver(() => this.refresh());
      this.observer.observe(root, {childList: true, subtree: true, attributes: true, attributeFilter: ['id']});
    }
    if (this.implicit) {
      this.stopContext = observeModuleContext(this.host, (context) => {
        this.contextOwner = context?.capabilities.get(AUDIO_PLAYER_OWNER) as AudioPlayerTarget | undefined;
        this.refresh();
      });
    }
    this.refresh();
  }

  disconnect(): void {
    this.active = false;
    this.generation++;
    this.waitingTag = undefined;
    this.observer?.disconnect();
    this.observer = undefined;
    this.stopContext?.();
    this.stopContext = undefined;
    this.contextOwner = undefined;
    this.listen(undefined);
    this.commit(undefined);
    this.linked = false;
  }

  refresh(): void {
    if (!this.active) return;
    let target = this.assigned;
    const selector = this.selector;
    if (!target && selector) {
      try {
        const root = this.host.getRootNode?.() as ParentNode | undefined;
        const matches = root?.querySelectorAll(selector) ?? [];
        if (matches.length === 1 && matches[0] !== this.host) target = matches[0] as unknown as AudioPlayerTarget;
      } catch (error) {
        this.listen(undefined);
        this.commit(undefined);
        this.failed(error);
        return;
      }
    } else if (!target && !selector && this.implicit) {
      target = this.contextOwner;
    }
    this.listen(target);
    this.commit(resolveOwner(target));
    const element = target as Partial<Element> | undefined;
    const tag = element?.localName;
    const registry = this.host.ownerDocument?.defaultView?.customElements;
    if (tag?.includes('-') && registry && !registry.get(tag) && this.waitingTag !== tag) {
      const generation = this.generation;
      this.waitingTag = tag;
      void registry.whenDefined(tag).then(() => {
        if (!this.active || generation !== this.generation) return;
        this.waitingTag = undefined;
        this.refresh();
      });
    }
  }

  private readonly targetChanged = (): void => this.refresh();

  private listen(target: AudioPlayerTarget | undefined): void {
    if (target === this.target) return;
    const old = this.target as Partial<EventTarget> | undefined;
    old?.removeEventListener?.('webaudio:playerchange', this.targetChanged);
    this.target = target;
    this.linked = false;
    if (target && target !== this.replacedIn) this.replacedIn = undefined;
    const next = target as Partial<EventTarget> | undefined;
    next?.addEventListener?.('webaudio:playerchange', this.targetChanged);
  }

  private commit(owner: AudioPlayer | undefined): void {
    if (owner === this.owner) return;
    this.owner = owner;
    this.stopOwner?.();
    const noteSource = (): void => {
      if (owner!.transport) { this.replacedIn = undefined; this.lentClip = owner!.clip; }
      else if (owner!.clip && owner!.clip !== this.lentClip) this.replacedIn = this.target;
    };
    this.stopOwner = owner?.on('sourcechange', noteSource);
    if (owner) {
      // The next player of a linked target, for another engine say, comes with the clip that was given.
      if (this.linked) noteSource();
      this.linked = true;
    }
    this.changed(owner);
  }
}
