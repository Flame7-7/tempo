interface MediaState {
  rate: number;
  applied: number;
  pitch: boolean;
  held: boolean;
}

export function installMedia(frame: typeof requestAnimationFrame, cancelFrame: typeof cancelAnimationFrame) {
  const prototype = HTMLMediaElement.prototype;
  const playbackRate = Object.getOwnPropertyDescriptor(prototype, 'playbackRate')!;
  const pitch = Object.getOwnPropertyDescriptor(prototype, 'preservesPitch')!;
  const play = prototype.play;
  const pause = prototype.pause;
  const states = new Map<HTMLMediaElement, MediaState>();
  let speed = 1;
  let scanId: number | undefined;

  function stateFor(media: HTMLMediaElement): MediaState {
    let state = states.get(media);
    if (!state) {
      state = { rate: media.playbackRate, applied: media.playbackRate, pitch: media.preservesPitch, held: false };
      states.set(media, state);
    }
    return state;
  }

  function applyRate(media: HTMLMediaElement, state: MediaState): void {
    const effective = state.rate * speed;
    if (speed === 0 || media.playbackRate === effective) return;
    try {
      playbackRate.set!.call(media, effective);
    } catch {
      // Chromium can reject products outside its supported range.
      if (effective > 0) playbackRate.set!.call(media, Math.min(16, Math.max(0.0625, effective)));
    }
    state.applied = media.playbackRate;
  }

  function control(media: HTMLMediaElement, state = stateFor(media)): void {
    applyRate(media, state);
    pitch.set!.call(media, speed === 1 ? state.pitch : true);
    if (speed === 0) {
      if (!media.paused && !media.ended) {
        state.held = true;
        pause.call(media);
      }
    } else if (state.held) {
      state.held = false;
      if (!media.ended) void play.call(media).catch(() => {});
    }
  }

  function scan(): void {
    for (const media of document.querySelectorAll('audio, video')) control(media as HTMLMediaElement);
  }

  const observer = new MutationObserver(() => {
    if (scanId !== undefined || speed === 1) return;
    scanId = frame(() => {
      scanId = undefined;
      scan();
    });
  });
  function onMediaEvent(event: Event): void {
    if (!(event.target instanceof HTMLMediaElement)) return;
    const media = event.target;
    const state = stateFor(media);
    if (event.type === 'ratechange' && media.playbackRate !== state.applied) {
      state.rate = state.applied = media.playbackRate;
    }
    control(media, state);
  }
  const events = ['play', 'ratechange', 'loadedmetadata', 'emptied'];

  Object.defineProperty(prototype, 'playbackRate', {
    ...playbackRate,
    set(this: HTMLMediaElement, value: number) {
      playbackRate.set!.call(this, value);
      if (speed === 1) return;
      const state = stateFor(this);
      state.rate = state.applied = this.playbackRate;
      applyRate(this, state);
    },
  });
  Object.defineProperty(prototype, 'preservesPitch', {
    ...pitch,
    set(this: HTMLMediaElement, value: boolean) {
      if (speed === 1) return pitch.set!.call(this, value);
      stateFor(this).pitch = Boolean(value);
      pitch.set!.call(this, true);
    },
  });
  prototype.play = function playMedia() {
    if (speed === 1) return play.call(this);
    const state = stateFor(this);
    applyRate(this, state);
    const playing = play.call(this);
    if (speed === 0) {
      void playing.then(() => { if (speed === 0) control(this, state); }, () => {});
    }
    return playing;
  };
  prototype.pause = function pauseMedia() {
    const state = states.get(this);
    if (state) state.held = false;
    pause.call(this);
  };

  return {
    setSpeed(next: number) {
      if (next === speed) return;
      const wasActive = speed !== 1;
      speed = next;
      if (!wasActive) {
        observer.observe(document, { subtree: true, childList: true });
        for (const event of events) document.addEventListener(event, onMediaEvent, true);
      }
      if (next === 1) {
        observer.disconnect();
        for (const event of events) document.removeEventListener(event, onMediaEvent, true);
        if (scanId !== undefined) cancelFrame(scanId);
        scanId = undefined;
      }
      for (const [media, state] of states) control(media, state);
      if (next === 1) states.clear();
      else scan();
    },
  };
}
