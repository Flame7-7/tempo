import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'chromium', executablePath: process.env.TEMPO_CHROME_PATH });
try {
  const page = await browser.newPage();
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 100;
    const ctx = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(24), {
      mimeType: 'video/webm; codecs=vp8',
      videoBitsPerSecond: 150_000,
    });
    const chunks = [];
    recorder.addEventListener('dataavailable', ({ data }) => chunks.push(data));
    const stopped = new Promise((resolve) => recorder.addEventListener('stop', resolve, { once: true }));
    recorder.start();
    for (let i = 0; i < 96; i++) {
      const x = 20 + 200 * (1 - Math.abs(i / 48 - 1));
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, 0, 240, 100);
      ctx.fillStyle = '#a3e635';
      ctx.beginPath();
      ctx.arc(x, 50, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '12px monospace';
      ctx.fillText(String(i).padStart(2, '0'), 10, 18);
      await new Promise((resolve) => setTimeout(resolve, 1000 / 24));
    }
    recorder.stop();
    await stopped;
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  await writeFile('test-pages/sample.webm', Uint8Array.from(bytes));
  console.log('Wrote a local ' + bytes.length + '-byte WebM clip.');
} finally {
  await browser.close();
}
