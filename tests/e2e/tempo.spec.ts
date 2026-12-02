import { fileURLToPath } from 'node:url';
import { chromium, expect, test as base } from '@playwright/test';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { createFixtureServer } from '../../scripts/server.mjs';

type Tempo = { context: BrowserContext; page: Page; popup: Page; worker: Worker; tabId: number };
const extension = fileURLToPath(new URL('../../dist', import.meta.url));
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const test = base.extend<{ tempo: Tempo }, { fixtureOrigin: string }>({
  fixtureOrigin: [async ({ browserName }, use) => {
    if (browserName !== 'chromium') throw new Error('Tempo tests require Chromium.');
    const server = createFixtureServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Fixture port unavailable.');
      await use('http://127.0.0.1:' + address.port);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }, { scope: 'worker' }],
  tempo: async ({ fixtureOrigin }, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        '--disable-extensions-except=' + extension,
        '--load-extension=' + extension,
        '--autoplay-policy=no-user-gesture-required',
      ],
    });
    try {
      const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
      const page = context.pages()[0] ?? await context.newPage();
      await page.goto(fixtureOrigin + '/test-pages/');
      await expect(page.locator('#ball')).toHaveAttribute('data-frames', /^\d+$/);
      await page.bringToFront();
      const tabId = await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id === undefined) throw new Error('Fixture tab unavailable');
        return tab.id;
      });
      // Open the real popup document in an inactive tab so it targets the visible fixture tab.
      const created = context.waitForEvent('page');
      await worker.evaluate(() => chrome.tabs.create({ active: false, url: chrome.runtime.getURL('popup.html') }));
      const popup = await created;
      await expect(popup.getByLabel('Playback speed')).toBeEnabled();
      await use({ context, page, popup, worker, tabId });
    } finally {
      await context.close();
    }
  },
});

function preset(popup: Page, speed: string) {
  return popup.locator('#presets').getByRole('button', { name: speed + '×', exact: true });
}

async function setSpeed(popup: Page, speed: string) {
  const button = preset(popup, speed);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

async function count(page: Page): Promise<number> {
  return Number(await page.locator('#counter').textContent());
}

function snapshot(page: Page) {
  return page.evaluate(() => {
    const ball = document.querySelector<HTMLCanvasElement>('#ball')!;
    return {
      x: Number(ball.dataset.x),
      frames: Number(ball.dataset.frames),
      timestamp: Number(ball.dataset.timestamp),
      date: Date.now(),
      perf: performance.now(),
      epoch: performance.timeOrigin,
    };
  });
}

test('the popup sets 0.25× and slows the existing interval by about four times', async ({ tempo }) => {
  const { page, popup, worker, tabId } = tempo;
  const before = await count(page);
  await wait(1600);
  const normal = await count(page) - before;
  await setSpeed(popup, '0.25');
  const slowerBefore = await count(page);
  await wait(1600);
  const slow = await count(page) - slowerBefore;
  expect(normal).toBeGreaterThanOrEqual(12);
  expect(slow / normal).toBeGreaterThanOrEqual(0.16);
  expect(slow / normal).toBeLessThanOrEqual(0.36);
  await expect.poll(() => worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId)).toBe('.25×');
});

test('pause freezes the canvas and clocks, and Step flushes exactly one frame', async ({ tempo }) => {
  const { page, popup } = tempo;
  await popup.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(popup.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await wait(100);
  const frozen = await snapshot(page);
  await wait(250);
  expect(await snapshot(page)).toEqual(frozen);
  expect(Math.abs(frozen.date - (frozen.epoch + frozen.perf))).toBeLessThan(1.1);

  const details = await page.evaluate(() => {
    class SubDate extends Date {}
    return {
      date: new Date().getTime(),
      instance: new SubDate() instanceof SubDate && new Date() instanceof Date,
      callable: Date() === new Date().toString(),
      explicit: new Date(1997, 0, 2).getFullYear(),
      parsed: Date.parse('2000-01-01T00:00:00Z'),
      constructor: Date.prototype.constructor === Date,
    };
  });
  expect(details).toEqual({ date: frozen.date, instance: true, callable: true, explicit: 1997, parsed: 946684800000, constructor: true });

  await popup.getByRole('button', { name: 'Step', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).frames).toBe(frozen.frames + 1);
  const stepped = await snapshot(page);
  expect(Math.abs(stepped.x - frozen.x)).toBe(3);
  expect(stepped.perf - frozen.perf).toBeCloseTo(1000 / 60, 7);
  expect(stepped.timestamp).toBeCloseTo(stepped.perf, 7);
  expect(Math.abs((stepped.date - frozen.date) - (stepped.perf - frozen.perf))).toBeLessThan(1.1);
  await wait(200);
  expect(await snapshot(page)).toEqual(stepped);

  await popup.getByLabel('On-page HUD').check();
  const hud = page.locator('tempo-hud');
  await expect(hud).toBeAttached();
  expect(await hud.evaluate((element) => element.shadowRoot)).toBeNull();
  await popup.getByLabel('On-page HUD').uncheck();
  await expect(hud).toHaveCount(0);
});

test('CSS, transitions, WAAPI, media and Web Audio respond to the same controls', async ({ tempo }) => {
  const { page, popup } = tempo;
  await page.evaluate(async () => {
    const video = document.querySelector('video')!;
    video.playbackRate = 1.5;
    video.preservesPitch = false;
    await video.play();
    const audio = new AudioContext();
    Object.assign(window, { tempoTestAudio: audio });
    await audio.resume();
  });
  const visual = () => page.evaluate(() => {
    const animations = document.getAnimations();
    const video = document.querySelector('video')!;
    const audio = (window as typeof window & { tempoTestAudio?: AudioContext }).tempoTestAudio!;
    return {
      css: animations.find((animation) => animation instanceof CSSAnimation)?.currentTime as number,
      cssRate: animations.find((animation) => animation instanceof CSSAnimation)?.playbackRate,
      transition: animations.find((animation) => animation instanceof CSSTransition)?.playState,
      waapi: animations.find((animation) => animation.id === 'late')?.playState,
      mediaRate: video.playbackRate, pitch: video.preservesPitch, mediaPaused: video.paused, audio: audio.state,
    };
  });
  await setSpeed(popup, '0.5');
  await expect.poll(visual).toMatchObject({ cssRate: 0.5, mediaRate: 0.75, pitch: true, mediaPaused: false, audio: 'running' });
  await page.locator('#transition').click();
  await expect.poll(async () => (await visual()).transition).toBe('running');
  await setSpeed(popup, '0');
  await page.evaluate(() => {
    const late = document.querySelector('section')!.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 1500 });
    late.id = 'late';
  });
  await expect.poll(visual).toMatchObject({ transition: 'paused', waapi: 'paused', mediaPaused: true, audio: 'suspended' });
  const prior = (await visual()).css;
  await popup.getByRole('button', { name: 'Step', exact: true }).click();
  await expect.poll(async () => (await visual()).css - prior).toBeCloseTo(1000 / 60, 5);
  await page.locator('video').evaluate((element: HTMLVideoElement) => { element.playbackRate = 1.25; });
  await setSpeed(popup, '1');
  await expect.poll(visual).toMatchObject({ cssRate: 1, mediaRate: 1.25, pitch: false, mediaPaused: false, audio: 'running' });
});

test('same-origin frames and both dedicated worker types freeze and step together', async ({ tempo }) => {
  const { page, popup } = tempo;
  for (const id of ['#worker', '#module-worker']) {
    await expect(page.locator(id)).toHaveAttribute('data-echo', 'hello');
    await expect(page.locator(id)).not.toHaveText('0');
  }
  const child = page.frameLocator('iframe').locator('#frame-counter');
  await expect(child).not.toHaveText('0');
  const counts = async () => Promise.all([child, page.locator('#worker'), page.locator('#module-worker')]
    .map(async (element) => Number(await element.textContent())));
  await setSpeed(popup, '0');
  await wait(175);
  const frozen = await counts();
  await wait(325);
  expect(await counts()).toEqual(frozen);
  await popup.getByRole('button', { name: 'Step', exact: true }).click({ modifiers: ['Shift'] });
  await expect.poll(async () => (await counts()).map((value, i) => value - frozen[i]!)).toEqual([10, 10, 10]);
});

test('origin preferences apply across tabs and a tab override stays local', async ({ tempo, fixtureOrigin }) => {
  const { page, popup, context, worker } = tempo;
  const other = await context.newPage();
  await other.goto(fixtureOrigin + '/test-pages/');
  await page.bringToFront();
  await popup.getByLabel('Apply to').selectOption('origin');
  await setSpeed(popup, '0.25');
  await expect.poll(() => other.evaluate(() => document.getAnimations()[0]?.playbackRate)).toBe(0.25);
  await expect.poll(() => worker.evaluate(async (key) => {
    const data = await chrome.storage.local.get(key);
    return (data[key] as { speed?: number } | undefined)?.speed;
  }, 'origin:' + fixtureOrigin)).toBe(0.25);
  await popup.getByLabel('Apply to').selectOption('tab');
  await setSpeed(popup, '0');
  await expect.poll(() => page.evaluate(() => document.getAnimations()[0]?.playState)).toBe('paused');
  expect(await other.evaluate(() => document.getAnimations()[0]?.playbackRate)).toBe(0.25);
  await other.reload();
  await expect.poll(() => other.evaluate(() => document.getAnimations()[0]?.playbackRate)).toBe(0.25);
});

test('stepping exposes the race and runs timed idle callbacks without releasing canceled timers', async ({ tempo }) => {
  const { page, popup } = tempo;
  await setSpeed(popup, '0');
  await page.locator('#start-race').click();
  await page.evaluate(() => {
    const race = document.querySelector('#race') as HTMLOutputElement;
    const canceled = setInterval(() => { race.dataset.canceled = 'fired'; }, 20);
    clearTimeout(canceled);
    requestIdleCallback((deadline) => {
      race.dataset.idle = String(deadline.didTimeout);
    }, { timeout: 25 });
  });
  const step = popup.getByRole('button', { name: 'Step', exact: true });
  const race = page.locator('#race');
  await expect(race).toHaveText('Loading');
  for (let i = 0; i < 4; i++) await step.click();
  await expect(race).toHaveText('New response');
  await expect(race).toHaveAttribute('data-idle', 'true');
  for (let i = 0; i < 2; i++) await step.click();
  await expect(race).toHaveText('Stale response');
  expect(await race.getAttribute('data-canceled')).toBeNull();
});

test('the demo reference keeps running while the controlled copy is paused', async ({ tempo, fixtureOrigin }) => {
  const { page, popup } = tempo;
  await page.goto(fixtureOrigin + '/demo/');
  const reference = page.frameLocator('iframe[title="Reference animation at regular speed"]').locator('#ticks');
  const controlled = page.frameLocator('iframe[title="Animation controlled by Tempo"]').locator('#ticks');
  await expect(reference).not.toHaveText('0');
  await expect(controlled).not.toHaveText('0');
  await setSpeed(popup, '0');
  await wait(150);
  const referenceBefore = Number(await reference.textContent());
  const controlledBefore = await controlled.textContent();
  await expect.poll(async () => Number(await reference.textContent())).toBeGreaterThan(referenceBefore + 2);
  await expect(controlled).toHaveText(controlledBefore!);
});
