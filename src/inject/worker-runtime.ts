import { installClock } from './realm';
import { isRecord, isSample, isStep } from '../shared/protocol';
import type { ClockSample } from '../shared/protocol';

interface Bootstrap {
  url: string;
  key: string;
  mode: 'classic' | 'module';
  sample: ClockSample;
}

export function launch(config: Bootstrap): void | Promise<void> {
  const realm = installClock(config.sample);
  const queued: MessageEvent[] = [];
  let loaded = config.mode === 'classic';
  let port: MessagePort | undefined;

  function onMessage(event: MessageEvent<unknown>): void {
    if (!port && isRecord(event.data) && event.data.tempoKey === config.key && event.ports[0]) {
      event.stopImmediatePropagation();
      port = event.ports[0];
      port.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (!isRecord(data) || !isSample(data.sample)) return;
        if (isStep(data.step) && realm.clock.speed === 0) realm.step(data.step);
        realm.sync(data.sample);
      };
      port.postMessage('ready');
      if (loaded) globalThis.removeEventListener('message', onMessage, true);
    } else if (!loaded) {
      event.stopImmediatePropagation();
      queued.push(event);
    }
  }

  globalThis.addEventListener('message', onMessage, true);
  if (config.mode === 'module') {
    return import(config.url).then(() => {
      loaded = true;
      if (port) globalThis.removeEventListener('message', onMessage, true);
      for (const event of queued) {
        globalThis.dispatchEvent(new MessageEvent('message', { data: event.data, ports: [...event.ports] }));
      }
    });
  }

  const worker = globalThis as typeof globalThis & { importScripts: (...urls: string[]) => void };
  const importScripts = worker.importScripts.bind(worker);
  worker.importScripts = (...urls) => importScripts(...urls.map((url) => new URL(url, config.url).href));
  importScripts(config.url);
}
