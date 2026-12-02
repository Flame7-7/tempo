import type { ClockSample } from '../shared/protocol';
import type { TempoRealm } from './realm';

declare const __TEMPO_WORKER_BOOTSTRAP__: string;

interface WorkerLink {
  ref: WeakRef<Worker>;
  port: MessagePort;
  release: () => void;
}

export function installWorkers(realm: TempoRealm) {
  const Original = window.Worker;
  const BlobConstructor = window.Blob;
  const createURL = URL.createObjectURL.bind(URL);
  const revokeURL = URL.revokeObjectURL.bind(URL);
  const Channel = window.MessageChannel;
  const post = Original.prototype.postMessage;
  const terminate = Original.prototype.terminate;
  const links = new Set<WorkerLink>();
  const linkFor = new WeakMap<Worker, WorkerLink>();

  function dispose(link: WorkerLink): void {
    link.release();
    link.port.close();
    links.delete(link);
  }
  const cleanup = new FinalizationRegistry<WorkerLink>(dispose);

  Original.prototype.terminate = function terminateWorker() {
    const link = linkFor.get(this);
    if (link) {
      cleanup.unregister(link);
      dispose(link);
      linkFor.delete(this);
    }
    terminate.call(this);
  };

  window.Worker = new Proxy(Original, {
    construct(target, args, newTarget) {
      if (args.length === 0 || typeof args[0] === 'symbol' || window.origin === 'null') {
        return Reflect.construct(target, args, newTarget);
      }
      let url: URL;
      try {
        url = new URL(String(args[0]), document.baseURI);
      } catch {
        return Reflect.construct(target, args, newTarget);
      }
      const mode = (args[1] as WorkerOptions | null | undefined)?.type ?? 'classic';
      if (url.origin !== window.origin || (url.protocol !== 'https:' && url.protocol !== 'http:')
        || (mode !== 'classic' && mode !== 'module')) {
        return Reflect.construct(target, args, newTarget);
      }

      const key = [...crypto.getRandomValues(new Uint8Array(16))].join('.');
      const config = JSON.stringify({ url: url.href, key, mode, sample: realm.sample() });
      const start = mode === 'module' ? 'await ' : '';
      const source = __TEMPO_WORKER_BOOTSTRAP__ + '\n;' + start + '__tempoWorkerRuntime.launch(' + config + ');\n';
      const blob = createURL(new BlobConstructor([source], { type: 'text/javascript' }));
      let worker: Worker;
      try {
        worker = Reflect.construct(target, [blob, ...args.slice(1)], newTarget) as Worker;
      } catch {
        revokeURL(blob);
        return Reflect.construct(target, args, newTarget);
      }

      const { port1, port2 } = new Channel();
      let timer: number | undefined = realm.native.timeout(() => release(), 30_000);
      function release(): void {
        if (timer === undefined) return;
        realm.native.clearTimeout(timer);
        timer = undefined;
        revokeURL(blob);
      }
      const link = { ref: new WeakRef(worker), port: port1, release };
      linkFor.set(worker, link);
      links.add(link);
      cleanup.register(worker, link, link);
      port1.onmessage = () => release();
      worker.addEventListener('error', release, { once: true });
      Reflect.apply(post, worker, [{ tempoKey: key, port: port2 }, [port2]]);
      return worker;
    },
  });

  return {
    broadcast(sample: ClockSample, step?: number) {
      for (const link of links) {
        if (link.ref.deref()) link.port.postMessage({ sample, step });
        else dispose(link);
      }
    },
  };
}
