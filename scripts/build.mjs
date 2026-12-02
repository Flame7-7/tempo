import { copyFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('dist', { recursive: true });
const worker = await build({
  entryPoints: ['src/inject/worker-runtime.ts'],
  bundle: true,
  format: 'iife',
  globalName: '__tempoWorkerRuntime',
  target: 'chrome121',
  legalComments: 'none',
  write: false,
});
await build({
  entryPoints: {
    inject: 'src/inject/index.ts',
    content: 'src/content/index.ts',
    background: 'src/background/index.ts',
    popup: 'src/popup/index.ts',
  },
  outdir: 'dist',
  bundle: true,
  format: 'iife',
  target: 'chrome121',
  legalComments: 'none',
  define: { __TEMPO_WORKER_BOOTSTRAP__: JSON.stringify(worker.outputFiles[0].text) },
});
await Promise.all([
  copyFile('src/manifest.json', 'dist/manifest.json'),
  copyFile('src/popup/index.html', 'dist/popup.html'),
  copyFile('src/popup/popup.css', 'dist/popup.css'),
]);
