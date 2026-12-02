interface AnimationState {
  rate: number;
  held: boolean;
}

export function installAnimations(frame: typeof requestAnimationFrame, cancelFrame: typeof cancelAnimationFrame) {
  const states = new Map<Animation, AnimationState>();
  const prototype = Animation.prototype;
  const rate = Object.getOwnPropertyDescriptor(prototype, 'playbackRate')!;
  const play = prototype.play;
  const pause = prototype.pause;
  const updateRate = prototype.updatePlaybackRate;
  const animate = Element.prototype.animate;
  let speed = 1;
  let sweepId: number | undefined;

  function stateFor(animation: Animation): AnimationState | undefined {
    // Scroll- and view-driven timelines use progress instead of document time.
    if (!(animation.timeline instanceof DocumentTimeline)) return undefined;
    let state = states.get(animation);
    if (!state) {
      state = { rate: animation.playbackRate, held: false };
      states.set(animation, state);
    }
    return state;
  }

  function control(animation: Animation, state = stateFor(animation)): void {
    if (!state) return;
    if (speed === 0) {
      if (!state.held && animation.playState === 'running') {
        pause.call(animation);
        state.held = true;
      }
    } else {
      if (animation.playbackRate !== state.rate * speed) updateRate.call(animation, state.rate * speed);
      if (state.held) {
        state.held = false;
        if (animation.playState === 'paused') play.call(animation);
      }
    }
  }

  function sweep(): void {
    for (const animation of document.getAnimations()) control(animation);
    for (const [animation, state] of states) {
      if (!state.held && (animation.playState === 'idle' || animation.playState === 'finished')) {
        if (animation.playbackRate !== state.rate) updateRate.call(animation, state.rate);
        states.delete(animation);
      }
    }
  }

  function queueSweep(): void {
    if (speed === 1 || sweepId !== undefined) return;
    sweepId = frame(() => {
      sweepId = undefined;
      if (speed !== 1) sweep();
    });
  }

  const observer = new MutationObserver(queueSweep);
  const events = ['animationstart', 'transitionrun', 'animationend', 'transitionend', 'animationcancel', 'transitioncancel'];

  prototype.play = function playAnimation() {
    play.call(this);
    if (speed !== 1) {
      const state = stateFor(this);
      if (state) {
        state.held = false;
        control(this, state);
      }
    }
  };
  prototype.pause = function pauseAnimation() {
    pause.call(this);
    const state = states.get(this);
    if (state) state.held = false;
  };
  prototype.updatePlaybackRate = function updatePlaybackRate(value) {
    const state = speed === 1 ? undefined : stateFor(this);
    if (!state) return updateRate.call(this, value);
    const requested = +value;
    updateRate.call(this, speed === 0 ? requested : requested * speed);
    state.rate = requested;
  };
  Object.defineProperty(prototype, 'playbackRate', {
    ...rate,
    set(this: Animation, value: number) {
      const state = speed === 1 ? undefined : stateFor(this);
      if (!state) return rate.set!.call(this, value);
      const requested = +value;
      rate.set!.call(this, speed === 0 ? requested : requested * speed);
      state.rate = requested;
    },
  });
  Element.prototype.animate = function animateElement(...args) {
    const animation = animate.apply(this, args);
    if (speed !== 1) control(animation);
    return animation;
  };

  return {
    setSpeed(next: number) {
      if (next === speed) return;
      const wasActive = speed !== 1;
      speed = next;
      if (!wasActive) {
        observer.observe(document, { subtree: true, childList: true, attributes: true });
        for (const event of events) document.addEventListener(event, queueSweep, true);
      }
      if (next === 1) {
        observer.disconnect();
        for (const event of events) document.removeEventListener(event, queueSweep, true);
        if (sweepId !== undefined) cancelFrame(sweepId);
        sweepId = undefined;
        for (const [animation, state] of states) control(animation, state);
        states.clear();
      } else {
        // Include tracked animations that have since been detached from the document.
        for (const [animation, state] of states) control(animation, state);
        sweep();
      }
    },
    step(ms: number) {
      if (speed !== 0) return;
      sweep();
      for (const [animation, state] of states) {
        if (state.held && typeof animation.currentTime === 'number') {
          animation.currentTime += ms * state.rate;
          if (animation.playState === 'idle') state.held = false;
        }
      }
    },
  };
}
