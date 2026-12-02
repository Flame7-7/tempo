import { DEFAULT_SETTINGS, FROM_MAIN, isPageCommand, isRecord, TO_MAIN } from '../shared/protocol';
import type { ClockSample, Settings } from '../shared/protocol';
import { installClock } from './realm';
import { installAnimations } from './animations';
import { installMedia } from './media';
import { installAudio } from './audio';
import { connectFrames } from './frames';
import { installWorkers } from './workers';

const realm = installClock();
const animations = installAnimations(realm.native.frame!, realm.native.cancelFrame!);
const media = installMedia(realm.native.frame!, realm.native.cancelFrame!);
const audio = installAudio();
const workers = installWorkers(realm);
const post = window.postMessage.bind(window);
const target = window.origin === 'null' ? '*' : window.origin;
let channel: string | undefined;
let hudTick: number | undefined;
let settings = { ...DEFAULT_SETTINGS };
let inherited: ClockSample | undefined;

function apply(next: Settings, sample?: ClockSample): void {
  settings = next;
  if (sample) realm.sync(sample);
  else realm.setSpeed(next.speed);
  animations.setSpeed(next.speed);
  media.setSpeed(next.speed);
  audio.setSpeed(next.speed);
  showHud(window.top === window && next.hud);
}

function advance(ms: number): void {
  realm.step(ms);
  animations.step(ms);
  if (hudTick !== undefined) status();
}

const frames = connectFrames(
  () => ({ settings, sample: inherited ?? realm.sample() }),
  ({ settings: next, sample, step }) => {
    if (step !== undefined && realm.clock.speed === 0) advance(step);
    inherited = sample;
    apply(next, sample);
    workers.broadcast(realm.sample(), step);
    frames.broadcast({ settings: next, sample, step });
  },
);

function status(): void {
  if (channel) post({ source: FROM_MAIN, channel, kind: 'status', elapsed: realm.elapsed(), speed: realm.clock.speed }, target);
}

function showHud(show: boolean): void {
  if (show && hudTick === undefined) hudTick = realm.native.interval(status, 125);
  if (!show && hudTick !== undefined) {
    realm.native.clearInterval(hudTick);
    hudTick = undefined;
  }
  if (show) status();
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (event.source !== window || event.origin !== window.origin) return;
  const packet = event.data;
  if (!isRecord(packet) || packet.source !== TO_MAIN || typeof packet.channel !== 'string') return;
  if (packet.kind === 'connect') {
    if (!/^[a-f0-9-]{36}$/.test(packet.channel) || (channel && packet.channel !== channel)) return;
    channel = packet.channel;
    post({ source: FROM_MAIN, channel, kind: 'connected' }, target);
    return;
  }
  if (!channel || packet.channel !== channel || !isPageCommand(packet.command)) return;
  const command = packet.command;
  if (command.kind === 'settings') {
    const speedChanged = settings.speed !== command.settings.speed;
    apply(command.settings);
    const sample = realm.sample();
    if (speedChanged) workers.broadcast(sample);
    frames.broadcast({ settings, sample });
  } else if (realm.clock.speed === 0) {
    advance(command.ms);
    const sample = realm.sample();
    workers.broadcast(sample, command.ms);
    frames.broadcast({ settings, sample, step: command.ms });
  }
});

post({ source: FROM_MAIN, kind: 'ready' }, target);
