import {
  DEFAULT_SETTINGS, formatSpeed, isAction, isRecord, isSettings, PRESETS,
} from '../shared/protocol';
import type { Action, ExtensionResponse, PageCommand, Scope, Settings, ViewState } from '../shared/protocol';

interface TabState {
  scope: Scope;
  origin: string | null;
  available: boolean;
  override?: Settings;
}

const toolbarColor = '#285746';
const pausedColor = '#78440e';
const speedStops = [...PRESETS, 4];
const slowerStops = [...speedStops].reverse();
let work: Promise<unknown> = Promise.resolve();

function serial<T>(task: () => Promise<T>): Promise<T> {
  const result = work.then(task);
  work = result.catch(() => {});
  return result;
}

function urlInfo(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { available: true, origin: parsed.origin };
    }
    if (parsed.protocol === 'file:') return { available: true, origin: null };
  } catch {
    // A new tab can lack a URL until it navigates.
  }
  return { available: false, origin: null };
}

const tabKey = (id: number) => 'tab:' + id;
const originKey = (origin: string) => 'origin:' + origin;
const stored = async (storage: chrome.storage.StorageArea, key: string): Promise<unknown> =>
  (await storage.get(key))[key];

async function tabState(id: number, url?: string): Promise<TabState> {
  const current = await stored(chrome.storage.session, tabKey(id)) as TabState | undefined;
  const { origin, available } = url === undefined
    ? current ?? { origin: null, available: false }
    : urlInfo(url);
  return {
    scope: origin ? (current?.scope ?? 'tab') : 'tab',
    origin,
    available,
    override: current?.override,
  };
}

async function settingsFor(state: TabState): Promise<Settings> {
  if (state.scope === 'tab' && state.override) return state.override;
  const persisted = state.origin && await stored(chrome.storage.local, originKey(state.origin));
  return isSettings(persisted) ? persisted : { ...DEFAULT_SETTINGS };
}

async function view(state: TabState): Promise<ViewState> {
  return {
    settings: await settingsFor(state),
    scope: state.scope,
    origin: state.origin,
    available: state.available,
  };
}

async function deliver(id: number, command: PageCommand): Promise<boolean> {
  try {
    await chrome.tabs.sendMessage(id, command, { frameId: 0 });
    return true;
  } catch {
    return false;
  }
}

async function badge(id: number, state: ViewState): Promise<void> {
  const formatted = formatSpeed(state.settings.speed);
  const text = !state.available ? '' : formatted.length > 4 && formatted.startsWith('0') ? formatted.slice(1) : formatted;
  await Promise.all([
    chrome.action.setBadgeText({ tabId: id, text }),
    chrome.action.setBadgeBackgroundColor({ tabId: id, color: state.settings.speed === 0 ? pausedColor : toolbarColor }),
  ]).catch(() => {});
}

function withSpeed(settings: Settings, speed: number): Settings {
  return { ...settings, speed, resumeSpeed: speed || settings.resumeSpeed };
}

function nextSettings(settings: Settings, action: Action): Settings {
  switch (action.kind) {
    case 'speed': return withSpeed(settings, action.value);
    case 'hud': return { ...settings, hud: action.value };
    case 'step-size': return { ...settings, stepMs: action.value };
    case 'toggle-pause': return withSpeed(settings, settings.speed === 0 ? settings.resumeSpeed : 0);
    case 'slower': return withSpeed(settings, slowerStops.find((speed) => speed < settings.speed) ?? 0);
    case 'faster': return withSpeed(settings, speedStops.find((speed) => speed > settings.speed) ?? 4);
    case 'reset-speed': return withSpeed(settings, 1);
    default: return settings;
  }
}

async function refresh(id: number, state: ViewState): Promise<void> {
  await Promise.all([deliver(id, { kind: 'settings', settings: state.settings }), badge(id, state)]);
}

async function originChanged(origin: string, sourceId: number): Promise<void> {
  const entries = await chrome.storage.session.get(null);
  await Promise.all(Object.entries(entries).map(async ([key, raw]) => {
    if (!key.startsWith('tab:')) return;
    const id = Number(key.slice(4));
    const state = raw as TabState;
    if (id !== sourceId && state.origin === origin && (state.scope === 'origin' || !state.override)) {
      await refresh(id, await view(state));
    }
  }));
}

async function change(id: number, tab: TabState, action: Action): Promise<ViewState> {
  const current = await view(tab);
  if (!current.available) throw new Error('Tempo is unavailable on this page.');
  if (action.kind === 'step') {
    if (current.settings.speed !== 0) throw new Error('Pause time before stepping.');
    if (!await deliver(id, { kind: 'step', ms: action.long ? 1000 : current.settings.stepMs })) {
      throw new Error('Reload this page to connect Tempo.');
    }
    return current;
  }
  if (action.kind === 'scope') {
    if (action.value === 'origin' && !tab.origin) throw new Error('This page has no settings origin.');
    tab.scope = action.value;
  } else {
    const next = nextSettings(current.settings, action);
    if (tab.scope === 'origin' && tab.origin) {
      await chrome.storage.local.set({ [originKey(tab.origin)]: next });
      await originChanged(tab.origin, id);
    } else {
      tab.override = next;
    }
  }
  await chrome.storage.session.set({ [tabKey(id)]: tab });
  const result = await view(tab);
  await refresh(id, result);
  return result;
}

chrome.runtime.onMessage.addListener((message: unknown, sender, respond: (response: ExtensionResponse) => void) => {
  if (sender.id !== chrome.runtime.id || !isRecord(message)) return false;
  if (message.type === 'tempo:ready' && sender.frameId === 0 && sender.tab?.id !== undefined) {
    const id = sender.tab.id;
    void serial(async () => {
      const tab = await tabState(id, sender.url);
      await chrome.storage.session.set({ [tabKey(id)]: tab });
      const state = await view(tab);
      await badge(id, state);
      respond({ ok: true, state });
    }).catch(() => respond({ ok: false, error: 'Could not load Tempo settings.' }));
    return true;
  }
  if (!sender.url?.startsWith(chrome.runtime.getURL('')) || typeof message.tabId !== 'number'
    || !Number.isInteger(message.tabId) || message.tabId < 0) return false;
  const id = message.tabId;
  if (message.type !== 'tempo:get' && !(message.type === 'tempo:change' && isAction(message.action))) return false;
  const action = isAction(message.action) ? message.action : undefined;
  void serial(async () => {
    const browserTab = await chrome.tabs.get(id);
    const tab = await tabState(id, browserTab.url);
    const state = action ? await change(id, tab, action) : await view(tab);
    respond({ ok: true, state });
  }).catch((error: unknown) => respond({
    ok: false, error: error instanceof Error ? error.message : 'Could not update Tempo.',
  }));
  return true;
});

chrome.commands.onCommand.addListener((command, target) => {
  const action: unknown = command === 'step-frame' ? { kind: 'step', long: false } : { kind: command };
  if (!isAction(action)) return;
  void serial(async () => {
    const [tab] = target ? [target] : await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id !== undefined) await change(tab.id, await tabState(tab.id, tab.url), action);
  }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((id) => {
  void serial(() => chrome.storage.session.remove(tabKey(id))).catch(() => {});
});
chrome.tabs.onUpdated.addListener((id, update) => {
  if (update.url === undefined) return;
  const url = update.url;
  void serial(async () => {
    const tab = await tabState(id, url);
    await chrome.storage.session.set({ [tabKey(id)]: tab });
    await badge(id, await view(tab));
  }).catch(() => {});
});
