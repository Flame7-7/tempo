import { FROM_MAIN, isPageCommand, isRecord, TO_MAIN } from '../shared/protocol';
import { isSpeed } from '../core/clock';
import { createHud } from '../hud';
import type { ExtensionRequest, ExtensionResponse, PageCommand } from '../shared/protocol';

const channel = [...crypto.getRandomValues(new Uint8Array(18))]
  .map((byte) => byte.toString(16).padStart(2, '0')).join('');
const target = window.origin === 'null' ? '*' : window.origin;
const pending: PageCommand[] = [];
let connected = false;
const hud = window.top === window ? createHud() : undefined;

function connect(): void {
  window.postMessage({ source: TO_MAIN, kind: 'connect', channel }, target);
}

function relay(command: PageCommand): void {
  if (command.kind === 'settings') hud?.enable(command.settings.hud);
  if (connected) window.postMessage({ source: TO_MAIN, channel, command }, target);
  else pending.push(command);
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const data = event.data;
  if (event.source !== window || event.origin !== window.origin || !isRecord(data) || data.source !== FROM_MAIN) return;
  if (!connected && data.kind === 'ready') connect();
  if (data.kind === 'connected' && data.channel === channel && !connected) {
    connected = true;
    for (const command of pending.splice(0)) relay(command);
  }
  if (connected && data.channel === channel && data.kind === 'status' && isSpeed(data.speed)
    && typeof data.elapsed === 'number' && Number.isFinite(data.elapsed)) {
    hud?.update({ kind: 'status', speed: data.speed, elapsed: data.elapsed });
  }
});

chrome.runtime.onMessage.addListener((message: unknown, sender, acknowledge) => {
  if (sender.id === chrome.runtime.id && isPageCommand(message)) {
    relay(message);
    acknowledge(true);
  }
});
connect();

if (window.top === window) {
  const request: ExtensionRequest = { type: 'tempo:ready' };
  void (chrome.runtime.sendMessage(request) as Promise<ExtensionResponse>).then((response) => {
    if (response?.ok && response.state) relay({ kind: 'settings', settings: response.state.settings });
  }).catch(() => {});
}
