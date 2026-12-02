import { formatSpeed, PRESETS } from '../shared/protocol';
import type { Action, ExtensionRequest, ExtensionResponse, Scope, ViewState } from '../shared/protocol';

const controls = document.querySelector<HTMLFieldSetElement>('#controls')!;
const current = document.querySelector<HTMLOutputElement>('#current')!;
const speed = document.querySelector<HTMLInputElement>('#speed')!;
const presets = document.querySelector<HTMLDivElement>('#presets')!;
const pause = document.querySelector<HTMLButtonElement>('#pause')!;
const step = document.querySelector<HTMLButtonElement>('#step')!;
const stepSize = document.querySelector<HTMLInputElement>('#step-size')!;
const scope = document.querySelector<HTMLSelectElement>('#scope')!;
const hud = document.querySelector<HTMLInputElement>('#hud')!;
const notice = document.querySelector<HTMLParagraphElement>('#notice')!;
let tabId: number | undefined;
let state: ViewState | undefined;
let queued: Promise<void> = Promise.resolve();
let revision = 0;

function render(next: ViewState): void {
  state = next;
  const { settings } = next;
  controls.disabled = !next.available;
  current.value = formatSpeed(settings.speed);
  current.dataset.paused = String(settings.speed === 0);
  speed.value = String(settings.speed);
  pause.textContent = settings.speed === 0 ? 'Resume' : 'Pause';
  step.disabled = settings.speed !== 0;
  stepSize.value = String(Number(settings.stepMs.toFixed(3)));
  scope.value = next.scope;
  scope.options[1]!.disabled = !next.origin;
  scope.title = next.origin ?? '';
  hud.checked = settings.hud;
  for (const button of presets.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === settings.speed));
  }
  notice.textContent = next.available ? '' : 'Tempo is unavailable on this page.';
}

async function send(request: ExtensionRequest): Promise<ViewState> {
  const response = await chrome.runtime.sendMessage(request) as ExtensionResponse | undefined;
  if (!response || !response.ok || !response.state) {
    throw new Error(response && !response.ok ? response.error : 'Could not connect to Tempo.');
  }
  return response.state;
}

function act(action: Action): void {
  if (tabId === undefined) return;
  const id = tabId;
  const sequence = ++revision;
  queued = queued.then(async () => {
    const next = await send({ type: 'tempo:change', tabId: id, action });
    if (sequence === revision) render(next);
  }).catch((error: unknown) => {
    if (sequence !== revision) return;
    if (state) render(state);
    notice.textContent = error instanceof Error ? error.message : 'Could not update Tempo.';
  });
}

for (const value of PRESETS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = formatSpeed(value);
  button.dataset.speed = String(value);
  button.addEventListener('click', () => act({ kind: 'speed', value }));
  presets.append(button);
}

speed.addEventListener('input', () => {
  current.value = formatSpeed(speed.valueAsNumber);
  act({ kind: 'speed', value: speed.valueAsNumber });
});
pause.addEventListener('click', () => act({ kind: 'toggle-pause' }));
step.addEventListener('click', (event) => act({ kind: 'step', long: event.shiftKey }));
stepSize.addEventListener('change', () => {
  if (stepSize.checkValidity() && Number.isFinite(stepSize.valueAsNumber)) {
    act({ kind: 'step-size', value: stepSize.valueAsNumber });
  } else if (state) render(state);
});
scope.addEventListener('change', () => act({ kind: 'scope', value: scope.value as Scope }));
hud.addEventListener('change', () => act({ kind: 'hud', value: hud.checked }));

void chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
  if (tab?.id === undefined) throw new Error('No active tab.');
  tabId = tab.id;
  render(await send({ type: 'tempo:get', tabId }));
}).catch((error: unknown) => {
  notice.textContent = error instanceof Error ? error.message : 'Could not connect to Tempo.';
});
