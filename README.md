# Tempo

Tempo is an MIT-licensed Chrome and Chromium extension for slowing down, pausing, and stepping through page time. Use it to inspect an animation, reproduce a UI race, or watch a game loop advance one frame at a time.

![The same scene running at 1× alongside Tempo at quarter speed, paused, and advancing one frame at a time.](docs/tempo-demo.gif)

The project guide covers setup, the clock and scheduler, browser compatibility, and the development workflow. [Tempo Project Guide (Word)](docs/Tempo%20Project%20Guide.docx)

## Install unpacked

Use Chrome or Chromium 121 or newer and Node.js 22.13 or newer. The repository pins pnpm in [package.json](package.json).

~~~sh
pnpm install --frozen-lockfile
pnpm build
~~~

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select the generated `dist` folder.
3. Pin Tempo to the toolbar and reload the page you want to debug. For local HTML files, enable **Allow access to file URLs** in Tempo’s extension details.

**Chrome Web Store** · Listing link placeholder.

## Use Tempo

- Move the slider from **0× to 4×** or choose **0×**, **0.1×**, **0.25×**, **0.5×**, **1×**, or **2×**. The badge shows the current speed.
- **Pause** freezes virtual time. **Resume** returns to the last positive speed. Choose **1×** to return to normal speed.
- While paused, click **Step** to advance one frame and run due timers. The default is 1000/60 milliseconds. Change **Step size** to any value from 1 to 1,000 milliseconds. Shift-click **Step** to advance one virtual second and run a single animation-frame batch.
- Select **This tab** before editing to keep changes in that tab until it closes. Select **This origin** before editing to remember settings across browser sessions for that scheme, host, and port. A tab with its own override keeps it when other tabs change the origin preference. Other tabs on that origin inherit the preference.
- Enable the **On-page HUD** to show speed, paused state, and virtual elapsed time since injection.

### Hotkeys

| Action | Default |
| --- | --- |
| Toggle pause | Alt+Shift+P |
| Step once while paused | Alt+Shift+Period |
| Slower | Alt+Shift+Down |
| Faster | Alt+Shift+Up |
| Reset to 1× | Assign in `chrome://extensions/shortcuts` |

Chrome accepts four suggested shortcuts per extension. All five commands can be reassigned. [Chrome Commands API](https://developer.chrome.com/docs/extensions/reference/api/commands)

## Run the demo

~~~sh
pnpm dev
~~~

Open the [side-by-side demo](http://127.0.0.1:4173/demo/) and change Tempo’s speed. The two panels run identical code. The reference runs in a sandboxed frame at 1× and the other inherits the tab’s clock. The [test pages](http://127.0.0.1:4173/test-pages/) also have a canvas game, CSS keyframes and a transition, a local video, a same-origin iframe, and classic and module worker timers.

### Debug a race condition with Tempo

1. Open the test pages and select **Pause** in Tempo.
2. Click **Start race**. The UI shows **Loading** while two completion timers are pending.
3. Step four times at the default step size. At roughly 66.7 virtual milliseconds, the newer request has completed and the UI reads **New response**.
4. Step twice more. At 100 virtual milliseconds, the 90 ms timer has overwritten the result with **Stale response**.
5. In the fixture, replace the stale completion callback with the same `showResponse` function used by the newer request. Reload and repeat the steps to verify that the newer result remains visible. [Race fixture](test-pages/fixtures.js)

## Architecture

~~~mermaid
flowchart LR
  Popup["Popup and Chrome commands"] --> Background["MV3 background service worker"]
  Background <--> Storage["Local origin preferences and session tab state"]
  Background --> Isolated["Isolated content script"]
  Isolated <-->|"window.postMessage"| Main["MAIN-world script at document start"]
  Isolated --> Hud["HUD in a closed shadow root"]
  Main --> Clock["Virtual clock and timer scheduler"]
  Main --> Media["CSS, WAAPI, media and Web Audio"]
  Main --> Frames["Same-origin descendant frames"]
  Main --> Workers["Dedicated workers with a bundled bootstrap"]
~~~

The clock rebases when speed changes, preserving virtual time across the transition. The scheduler uses a min-heap for deadlines, a native timeout for the next timer, and native animation and idle callbacks as drivers. At the untouched 1× default, page callbacks run through the native scheduler and Tempo tracks pending handles for migration. Returning to 1× after changing time preserves the virtual clock’s accumulated offset. Date uses the same virtual timeline as `performance.now()` with native millisecond precision.

### Permissions and privacy

| Access | Purpose |
| --- | --- |
| `storage` | Keep origin preferences across sessions and tab overrides for the lifetime of the tab. |
| `activeTab` | Identify the selected tab and its origin after using the popup or an extension shortcut. |
| `content_scripts.matches` | Start the clock before page code on eligible HTTP, HTTPS, and enabled file URLs. Chrome handles injection declaratively. |

Tempo stores settings on the device. It collects no telemetry, makes no network requests for its own operation, and ships all code in the extension. A wrapped worker still loads the script URL the page requested. The randomly selected bridge channel routes messages within the page and is visible to page scripts. The bridge has no route from page messages to privileged extension actions. [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)

## Known limits

- Browser and OS events, `event.timeStamp`, network latency, streaming delivery, and server-side timers continue on real time. JavaScript events and microtasks can still run while paused. A step’s timer callbacks run together, so tasks can interleave differently from normal browser playback. Extremely busy steps may defer timers after 10,000 callbacks to keep the page responsive.
- Native string and `TrustedScript` timers stay on real time and retain the page’s Content Security Policy. Timeout-free idle callbacks wait for a native idle opportunity after resume. Sites that check browser function identity or compare clocks can detect timing changes.
- CSS keyframes, transitions, and document-timeline Web Animations are supported. Scroll- and view-driven animations and some animations inside closed component shadow roots are outside the controller’s reach. Video pausing uses the browser’s media playback APIs. Step advances the JavaScript and animation timelines while media stays paused without seeking. Browser decoding and playback-rate limits still apply.
- Web Audio contexts can be suspended and resumed. Audio graphs and `AudioContext.currentTime` retain their native playback rate.
- Same-origin frame trees share rate and step messages. A frame that has already observed a clock ahead of the parent keeps a monotonic local clock and can retain an offset. Chrome’s internal pages, the Web Store, sandboxed opaque origins, and cross-origin frame trees are outside top-frame control. Early scripts in newly loaded documents may run at 1× before stored settings arrive.
- Dedicated workers with same-origin HTTP or HTTPS classic and module scripts are supported where the page policy allows blob workers and script imports. Cross-origin URLs and workers created from page-owned blob or data URLs use Chrome’s native behavior. A blocked bootstrap may also prevent wrapping. A wrapped worker has a blob location, so code relying on `self.location` or relative `fetch()` can behave differently. Classic relative `importScripts()` resolves against the original script URL. Module messages queued during startup are re-dispatched and can have a different `isTrusted` value. Shared workers, service workers, nested dedicated workers, and worklets are outside Tempo’s worker controller.

## Verify and package

~~~sh
pnpm lint
pnpm typecheck
pnpm test
pnpm exec playwright install chromium --no-shell
pnpm test:e2e
pnpm package
~~~

The Playwright suite serves the fixtures on loopback and loads the built extension in a persistent Chromium context. The package command produces `release/tempo-0.1.0.zip` with the manifest at its root. GitHub Actions runs the checks and uploads the ZIP. [CI workflow](.github/workflows/ci.yml) · [Playwright extension testing](https://playwright.dev/docs/chrome-extensions)

See the [MIT license](LICENSE).
