import { DEFAULT_STEP_MS, isSpeed } from '../core/clock';

export type Scope = 'tab' | 'origin';
export interface Settings {
  speed: number;
  resumeSpeed: number;
  stepMs: number;
  hud: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  speed: 1,
  resumeSpeed: 1,
  stepMs: DEFAULT_STEP_MS,
  hud: false,
};

export interface ClockSample {
  speed: number;
  nativeEpoch: number;
  virtualEpoch: number;
}

export type PageCommand = { kind: 'settings'; settings: Settings } | { kind: 'step'; ms: number };
export type PageStatus = { kind: 'status'; elapsed: number; speed: number };
export const TO_MAIN = 'tempo:isolated';
export const FROM_MAIN = 'tempo:main';
export const PRESETS = [0, 0.1, 0.25, 0.5, 1, 2] as const;

export type Action =
  | { kind: 'speed'; value: number }
  | { kind: 'scope'; value: Scope }
  | { kind: 'hud'; value: boolean }
  | { kind: 'step-size'; value: number }
  | { kind: 'step'; long: boolean }
  | { kind: 'toggle-pause' | 'slower' | 'faster' | 'reset-speed' };

export interface ViewState {
  settings: Settings;
  scope: Scope;
  origin: string | null;
  available: boolean;
}

export type ExtensionRequest =
  | { type: 'tempo:ready' }
  | { type: 'tempo:get'; tabId: number }
  | { type: 'tempo:change'; tabId: number; action: Action };

export type ExtensionResponse = { ok: true; state?: ViewState } | { ok: false; error: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isStep(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 1000;
}

export function isSettings(value: unknown): value is Settings {
  return isRecord(value) && isSpeed(value.speed) && isSpeed(value.resumeSpeed) && value.resumeSpeed > 0
    && isStep(value.stepMs) && typeof value.hud === 'boolean';
}

export function isSample(value: unknown): value is ClockSample {
  return isRecord(value) && isSpeed(value.speed) && typeof value.nativeEpoch === 'number'
    && Number.isFinite(value.nativeEpoch) && typeof value.virtualEpoch === 'number' && Number.isFinite(value.virtualEpoch);
}

export function isPageCommand(value: unknown): value is PageCommand {
  return isRecord(value) && (
    (value.kind === 'settings' && isSettings(value.settings)) || (value.kind === 'step' && isStep(value.ms))
  );
}

export function isAction(value: unknown): value is Action {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case 'speed': return isSpeed(value.value);
    case 'scope': return value.value === 'tab' || value.value === 'origin';
    case 'hud': return typeof value.value === 'boolean';
    case 'step-size': return isStep(value.value);
    case 'step': return typeof value.long === 'boolean';
    case 'toggle-pause':
    case 'slower':
    case 'faster':
    case 'reset-speed': return true;
    default: return false;
  }
}

export function formatSpeed(speed: number): string {
  return Number(speed.toFixed(2)) + '×';
}
