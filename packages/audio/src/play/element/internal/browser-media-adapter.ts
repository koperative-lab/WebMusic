import type {
  MediaPlaybackAdapter,
  MediaPlaybackAdapterFactory,
} from "../../headless/engines/media-engine";

/** Browser-only bridge used by the styled element for streaming playback. */
export const browserMediaAdapterFactory: MediaPlaybackAdapterFactory = (
  context,
  sourceUrl,
) => {
  const media = document.createElement("audio");
  media.crossOrigin = "anonymous";
  media.preload = "auto";
  media.src = sourceUrl;
  let node: MediaElementAudioSourceNode | null = null;
  let endedListener: (() => void) | null = null;
  // Set while an element that has run out is on its way to another place.
  // WebKit, told to play before it has left its end, runs into that end again
  // at the new place, takes it for the length of the file and stops there.
  let leavingEnd: Promise<void> | null = null;
  let command = 0;
  // The length that the file told when it was opened. WebKit reckons that of a
  // FLAC file anew at each seek, and where it takes the file for longer than it
  // is, it does not say that it has run out.
  let length = NaN;
  media.addEventListener("loadedmetadata", () => { length = media.duration; });

  const adapter: MediaPlaybackAdapter = {
    get duration() {
      return media.duration;
    },
    get paused() {
      return media.paused;
    },
    get ended() {
      return media.ended;
    },
    get currentTime() {
      return media.currentTime;
    },
    set currentTime(value: number) {
      const ended = media.ended || (media.duration > length && media.currentTime >= length - 1e-3);
      if (ended) media.pause();
      media.currentTime = value;
      if (!ended || !media.seeking) return;
      const left = (leavingEnd = seekSettled(media).then(() => {
        if (leavingEnd === left) leavingEnd = null;
      }));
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
      media.onended = listener ? () => listener() : null;
    },
    play() {
      const issued = ++command;
      if (!leavingEnd) return media.play();
      return leavingEnd.then(() => (issued === command ? media.play() : undefined));
    },
    pause() {
      command++;
      media.pause();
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
      node = online.createMediaElementSource(media);
      node.connect(destination);
    },
    disconnect() {
      node?.disconnect();
      node = null;
    },
    dispose() {
      command++;
      endedListener = null;
      media.onended = null;
      media.pause();
      media.removeAttribute("src");
      media.load();
    },
  };
  return adapter;
};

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
