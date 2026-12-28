---
name: patchright-cli
description: Browser automation for AI agents using real Google Chrome through Patchright - reliable navigation, snapshots, forms, downloads, tabs, storage, network inspection and data extraction, including on sites that reject plain headless browsers. Use for QA and browser tasks, reading public pages, working in the user's own profile or account, keeping a profile's regional language and timezone consistent with a proxy, and optional natural input pacing. Does not solve CAPTCHAs; hand challenges to the user with wait-for-user.
allowed-tools: Bash(patchright-cli:*)
---

# Browser automation with patchright-cli

patchright-cli drives a real Google Chrome through Patchright for browser tasks. It runs headless by default and opens a visible window only when the task needs one. Every session keeps a persistent profile, and a background daemon keeps the browser open between commands.

## The contract

### What the tool gives you by default

- Real Google Chrome (Edge as the fallback), headless by default and a maximized visible window with `--headed`, with the real OS color scheme and motion preferences; no `--enable-automation`, `navigator.webdriver` is `false`.
- No `Runtime.enable`, no `__playwright*`/`cdc_*` globals, no prototype patching: pages see an unchanged Chrome runtime.
- A persistent profile per session name, so cookies, storage, cache and history survive between commands and between runs.
- No locale, timezone or viewport overrides unless you ask for them; the user agent is Chrome's own, and headless presents the headed name of the same build.
- `--proxy` derives consistent timezone, language and geolocation for the proxy's region.
- A warning on stderr (`LeakWarning(...)`) every time a setting changes the browser's defaults.

### What it is for

Open pages, read and extract their contents, take snapshots and screenshots, fill forms, click through flows, manage tabs and storage, and keep a persistent browser profile between runs. When a site shows a challenge that blocks a step, hand the browser window over to the user with `wait-for-user` in a headed session and continue from where they left it; the tool does not solve CAPTCHAs itself.

### What you must not do

| Do not | Why | Instead |
|---|---|---|
| `--browser=firefox` or `webkit` | refused: Patchright patches Chromium only | `chrome` (default) or `msedge` |
| `--headed` for a quick look at a public page | a window steals focus and cannot open on a server; nothing is gained | stay headless; add `--headed` only for the reasons in "Headless or headed" |
| `--headed` when `env` shows no display | Chrome cannot draw; the CLI refuses with the reason | let the default (headless) run, or `xvfb-run -a` on Linux |
| `console` | `console.*` calls and uncaught exceptions from page scripts are not captured: Patchright never sends `Runtime.enable`, and patchright-cli does not re-enable it; browser-level entries (failed requests, CSP violations) are still listed | `eval --main-world "() => ..."` or `run-code` to read application state; a console/error hook installed with `eval --main-world` when you need the page's own logs |
| assume `eval` sees page globals | `eval` runs in an isolated world by default | add `--main-world` when you need `window.*` of the page |
| `run-code` with `unrouteAll()` or `Runtime.enable` | refused: the first drops every route and network limit of the session, the second is the call that exposes page execution contexts | unroute specific patterns; never re-enable Runtime |
| `resize`, `--device`, `--mobile`, `--locale`/`--timezone` by hand on compatibility-sensitive sites | visible emulation, or a mismatch with the proxy's region | only when the task needs it; expect a warning |
| `attach --extension`, `--cdp=extension://...` | not supported | `attach --cdp=...` (your browser, your settings) |
| `pdf` on a headed session | needs headless Chromium | the default headless session, `screenshot`, or a throwaway `open --headless --isolated` |
| `highlight`, `video-show-actions`, `video-start --cursor`, `show --annotate` on sites that check the DOM | they add overlay DOM the page can observe | use them on your own pages |
| `recording-start` on sites that check the DOM | the recorder adds a `__pw_recorder` binding to the page main world and an overlay element, on every page, until `recording-stop` | record on your own pages; drive other sites with the normal commands |
| mix proxies inside one session, or `state-load` another profile's state | breaks the session's continuity | one session = one profile = one proxy |
| solve or repeatedly click CAPTCHAs / challenges | outside the tool's scope and the user's to answer | wait, re-snapshot, then offer the user the window ("Handling challenge pages") |

## Adapt to the system first

Once per session, before the first browser command:

```bash
patchright-cli env
# what is already open in this workspace: sessions, their current page, what to run next
patchright-cli
```

A bare `patchright-cli` is the home view, not the manual (that is `--help`). It lists the live sessions of this workspace with their mode, profile, tab count, current page and lifetime, then the next commands; `--json` gives the same as data. It starts nothing and does not keep an idle session alive. When the browser you need is already open there, continue it with its `-s=<name>` instead of opening another one.

It prints the shell it detected, the console encoding, whether a display exists, the host locale and timezone, the agent host and sandbox markers, whether the state root is writable, and the quoting rules that apply here (`--json` for a structured version, `--probe` also checks network access). Follow those rules for every later command; the CLI never changes the console settings itself. If a `find` or `eval` unexpectedly reports nothing, or a `[msys-path-conversion]` warning appears, the shell mangled the argument: fix the invocation, do not conclude the page lacks the content.

Sandboxes, permission modes that confirm every command (`batch` runs a whole flow as one approval), a read-only home, and the security rules for profiles, credentials and `run-code` are in [references/environments.md](references/environments.md); read it when `env` reports a sandbox or a limit. A denied permission or a sandbox limit is the user's decision: report it and ask, do not work around it.

## Headless or headed: the least intrusive mode that does the job

`open` is headless by default: no window, nothing steals focus, and it works on servers, in CI, in containers and over SSH. A visible window (`--headed`) is a deliberate choice for a concrete reason. Decide in this order:

1. **What the user asked for.** "Headless", "no window", "in the background" mean `--headless`; "show me", "open a window", "headful", "so I can see it" mean `--headed`. Honor it unless it is impossible. If `--headed` is refused because no display exists, tell the user that concrete limitation; never switch modes silently.
2. **What the task needs.** Interactive login or a one-time code, a CAPTCHA or consent dialog the user must answer, `wait-for-user`, watching rendering, focus, popups or windows while debugging: `--headed`. `pdf` needs headless.
3. **What the machine allows.** `env` says whether a display exists and whether a person could see it. With no display the default runs as is and `--headed` reports why it cannot (Linux: wrap the command in `xvfb-run -a`; macOS and Windows: run from the logged-in desktop session).
4. **Otherwise, from the task.** Headless for looking at a public site, exploring a single-page app, reading DOM, selectors, network calls or APIs, gathering what a parser will need, testing scraping logic, deterministic checks, CI and repetitive runs. Headed when the site fails or renders differently headless, when verification fails only in headless, or when the task needs a visible browser and a display is available.

Do not open a window just because a site might reject headless browsers: real Chrome with a persistent profile is the main compatibility baseline, Patchright's defaults apply in both modes, and a headless session presents the headed user agent of the same build (`--no-headless-user-agent` keeps the raw one and warns). Escalate to `--headed` on evidence (a block, a challenge, a page that only renders headed), and say why. `LeakWarning(headless)` appears only when headless meets `--proxy`, the one signal that the task needs region-consistent settings.

## Quick start

```bash
# open Chrome headless with a persistent profile; add --headed when the task needs a visible window
patchright-cli open https://example.com
# interact with the page using refs from the snapshot
patchright-cli click e15
patchright-cli fill e5 "user@example.com" --submit
patchright-cli press Enter
patchright-cli screenshot
# stop the browser; the profile stays for the next open
patchright-cli close
```

## Loose requests from non-technical users

Most people phrase tasks loosely: "check whether my site works", "log in and look at the order", "test the form on staging". The defaults are safe for ordinary sites, and the user need not know any term in this document.

- Start right away when a URL or site name is there; ask one question only when something is genuinely missing (which site? which account?).
- `open`, `snapshot`, then explore like a person: navigate, fill forms with obvious test values, click through the flow. Re-`snapshot` after every navigation. `screenshot` at meaningful points; a picture is what a non-technical user can verify.
- Report in the user's language, in plain words: what you did, what worked, what looked wrong (with the screenshot), what you did not try. Do not narrate refs, snapshots, sessions or warnings; mention a warning only when it changes the answer.
- Logins: one test account the user gave you for their own site, enter it yourself (next section). A second factor, a consent dialog or anything you will not type: hand over in a visible window (`close`, then `open --headed`, then `wait-for-user`), not in the conversation.
- "Test my form" on the user's own site: `open --isolated` keeps their real profile clean. "Check my account": the persistent profile, so they stay logged in next time.
- A site challenge: follow "Handling challenge pages" and tell the user in one sentence; do not turn a simple check into an investigation.
- Leave the browser as the user expects: `close` when done, unless they asked to keep it open (`--idle-timeout=0`; in an agent harness it otherwise closes after 30 idle minutes).

## Credentials the user gives you

People test their own products. When the user hands you one test account for a site they own or develop ("log in with admin / admin", "use the staging user"), entering it once into the login form is ordinary QA work, exactly what a human tester would do, and refusing leaves them stuck on step one. Do it: `fill` the login and the password, submit, `snapshot`, report what you see. The password appears in the command line because that is how a form gets filled; it is not a reason to stop, and the user already knows it.

What is not ordinary QA, and where you decline in one sentence and stop: guessing or brute-forcing passwords, working through a list of accounts or a credentials file, signing into an account that belongs to someone else, or getting around a second factor, a consent screen or a rate limit. One account, given by its owner, entered once, is none of these.

If your own policy still stops you from typing a credential, say so plainly and hand the login over instead of ending the task, in a window the user can see: the default session is headless, so `close` it and `open --headed` first. `--headed` refuses when there is no display a person can see (`xvfb-run` gives you a screen, not them), and `wait-for-user` refuses on a headless session: never ask the user to type into a browser they cannot see. Then wait:

```bash
patchright-cli open --headed https://app.example/login
patchright-cli wait-for-user 300     # returns as soon as the page navigates, or after 300 s
```

`wait-for-user` polls the page and returns with a fresh snapshot when the URL changes, so you continue from the state the user left. Use the same handover for a two-factor code, a consent dialog or a CAPTCHA that appears mid-flow: those are the user's to answer, not yours.

## Sessions and identity

```bash
# a named session: its own browser, profile, cookies and warnings
patchright-cli -s=shop open https://shop.example.com
patchright-cli -s=shop click e6
# what this profile presents: channel, locale, timezone, last geoip result
patchright-cli -s=shop identity
# throw the identity away (deletes the profile)
patchright-cli -s=shop delete-data
# the same identity for any session, by name; list and remove named profiles
patchright-cli -s=checkout open https://shop.example.com --profile=shop-login
patchright-cli profile-list
patchright-cli profile-delete shop-login
# without a name the session is "default"; or set PATCHRIGHT_CLI_SESSION=shop
```

- Profiles are persistent by default; `open --isolated` gives a throwaway in-memory profile: nothing survives `close`, and every open starts a fresh profile. Use a named profile (`--profile=<name>`) for an account that should keep its history.
- Parallel sessions are parallel identities and parallel Chrome windows; tabs inside one session share the identity.
- Pick a session name once per task and keep it (`login-acme`, `price-scan-42`); do not invent a new name for every command.
- `--profile=<name>` opens a named identity from any session and any workspace (`--profile=acme-login`); one session holds it at a time, and `open` says which. `profile-list` shows them, `profile-delete <name>` removes one. A value with a path separator (`./dir`, `/abs/path`) is a profile directory.
- A session nobody comes back to closes itself: in an agent harness, after 30 minutes without a command or when the agent process that opened it exits; `open` says so and `list` shows it. `--idle-timeout=2h` changes the limit, `--idle-timeout=0` and `--no-owner-pid` keep it open, `--owner-pid=<pid>` ties it to another process. The profile stays. Still `close` when a task is done.

See [references/identity.md](references/identity.md) and [references/session-management.md](references/session-management.md).

## Where things run

`open` answers "which browser, which profile" once, in its first line: `### Browser \`x\` opened with pid N: chrome 152, headless, profile ud-x-chrome, user agent Chrome/152 (headed name of this build)`. The executable path is printed only when it is not a standard channel (a bundled Chromium fallback, a configured `executablePath`); `--json` carries the full facts as `launch` (`channel`, `executablePath`, `version`, `headless`, `profileDir`, `userAgent`). Notes on `open` (`headless-user-agent`, `lifetime`) are one line of facts each; the why is in `references/stealth.md` and `references/session-management.md`. No later command repeats any of this.

Everything else is on demand: `list` for the profile directory of every session, `identity` for what a profile presents, `doctor` for the executables the machine has and the state root, `env` for the workspace and shell facts. Read `env` and `doctor` once per machine, `list` when you need a path or the user asks which browser you are using, never per command. When the user asks what is running, quote the launch line or `list`; do not guess.

## Proxy and geo

```bash
patchright-cli open https://example.com --proxy=http://user:pass@proxy.example:3128
```

With `--proxy`, geoip is on: the exit IP's timezone, language (`navigator.languages`, `Accept-Language`) and coarse geolocation are applied before launch. `--no-geoip` keeps the host values and prints an unsilenceable warning. `--locale`/`--timezone` override the derived values. The proxy is passed on every `open` and never stored; the derived values are recorded in the identity. SOCKS5 works without credentials only. See [references/proxy-and-geo.md](references/proxy-and-geo.md).

## Natural input pacing

```bash
patchright-cli open https://example.com --humanize
patchright-cli click e5            # pointer travels along a curved path, then clicks
patchright-cli fill e7 "hello"     # clicks, clears, types character by character
patchright-cli click e5 --no-humanize   # the instant tool for this one command
```

Opt-in per session (`--humanize`, or `stealth.humanize` in the config) or per command. It is slower and runs inside Chrome through CDP input events, not through the operating system, so events keep their CDP provenance; use it when natural pacing matters to the task, especially for forms and login flows on sites that reject abrupt input.

## Reading warnings

Warnings look like `[patchright-cli] LeakWarning(headless): ...` on stderr; with `--json` they are in `warnings: [{key, severity, message}]`. When a warning is about something you asked for, decide consciously and tell the user. `PATCHRIGHT_CLI_QUIET_WARNINGS=1` silences all but `bundled-chromium` and `proxy-without-geoip`. See [references/stealth.md](references/stealth.md) for the catalog.

## Health checks

```bash
# this machine: shell rules, console encoding, display, host locale/timezone, default browser
patchright-cli env
# offline: automation markers, tampering, headless tells, worker consistency, geo coherence
patchright-cli selftest
# same, then open the public compatibility check pages and save a screenshot of each
patchright-cli selftest --online
# environment: browsers, versions, directories, stray config and environment variables
patchright-cli doctor
```

`selftest` exits 1 on any critical failure; `selftest --strict` exits 1 on any `FAIL`, so a headless run on a machine without a GPU fails on the software WebGL check instead of passing. See [references/selftest.md](references/selftest.md).

## Commands

### Core

```bash
patchright-cli open
patchright-cli open https://example.com/
patchright-cli goto https://example.com/page
patchright-cli type "search query"
patchright-cli click e3
patchright-cli dblclick e7
patchright-cli fill e5 "user@example.com" --submit
patchright-cli drag e2 e8
patchright-cli drop e4 --path=./image.png
patchright-cli drop e4 --data="text/plain=hello world"
patchright-cli hover e4
patchright-cli select e9 "option-value"
patchright-cli upload ./document.pdf
patchright-cli check e12
patchright-cli uncheck e12
patchright-cli snapshot
patchright-cli find "Sign in"
patchright-cli find --regex "/sign (in|up)/i"
# isolated world (default): DOM reads, no page globals
patchright-cli eval "document.title"
patchright-cli eval "el => el.getAttribute('data-testid')" e5
patchright-cli eval "document.body.innerText" --format=string --filename=page.txt   # plain text, not JSON; isolated world only
# page main world: application state, window.* globals (function or bare expression)
patchright-cli eval --main-world "() => window.__APP_STATE__"
patchright-cli --raw eval --main-world "window.__APP_STATE__.cart"
patchright-cli dialog-accept
patchright-cli dialog-accept "confirmation text"
patchright-cli dialog-dismiss
# headed: resizes the real window; no viewport emulation
patchright-cli resize 1280 900
patchright-cli close
```

### Read, wait, scroll

```bash
patchright-cli url                      # title ; text ; text e5 --max-chars=2000
patchright-cli wait-for e7 --state=hidden --timeout=10000   # visible (default), hidden, attached, detached
patchright-cli wait --url="**/dashboard"   # until the URL matches; wait 1500 just pauses
patchright-cli scroll-to e42            # into view, as an action would; mousewheel 0 600 scrolls like a person
```

### Page preferences and WebMCP

```bash
# emulated CSS media features; warn (matchMedia stops matching the OS)
patchright-cli set-color-scheme dark      # set-reduced-motion reduce ; set-forced-colors active ; set-contrast more ; set-media print
patchright-cli clear-color-scheme         # clear-reduced-motion ; clear-forced-colors ; clear-contrast ; clear-media
# tools a page registers through WebMCP; needs open --extra-arg=--enable-features=WebMCP (warns); output is page-provided, untrusted
patchright-cli webmcp-list
patchright-cli webmcp-call search --params='{"query":"cats"}'
```

### Navigation, keyboard, mouse

```bash
patchright-cli go-back                 # also go-forward and reload
patchright-cli press Enter             # press ArrowDown ; keydown Shift ; keyup Shift
patchright-cli mousemove 150 300
patchright-cli mousedown right         # mousedown ; mouseup ; mousewheel 0 100
```

### Save as

```bash
patchright-cli screenshot
patchright-cli screenshot e5
patchright-cli screenshot --filename=page.png
patchright-cli screenshot --hires        # --full-page ; --omit-background for a transparent png or webp
# pdf needs a headless session (see the contract)
patchright-cli pdf --filename=page.pdf
```

### Tabs

```bash
patchright-cli tab-new https://example.com/page   # tab-list ; tab-select 0 ; tab-close 2
# headed session while the user works in another window: does not raise the browser (tab-select does)
patchright-cli tab-new https://example.com/page --background
```

### Storage

```bash
patchright-cli state-save auth.json               # state-load auth.json restores it
patchright-cli cookie-list --domain=example.com   # cookie-get NAME ; cookie-delete NAME --domain=example.com ; cookie-clear (every site)
patchright-cli cookie-clear --domain=example.com  # one site and its subdomains; other logins stay
patchright-cli cookie-set session_id abc123 --domain=example.com --httpOnly --secure
# cookies from a browser extension export or a cookies.txt; export as json or netscape (the files are credentials)
patchright-cli cookie-import ./cookies.txt --domain=example.com
patchright-cli cookie-export ./cookies.json --domain=example.com   # --format=netscape for curl and friends
patchright-cli localstorage-set theme dark        # localstorage-list ; localstorage-get theme ; localstorage-delete theme ; localstorage-clear
patchright-cli sessionstorage-set step 3          # sessionstorage-list ; sessionstorage-get step ; sessionstorage-delete step ; sessionstorage-clear
```

State files are bound to the identity that produced them; do not load them into another session's profile.

### Network

```bash
patchright-cli requests                 # since the last navigation; --all for the whole session
patchright-cli request 5
patchright-cli request-headers 5
patchright-cli request-body 5
patchright-cli response-headers 5
patchright-cli response-body 5
# mocking changes what the site observes and disables the browser cache while active
patchright-cli route "**/*.jpg" --status=404      # --abort ; --resource-type=fetch ; --body-file=mock.json
patchright-cli route "https://api.example.com/**" --body='{"mock": true}'
patchright-cli route-list
patchright-cli unroute "**/*.jpg"
patchright-cli unroute
patchright-cli network-state-set offline
patchright-cli network-state-set online
```

### Diagnostics

```bash
# page console output is unavailable by design; the command explains why
patchright-cli console
patchright-cli run-code "async page => await page.context().grantPermissions(['geolocation'])"
patchright-cli run-code --filename=script.js
patchright-cli tracing-start
patchright-cli tracing-stop
# record what you do in the window and print it back as code; warns, and shows in the page
patchright-cli recording-start
patchright-cli recording-stop
patchright-cli video-start video.webm
patchright-cli video-chapter "Chapter Title" --description="Details" --duration=2000
patchright-cli video-stop
patchright-cli video-show-actions --duration=600 --position=top-right
patchright-cli video-hide-actions
patchright-cli show --annotate
patchright-cli generate-locator e5 --raw
patchright-cli highlight e5
patchright-cli highlight --hide
patchright-cli config-print
```

### Environment and diagnostics

```bash
patchright-cli env
patchright-cli env --probe
patchright-cli batch flow.txt
patchright-cli batch flow.txt --continue-on-error
# hand a step over to the user in the visible window; returns on navigation or timeout
patchright-cli wait-for-user
patchright-cli wait-for-user 300
patchright-cli identity
patchright-cli selftest
patchright-cli selftest --online
patchright-cli doctor
```

### Sessions and setup

```bash
# home view: live sessions of this workspace and the next commands
patchright-cli
patchright-cli list
patchright-cli close-all
patchright-cli kill-all
patchright-cli delete-data
# creates the .playwright workspace marker and copies this skill
patchright-cli install --skills
patchright-cli install --skills=agents
patchright-cli install-browser chromium
patchright-cli attach --cdp=http://localhost:9222
patchright-cli -s=cdp detach
patchright-cli tray
```

`pause-at`, `resume` and `step-over` are test-runner debugging commands and outside this tool's purpose.

## Raw and JSON output

`--raw` strips page status, generated code and snapshot sections and returns only the result value; warnings still go to stderr. `--json` wraps every reply as JSON and adds `warnings` when there are any. The result of `eval` is JSON already; `JSON.stringify` in the expression would encode it twice.

```bash
patchright-cli --raw eval "[...document.querySelectorAll('a')].map(a => a.href)" > links.json
patchright-cli --raw snapshot > before.yml
TOKEN=$(patchright-cli --raw cookie-get session_id)
patchright-cli list --json
```

## Open parameters

```bash
# defaults: chrome, headless (no window), persistent profile
patchright-cli open https://example.com
patchright-cli open --headed https://example.com   # visible, maximized window: interactive login, CAPTCHA, manual inspection, a site that blocks headless
patchright-cli open --browser=msedge
patchright-cli open --proxy=http://user:pass@host:3128
patchright-cli open --proxy=socks5://host:1080 --no-geoip --timezone=Europe/Berlin --locale=de-DE
patchright-cli open --humanize
patchright-cli open --isolated                 # throwaway in-memory profile (new identity)
patchright-cli open --profile=work             # named profile, shared by name across sessions and workspaces
patchright-cli open --profile=/path/to/profile # explicit persistent profile directory
patchright-cli open --window-size=1440x900     # instead of maximized
patchright-cli open --grant=geolocation        # permissions for every origin (unusual for a real user)
patchright-cli open --proxy=http://host:3128 --proxy-bypass=localhost,*.internal
patchright-cli open --no-focus-emulation       # pages see the real window focus (default: --focus-emulation on)
patchright-cli open --extra-arg=--disable-gpu  # unvetted chromium switch; warns
patchright-cli open --idle-timeout=2h          # close after 2h without a command (agent default 30m; 0 = never)
patchright-cli open --owner-pid=12345          # close when that process exits (default: CLAUDE_PID / PATCHRIGHT_CLI_OWNER_PID; --no-owner-pid disables)
patchright-cli run-code --force "async page => ..."   # override the safety scan (never for Runtime.enable)
patchright-cli open --headless                 # explicit; already the default (warns only together with --proxy)
patchright-cli open --no-headless-user-agent   # headless keeps Chrome's own HeadlessChrome user agent (default: --headless-user-agent, the headed name of the same build)
patchright-cli open --mobile                   # device emulation; warns
patchright-cli open --device="iPhone 15"       # device emulation; warns
patchright-cli open --config=my-config.json
patchright-cli attach --cdp=chrome             # a running Chrome with remote debugging; warns
patchright-cli attach --cdp=http://localhost:9222
```

## Snapshots

After each command, patchright-cli reports the page state and a snapshot with element refs.

```bash
> patchright-cli goto https://example.com
### Page
- Page URL: https://example.com/
- Page Title: Example Domain
### Snapshot
[Snapshot](.patchright-cli/page-2026-02-14T19-22-42-679Z.yml)
```

```bash
patchright-cli snapshot                          # save to a timestamped file
patchright-cli snapshot --filename=after-click.yaml
patchright-cli snapshot "#main"                  # an element instead of the whole page
patchright-cli snapshot --depth=4                # limit depth, then snapshot a subtree
patchright-cli snapshot e34
patchright-cli snapshot --boxes                  # include [box=x,y,width,height]
patchright-cli snapshot --interactive            # only controls, headings and named landmarks; prints inline, refs stay valid
patchright-cli find "Add to cart"                # search instead of capturing everything
patchright-cli find --regex "\\$[0-9]+\\.[0-9]{2}"
```

## Targeting elements

Use refs from the snapshot; CSS selectors and locator expressions (`getByRole(...)`, `getByTestId(...)`) also work. Refs look like `e15`, or `f1e6` for an element inside a frame; pass them exactly as printed.

Snapshot refs belong to the snapshot they came from: any navigation (clicking a link, submitting a form, `goto`, `reload`) invalidates them. After the page changes, take a fresh `snapshot` and use the new refs. If a command reports `Ref … not found in the current page snapshot. Try capturing new snapshot` or `"…" does not match any elements`, the page moved on or the element is not there — re-snapshot and look again; it does not mean the tool stopped working, so do not instrument the page or fall back to raw HTTP. CSS/text selectors and `aria-ref=` re-resolve on every command, so they survive navigations when a ref would not.

```bash
patchright-cli click e15
patchright-cli click "#main > button.submit"
patchright-cli click "getByRole('button', { name: 'Submit' })"
patchright-cli click "getByTestId('submit-button')"
```

## Handling challenge pages

If the snapshot shows "Checking your browser", "Verify you are human", a Turnstile widget or an interstitial:

1. Wait: `patchright-cli run-code "async page => page.waitForLoadState('networkidle')"`, then `snapshot` again, at most twice.
2. `screenshot` and show the user what the page looks like.
3. Do not click the challenge repeatedly, do not reload in a loop, do not switch sessions or proxies in the middle of a flow: repeated attempts can make the site challenge the session more aggressively.
4. If the session is headless, reopen it once with a window (`close`, then `open --headed <url>`; the profile keeps the logins) and `snapshot`: some sites load or verify differently in headless mode, and the user needs the window for the next step anyway.
5. Still there: hand it over. Do not end the task on a challenge the user can answer in a few seconds. First tell them in one sentence what to do in the open window, then run `wait-for-user 300` and continue from the snapshot it returns. It returns early only when the page address changes; a widget embedded in a form does not change it, so use a shorter wait there (`wait-for-user 90`) and read the snapshot.
6. Report and stop only when a handover cannot work: no display a person can see (`env` says so), nobody there to answer (a scheduled or unattended run), the user declines, or the challenge comes back after they passed it. Say what you saw and what is left to do. A block on a fresh session is often the network or account reputation, not the browser; a block that appears only after actions may be policy or rate-limit related.

A plain refusal ("Access denied", "You have been blocked") has nothing for the user to answer: report it. In no case try to work around the challenge yourself.

## Installation

```bash
npm install -g --allow-remote=root https://github.com/b1zya/patchright-cli/releases/download/v0.3.1/b1zya-patchright-cli-0.3.1.tgz
patchright-cli doctor
patchright-cli install --skills   # .claude/skills ; --skills=agents for .agents/skills ; --global for every project
```

Requires Node.js 22+ and Google Chrome (or Microsoft Edge). Headless (the default) needs no display; `--headed` needs one (Linux: `xvfb-run -a`). Platform notes for Linux, Windows and macOS (displays, permissions, Gatekeeper, console windows) are in [references/platforms.md](references/platforms.md).

## Example: log in with a persistent identity

```bash
patchright-cli -s=acme open https://app.acme.example/login
patchright-cli -s=acme snapshot
patchright-cli -s=acme fill e1 "user@example.com"
patchright-cli -s=acme fill e2 "password123" --submit
patchright-cli -s=acme snapshot
patchright-cli -s=acme close
# next time, the session is still logged in
patchright-cli -s=acme open https://app.acme.example/account
```

## Example: a second identity behind a proxy, in parallel

```bash
patchright-cli -s=eu open https://shop.example --proxy=http://user:pass@eu.proxy.example:3128
patchright-cli -s=us open https://shop.example --proxy=http://user:pass@us.proxy.example:3128
patchright-cli -s=eu identity
patchright-cli -s=us identity
patchright-cli -s=eu --raw eval "document.querySelector('.price').textContent"
patchright-cli -s=us --raw eval "document.querySelector('.price').textContent"
patchright-cli close-all
```

## Specific tasks

* **Shells, sandboxes, permission modes and security** [references/environments.md](references/environments.md)
* **Linux, Windows and macOS: displays, permissions, Gatekeeper, console windows** [references/platforms.md](references/platforms.md)
* **How browser consistency checks work and what patchright-cli does** [references/stealth.md](references/stealth.md)
* **Proxy and regional settings: timezone, language and geolocation** [references/proxy-and-geo.md](references/proxy-and-geo.md)
* **Profiles and session identity** [references/identity.md](references/identity.md)
* **Self-test and compatibility check pages** [references/selftest.md](references/selftest.md)
* **Browser session management** [references/session-management.md](references/session-management.md)
* **Running custom code with `run-code`** [references/running-code.md](references/running-code.md)
* **Request mocking** [references/request-mocking.md](references/request-mocking.md)
* **Storage state (cookies, localStorage)** [references/storage-state.md](references/storage-state.md)
* **Tracing** [references/tracing.md](references/tracing.md)
* **Video recording** [references/video-recording.md](references/video-recording.md)
* **Inspecting element attributes** [references/element-attributes.md](references/element-attributes.md)
