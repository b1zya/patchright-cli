# Browser consistency checks and patchright-cli

## What it is for

The tool opens pages, reads and extracts content, fills forms, takes snapshots and keeps a browser profile. It does not solve CAPTCHAs; when a challenge blocks a step, hand the window to the user with `wait-for-user`; report it and stop only when nobody can see or answer it.

## Three layers of browser checks

1. **Protocol markers.** Plain Playwright sends `Runtime.enable`, installs init scripts with `Page.addScriptToEvaluateOnNewDocument`, exposes bindings as `__playwright__binding__` globals and launches Chrome with `--enable-automation`. Each of these can be observed from page JavaScript.
2. **Launch and environment differences.** Headless mode (hidden scrollbars, font overrides, software WebGL, a fixed viewport), a bundled "Chrome for Testing" build, and emulated user agents, locales, timezones and viewports that contradict each other or the real hardware.
3. **Behaviour and network.** A timezone and language that do not match the proxy's region, instant pointer teleports, typing at machine speed, a profile that is brand new on every login.

Sites and compatibility services check these layers; an inconsistency between them is easy to notice.

## What Patchright removes (protocol markers)

- Removes every `Runtime.enable` call; execution contexts are discovered through `Runtime.evaluate` and `Page.createIsolatedWorld` instead. Side effect: `console.*` calls and uncaught exceptions from page scripts are not observable (browser-level log entries such as failed requests and CSP violations still are), which is why `console` explains itself instead of listing page logs.
- Bindings get random names and no global object. Init scripts are not hidden: the current core installs them with `Page.addScriptToEvaluateOnNewDocument`, as Playwright does. Nothing is installed unless you ask for it.
- Launches Chrome without `--enable-automation` and with `--disable-blink-features=AutomationControlled`, so `navigator.webdriver` is `false`. patchright-cli completes a `--disable-blink-features` value of your own with it.
- Keeps the browser cache enabled unless you install routes; skips CORS preflight interception when there are no routes.
- Evaluates `page.evaluate` in an isolated world by default, so your own scripts do not leave traces in the page (use `--main-world` when you need page globals).
- Supports locators inside closed shadow roots.

## What patchright-cli adds (environment and behaviour)

- Real Google Chrome (Edge fallback), persistent profile per session, `viewport: null`, real OS color-scheme and motion preferences. Headless by default; `--headed` gives a maximized real window, which removes the headless differences (font metrics, software WebGL, fixed viewport) and is worth it when a site rejects headless browsers. Headed launches also carry `--test-type=`: Chrome lists Patchright's `--disable-blink-features=AutomationControlled` as an unsupported flag and would otherwise show a warning bar in the window (`--disable-infobars` no longer affects it); the switch is what Playwright passes to its own persistent-context windows and has no page-visible effect that we know of.
- Headless sessions present the headed user agent of the same Chrome build: headless Chrome says `HeadlessChrome/<v>` in `navigator.userAgent`, in workers and in the `User-Agent` header while its client-hint brands, `fullVersionList` and platform are identical to the headed build. The major version comes from the core registry for the bundled Chromium and from the installed executable for Chrome and Edge, and the rest is Chrome's frozen reduced user agent, applied as a context user agent (Chrome's `--user-agent` switch would blank the high-entropy client hints instead). `--no-headless-user-agent` keeps the raw one (and warns).
- Headless sessions present a real screen: headless Chrome reports 800x600 with no taskbar on any machine. With a display, the screen is the host's primary monitor (size, work area, scale), measured without a window, so a profile reports the same screen headed and headless; without one (a server, an SSH or service session) a common desktop of the platform stands in, with a note (`headless-screen`). The window fills the work area. Chrome's own scrollbars stay: Playwright's `--hide-scrollbars` would make them 0 px wide. `--window-size`, `--screen-info` through `--extra-arg`, `--device` and `--mobile` keep their own values.
- `--proxy` with geoip: timezone through the process environment on Linux/macOS (CDP emulation on Windows), language through `--lang` plus the profile's Accept-Language preference (so `navigator.languages` has the natural several entries), coarse geolocation without a silent permission grant, WebRTC restricted to proxied routes.
- Guards: `run-code` is scanned for `unrouteAll()`, `Runtime.enable` and `--enable-automation`; `resize` moves the real window in headed sessions instead of emulating a viewport; Firefox/WebKit and extension attach are refused.
- Optional natural input: curved pointer paths with deceleration, click hold times, per-character typing with pauses.
- A `LeakWarning` for every change from the defaults, `selftest` to verify the browser profile, `identity` and `doctor` to see what the session presents.

## Known remaining differences

- Init scripts (yours, or the ones `exposeFunction`/`clock.install` need) run in the page main world before the page's own: the HTML is untouched, but what they define or patch is visible to page scripts.
- A proxy with a login makes the core answer its authentication through `Fetch.enable`, which pauses every request for a moment; the cache stays on. A proxy that authorizes your IP avoids it.
- The headless user agent is a `Emulation.setUserAgentOverride` with metadata Playwright derives from the string: brands and full versions stay real, `platformVersion` becomes "10.0" on Windows and "10_15_7" on macOS instead of the build-derived value ("20.0.0" on a current Windows 11). No known vendor scores it; `selftest` reports the client-hint versions. Headed has the real value.
- A headless window keeps two small differences from a maximized headed one: `outerWidth - innerWidth` is 16 (a restored window's frame) instead of 0, and `outerHeight - innerHeight` is 8 px taller. The screen, the available screen and the outer window size match.
- A minimized headed window contradicts itself: focus emulation keeps it "visible" and focused while Chrome draws about one frame a second. A window covered by others or on another monitor stays consistent; do not minimize a session's window.
- Emulation APIs are not hidden: user agent, locale, timezone (on Windows), touch and viewport overrides remain visible as overrides. patchright-cli sets only the headless user agent (above) and, with geoip, what the platform cannot do otherwise.
- `clock.install()` and WebAuthn leave `__pwClock` / `__pwWebAuthnBinding` globals.
- Input events are CDP-dispatched. Natural input changes their shape and timing, not their origin; event checks that reject CDP input need operating-system input, which is outside this tool.
- WebSockets are not patched.
- The bundled Chromium differs in brand; the tool warns loudly when it is all that is available.

## Warning catalog

| key | severity | meaning |
|---|---|---|
| `bundled-chromium` | HIGH, unsilenceable | no Chrome/Edge found, or `--browser=chromium` |
| `proxy-without-geoip` | HIGH, unsilenceable | `--proxy` with `--no-geoip`, unless both `--timezone` and `--locale` are given |
| `geoip-failed` | HIGH | the exit-IP lookup failed; host values kept |
| `headless` | MEDIUM | headless (the default) together with `--proxy` |
| `headless-user-agent` | INFO (note) | every headless launch: the user agent it presents |
| `headless-user-agent-unknown` | MEDIUM | headless when the browser version cannot be read, so `HeadlessChrome` stays |
| `headless-user-agent-disabled` | HIGH | `--no-headless-user-agent` or `stealth.headlessUserAgent: false`: the raw `HeadlessChrome` user agent |
| `headless-screen` | INFO (note) | headless with no display to measure: a common desktop of the platform instead of 800x600 |
| `custom-executable` | LOW | `browser.launchOptions.executablePath` in the config: that file is launched instead of an installed channel |
| `device-emulation` | HIGH | `--mobile`, `--device`, or touch, scale and screen in `contextOptions` |
| `user-agent` | HIGH | `contextOptions.userAgent` in the config, or a `--user-agent` switch |
| `manual-geo` | MEDIUM | `--timezone`/`--locale` while geoip is active |
| `timezone-emulation` | MEDIUM | Windows: timezone set through CDP; anywhere: `contextOptions.timezoneId` |
| `viewport-emulation` | MEDIUM | fixed viewport, or `resize` in a headless session |
| `media-emulation` | LOW | `set-color-scheme`, `set-reduced-motion`, `set-forced-colors`, `set-contrast`, `set-media`, or the same in `contextOptions` |
| `route-fetch` | MEDIUM | `route --upstream` to a remote host, or `route --allow-origin` without a mocked body: the request leaves from Node, not Chrome |
| `init-script-route` | MEDIUM | `browser.initScript` in the config, or `run-code` using `addInitScript`/`exposeFunction`/`routeWebSocket`/`clock.install` |
| `run-code-emulation` | MEDIUM | `run-code` using `setViewportSize`, `setUserAgent`, `Emulation.*` |
| `highlight-dom` | MEDIUM | `highlight`, `video-show-actions`, `video-start --cursor`, or `run-code` using `addScriptTag`/`addStyleTag` |
| `recorder-injection` | HIGH | `recording-start`: a `__pw_recorder` binding and an overlay element on the page until `recording-stop` |
| `locale-emulation` | LOW | macOS and `--isolated`: locale set through CDP; anywhere: `contextOptions.locale` |
| `route-cache` | LOW | routes disable the browser cache: `route`, `run-code` with `route()`, `network.allowedOrigins`/`blockedOrigins` in the config |
| `main-world-eval` | LOW | `eval --main-world`, or `isolatedContext: false` in `run-code` |
| `cdp-session` | MEDIUM | `run-code` opens its own CDP session (`newCDPSession()`), bypassing the driver defaults |
| `tracing` | LOW | `tracing-start`, or `tracing.start` in `run-code` |
| `cdp-attach` | LOW | `attach --cdp` |
| `channel-changed` | LOW | a profile reopened with another browser channel |
| `extra-arg` | LOW | `--extra-arg`, or an unvetted switch in `browser.launchOptions.args` |
| `ignored-default-args` | HIGH | `browser.launchOptions.ignoreDefaultArgs` removes Playwright defaults; the automation, headless and debugging switches are kept |
| `automation-switch` | HIGH | `--enable-automation` among the launch switches |
| `granted-permissions` | LOW | `--grant`, or `contextOptions.permissions`: granted to every origin before any site asked |
| `no-focus-emulation` | LOW | `--no-focus-emulation` |
| `console-unavailable` | INFO | `console` |
| `humanize-limits` | INFO | first session with natural input pacing |

## Do / Don't

- Do keep one session per identity and one proxy per session; do let profiles age.
- A block on a fresh session before any interaction is usually network or account reputation; a block that appears after interactions may be policy, rate limiting or behaviour. One that appears only in headless or with `--device` is an environment inconsistency; retry once headed.
- Do not add custom browser changes of your own through `run-code`: patching `navigator`, canvas noise or console shims are tamper signals that a clean Chrome does not have.
- Don't run `selftest --online` or compatibility-sensitive sites from datacenter IPs and expect a clean result.

## What this tool deliberately does not do

No invented user agent (headless only presents the headed name of its own build) or OS emulation, no canvas/WebGL/audio noise, no profile generation or rotation, no `--disable-web-security` or `--no-sandbox`, no console shim, no CAPTCHA solving. Each of those either contradicts the real hardware or adds a signal a clean Chrome does not carry.
