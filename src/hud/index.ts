import { formatSpeed } from '../shared/protocol';
import type { PageStatus } from '../shared/protocol';

export function createHud() {
  let host: HTMLElement | undefined;
  let value: HTMLOutputElement | undefined;
  let current: PageStatus | undefined;
  let enabled = false;

  function render(): void {
    if (!enabled || !document.documentElement || !current) return;
    if (!host) {
      host = document.createElement('tempo-hud');
      const shadow = host.attachShadow({ mode: 'closed' });
      const stylesheet = new CSSStyleSheet();
      stylesheet.replaceSync(
        ':host{all:initial!important;position:fixed!important;right:12px!important;bottom:12px!important;' +
        'z-index:2147483647!important;pointer-events:none!important;color-scheme:light dark}' +
        'output{display:block;padding:7px 10px;border:1px solid #738778;border-radius:7px;background:#11241c;' +
        'color:#e4fce8;font:600 12px/1.25 system-ui,sans-serif;box-shadow:0 2px 10px #0005;white-space:nowrap}',
      );
      shadow.adoptedStyleSheets = [stylesheet];
      value = document.createElement('output');
      value.setAttribute('aria-label', 'Tempo virtual time');
      // The changing clock stays out of the screen reader live region queue.
      value.setAttribute('aria-live', 'off');
      shadow.append(value);
    }
    if (!host.isConnected) document.documentElement.append(host);
    const rate = current.speed === 0 ? 'Paused' : formatSpeed(current.speed);
    value!.textContent = 'Tempo · ' + rate + ' · ' + (current.elapsed / 1000).toFixed(2) + ' s';
  }

  return {
    enable(show: boolean) {
      enabled = show;
      if (show) render();
      else host?.remove();
    },
    update(status: PageStatus) {
      current = status;
      render();
    },
  };
}
