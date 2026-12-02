export function installAudio() {
  const realm = window as Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext };
  const contexts = new Set<WeakRef<AudioContext>>();
  const held = new WeakSet<AudioContext>();
  const constructors = new Map<typeof AudioContext, typeof AudioContext>();
  const methods = new WeakMap<AudioContext, Pick<AudioContext, 'suspend' | 'resume'>>();
  let paused = false;

  function suspend(context: AudioContext): void {
    if (context.state !== 'running' || held.has(context)) return;
    held.add(context);
    void methods.get(context)?.suspend.call(context).catch(() => held.delete(context));
  }

  for (const key of ['AudioContext', 'webkitAudioContext'] as const) {
    const Original = realm[key];
    if (!Original) continue;
    let wrapped = constructors.get(Original);
    if (!wrapped) {
      const originalSuspend = Original.prototype.suspend;
      const originalResume = Original.prototype.resume;
      Original.prototype.suspend = function suspendAudio() {
        held.delete(this);
        return originalSuspend.call(this);
      };
      wrapped = new Proxy(Original, {
        construct(target, args, newTarget) {
          const context = Reflect.construct(target, args, newTarget) as AudioContext;
          const ref = new WeakRef(context);
          contexts.add(ref);
          methods.set(context, { suspend: originalSuspend, resume: originalResume });
          context.addEventListener('statechange', () => {
            if (context.state === 'closed') contexts.delete(ref);
            else if (paused) suspend(context);
          });
          if (paused) suspend(context);
          return context;
        },
      });
      constructors.set(Original, wrapped);
    }
    realm[key] = wrapped;
  }

  return {
    setSpeed(speed: number) {
      if (paused === (speed === 0)) return;
      paused = speed === 0;
      for (const ref of contexts) {
        const context = ref.deref();
        if (!context || context.state === 'closed') contexts.delete(ref);
        else if (paused) suspend(context);
        else if (held.delete(context)) void methods.get(context)?.resume.call(context).catch(() => {});
      }
    },
  };
}
