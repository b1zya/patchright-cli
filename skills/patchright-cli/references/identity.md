# Profiles and session identity

A session's identity is a persistent Chrome profile plus the regional values it was last opened with. Chromium has no separate fingerprint generator: continuity comes from the profile (cookies, storage, cache, history, first-run state) and from keeping the same browser channel, timezone and language across opens.

## Where profiles live

- Default: one per session name under the tool's state root (`<cache>/patchright-cli/daemon/<workspace-hash>/ud-<session>-<channel>/`). `patchright-cli identity` prints the path.
- `open --profile=<name>` (a bare name such as `work` or `acme-login`) uses a named profile under `<cache>/patchright-cli/named-profiles/<name>/`. Any session in any workspace opens the same identity by name; `profile-list` shows each one's size, identity and holder, `profile-delete <name>` removes it.
- `open --profile=./dir` or `--profile=/abs/path` (anything with a path separator) uses that directory instead.
- Chrome runs one browser per profile: `open` refuses a profile another live session holds and names that session. Work in it, or `close` it first.
- `open --isolated` uses an in-memory profile: nothing survives `close`, and every open is a new identity.

## The identity file

`<profile>/patchright-cli.json`:

```json
{
  "version": 1,
  "createdAt": "2026-09-05T10:00:00.000Z",
  "updatedAt": "2026-09-05T12:30:00.000Z",
  "channel": "chrome",
  "os": "win32 10.0.28000",
  "locale": "de-DE",
  "timezone": "Europe/Berlin",
  "geo": { "ip": "1.2.3.4", "countryCode": "DE", "timezone": "Europe/Berlin", "latitude": 52.52, "longitude": 13.4, "lookedUpAt": "...", "source": "ipinfo.io" }
}
```

| field | lifecycle |
|---|---|
| `createdAt`, `os` | frozen at the first open |
| `channel` | frozen; reopening with another channel warns (`channel-changed`) because the same cookies now present a different browser |
| `locale`, `timezone`, `geo` | refreshed on every open that derives or sets them |
| proxy server, credentials | never stored |

A separate `<session>.state.json` next to the session file holds client-side runtime state (humanize on/off, last pointer position); it is reset on every open.

## Lifecycle

```bash
patchright-cli -s=acme open https://acme.example --proxy=http://...   # creates the identity
patchright-cli -s=acme identity                                        # inspect
patchright-cli -s=acme close                                           # profile and identity stay
patchright-cli -s=acme open https://acme.example --proxy=http://...   # same identity, refreshed geo
patchright-cli -s=acme delete-data                                     # profile gone: a new identity next time
```

## Parallel sessions and profiles

Each session name is a separate Chrome with a separate profile and separate warnings. Tabs inside one session share the profile; use tabs for parallel pages of the same account, sessions for different projects or users.

## What breaks profile continuity

- Switching proxies (countries) inside one session, or `--no-geoip` with a foreign proxy.
- Flipping between headed and headless, `--device` or a fixed viewport on a profile that was used bare.
- `state-load` of another profile's cookies into this profile.
- A brand-new profile on every login (`--isolated`) for accounts that should keep their history.
- Retrying a challenge in a loop; repeated attempts can make a site challenge the session more aggressively.
