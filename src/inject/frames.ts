import { isRecord, isSample, isSettings, isStep } from '../shared/protocol';
import type { ClockSample, Settings } from '../shared/protocol';

const source = 'tempo:frame';

interface FrameState {
  settings: Settings;
  sample: ClockSample;
  step?: number;
}

export function connectFrames(
  snapshot: () => FrameState,
  receive: (state: FrameState) => void,
) {
  const children = new Map<Window, string>();
  const origin = window.origin;
  const parent = window.parent;
  const channel = [...crypto.getRandomValues(new Uint8Array(16))].join('.');
  let hasParent = false;
  try {
    hasParent = origin !== 'null' && parent !== window && parent.origin === origin;
  } catch {
    // Crossing a different origin is outside the synchronized frame tree.
  }

  function directChildren(): Set<Window> {
    const direct = new Set<Window>();
    for (let i = 0; i < window.frames.length; i++) {
      const child = window.frames[i];
      if (child) direct.add(child);
    }
    return direct;
  }

  function send(child: Window, token: string, state: FrameState): void {
    child.postMessage({ source, kind: 'sync', channel: token, ...state }, origin);
  }

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (origin === 'null' || event.origin !== origin || !isRecord(event.data) || event.data.source !== source) return;
    const data = event.data;
    if (data.kind === 'hello' && typeof data.channel === 'string' && data.channel.length <= 64) {
      const child = event.source as Window | null;
      if (!child || !directChildren().has(child)) return;
      children.set(child, data.channel);
      send(child, data.channel, snapshot());
    } else if (hasParent && event.source === parent && data.kind === 'sync' && data.channel === channel
      && isSample(data.sample) && isSettings(data.settings) && data.sample.speed === data.settings.speed
      && (data.step === undefined || isStep(data.step))) {
      receive({ settings: data.settings, sample: data.sample, step: data.step });
    }
  });
  if (hasParent) parent.postMessage({ source, kind: 'hello', channel }, origin);

  return {
    broadcast(state: FrameState) {
      if (children.size === 0) return;
      const direct = directChildren();
      for (const [child, token] of children) {
        if (direct.has(child)) send(child, token, state);
        else children.delete(child);
      }
    },
  };
}
