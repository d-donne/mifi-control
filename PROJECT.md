# Mobile WiFi Manager for Huawei — Project Tracker

A custom Expo (React Native + TypeScript) app that controls a Huawei E5576-320 MiFi directly through its local HiLink HTTP API, replacing the official "AI Life" app. The phone talks to the device at `http://192.168.8.1` over the MiFi's Wi-Fi; the only server is an optional one for encrypted SMS backups ([`worker/`](./worker/README.md)).

This file is the single source of truth for project state. Architecture, device facts, release process and the full change log live in [`docs/`](./docs/); protocol and feature research lives in [`p-docs/`](./p-docs/). See the docs index at the bottom of this file.

---

## Resume here

_Last updated 2026-12-22._

**Git state when this was written** (check `git log` / `git status` first)

- Everything is committed through `feat(navigation): SMS as the second tab`. This docs update is the last pending commit of the branch.
- Untracked on purpose, never commit: `assets/ui-frame.png` (the dashboard design mock), any `*.har` capture, local build output (`build-*.apk`, `eas-build.log`).

**Next action:** set up and check the SMS backup and background alerts, which haven't been checked on a phone yet:

1. In `worker/`: `bun run migrate`, then `bun run deploy` straight after ([`worker/README.md`](./worker/README.md)).
2. `bun run prebuild`, then `bun run build:apk`. The backup and the background watch are native code, so an OTA update can't bring them to an older APK. Every phone using the backup needs this build.
3. On the phone, check backup, removal from the MiFi, a second phone, search, and alerts with the app closed. The emulator can't test the 1 and 5 minute checks: they only run on Wi-Fi whose router is the MiFi.

After that: Wi-Fi password reveal (Next steps 2).

**SMS rules learned the hard way**

- The device keeps one session: never fetch boxes in parallel; SMS writes share one mutation scope.
- `Index` is a storage slot and gets reused after deletes: identify a message by `messageKey` (`Index:Date`).
- Received stamps carry the sending centre's zone (MTN +5:30, others +0): keep `Date` raw and derive `time` (`smsTime` + learned offsets in `src/sms/clock.ts`).
- Sender IDs can be names, not numbers. `Count` in `sms-list` isn't a total. Message text needs `decodeHtmlEntities`.
- `delete-sms` takes only a slot number: list the MiFi again right before deleting and check the message is still in that slot (`src/sms/remove.ts`).
- Confirm with `ConfirmDialog`, never `Alert.alert`. Use long-press menus; swipe actions would fight the pager.

**Running the app**

- JS-only changes: `bunx expo start` with the installed dev client (Metro on :8081); fast refresh applies edits.
- After adding a native module: rebuild the dev client with `bun run android` (`expo run:android`). Add `--no-bundler` when Metro is already running. If the emulator hangs (`adb shell` doesn't answer), cold-boot it first.
- An Android emulator (`emulator-5554`) is used for checks: `adb -s emulator-5554 exec-out screencap -p > shot.png`, `adb shell input tap x y`. The Expo dev client's floating gear button is not part of the app.
- Release builds: EAS profiles in `eas.json` (`preview` = installable APK on channel `preview`, `development` = dev client on channel `development`).
- New routes or `Stack.Screen` options need a full app restart (`adb shell am force-stop com.ddonne.mobilewifimanager`, then relaunch); fast refresh doesn't pick them up.
- The owner sometimes uses the emulator at the same time. Screenshot before every tap; if taps turn into swipes or a touch dot shows, stop sending input. **Never** test mobile data off or restart on the live MiFi without asking: both cut everyone's internet.
- Live app state without touching the MiFi: Metro's debugger (CDP) `Runtime.evaluate` on the dev app. Hermes doesn't await promises there: store async results on a global and read them back.
- In dev, React Native's error overlay covers the root `ErrorBoundary`; the boundary screen only shows in release builds.

---

## How we work

Conventions the owner set; follow them.

- **Small phases.** Break work into phases; each phase is one commit. Brainstorm before structural UI or navigation changes. Don't build several phases in one go.
- **Per phase:** review the diff → format (`bunx oxfmt <files>`) → lint (`bunx oxlint <files>`) → typecheck → stage **only that phase's files** → confirm the staged snapshot typechecks on its own → hand over a commit message. The owner reviews, tests on device, commits, and says "next".
  - Staged-snapshot typecheck: `git checkout-index -a --prefix=<tmp>/`, symlink `node_modules` into it, run `node_modules/.bin/tsc --noEmit` there.
  - Staging part of a file (interactive `git add -p` isn't available): write the wanted version to a temp file, then `git update-index --cacheinfo "100644,$(git hash-object -w <tmp>),<path>"`.
- **Commit messages:** conventional style used in this repo, `type(scope): summary` plus short bullets saying what changed and why.
- **Never delete Gluestack components** in `components/ui/` even when unused; they were added up front because adding them after upgrades tends to break.
- **Don't add `*.har` or `assets/ui-frame.png` to `.gitignore`;** they're simply never committed.
- **Check UI on the emulator** (screenshots) when it's available.
- **Design bar:** the owner wants distinctive, considered UI, not category defaults (a plain blue accent was rejected as "basic"). Show options visually (rendered mocks) before committing to a direction; keep what the owner liked (the rings, the hero layout, SMS multi-select). Half-height sheets must keep their actions within thumb reach.
- `AGENTS.md` still applies: explain before editing unless asked; read Expo docs for the installed SDK, not memory.

---

## Code map

Full detail, including the stack table, every route, query key and UI component: [`docs/architecture.md`](./docs/architecture.md). Device protocol facts (session/login, error codes, data fields): [`docs/device-facts.md`](./docs/device-facts.md).

- **Routes** in `src/app/` (Expo Router); **API routes** in `src/api/routes/*`; **query hooks** in `src/hooks/*`; **components** in `components/*`; **theme/palettes** in `src/theme/palettes.ts`.
- `useHiLinkQuery` only polls on focused screens; anything that must poll everywhere (SMS heartbeat, notifier) lives in `(app)/_layout.tsx`.
- **SMS storage and backup** in `src/sms/`, **alerts** in `src/notifications/`, the **native background watch** (Kotlin) in `modules/mifi-watch/`, and the **backup server** (Cloudflare Worker + D1, own dependencies and typecheck) in `worker/`.
- Sheets are `formSheet` routes sharing one options object in `(app)/_layout.tsx`, not plain pages.
- Confirm with `ConfirmDialog`, never `Alert.alert`. Toggles never confirm.
- Colour via `useAppColors()` (palette tokens), never hardcoded.
- One `lucide-react-native/icons/<name>` import per icon (Metro doesn't tree-shake the package root); Oxlint blocks direct `lucide-react-native` imports.
- **Never brute-force the device login** (lockout); never send `device/control` `Control: 2` (factory reset).

### Runtime gotchas (learned the hard way)

- **Hermes on the dev build lacks `Array.prototype.toSorted`/`toReversed`** (crash: `undefined is not a function`). Use `[...arr].sort()`; `unicorn/no-array-sort` and `no-array-reverse` are off for this reason.
- **React Compiler is on**: never write Reanimated `sharedValue.value`; use `.set()` / `.get()`.
- **Uniwind types `Switch`'s `className` as `never`**: size the Gluestack `Switch` via `style`, and colour it with `trackColor`/`thumbColor` from `useAppColors` (its default is a stock teal).
- **Palettes swap with `Uniwind.updateCSSVariables`** (`usePalette`). In dev, a hot reload of `global.css` re-runs Uniwind's init and resets the variables to Kente until the palette changes or the app restarts; release builds are unaffected.
- **Wire values are strings** (`parseTagValue: false`); each route coerces with `num`/`flag`/`str` from `src/api/utils`. Implicit coercion used to eat leading zeros in phone numbers.
- **SMS text contains HTML character references** (`/` arrives as `&#x2F;`); `decodeHtmlEntities` runs in the SMS normalizer.
- **All XML responses are `Content-Type: text/html`**; parse the body, never branch on the content type.
- **XHR has a 10 s timeout** (`xhrRequest`); the sign-in reachability probe uses 4 s.
- **Queries retry once.** The global error toast fires only when the query has no data, and the same message at most once per 30 s.
- **Android fixes a notification channel's settings when it's created** (the `sms` channel is lock-screen private). To change them, use a new channel id.
- **Without SQLCipher in the binary, `PRAGMA key` is silently ignored** and the database is plain text. `src/sms/archive.ts` checks `PRAGMA cipher_version` and refuses to open it.
- **A background run may start in a new process:** anything it must remember between runs has to be on disk (SecureStore, or `WatchState` on the native side).
- **Stale Metro bundles** show up as `undefined is not a function` right after edits; restart with `bunx expo start --clear` before assuming a code bug.

Release-specific gotchas (`eas update` rewriting `app.json`, cleartext HTTP): [`docs/releases.md`](./docs/releases.md).

---

## Status

| Area           | State                                                                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tooling        | SDK 58, TS 7, Oxlint/Oxfmt; typecheck and lint clean                                                                                                                                              |
| Release        | EAS project `mobile-wifi-manager`, preview APK, OTA updates; installed on the owner's phone. The backup and background watch need a new APK                                                       |
| Auth           | Sign-in flow, splash restore, lockout-safe client with a countdown, sign out                                                                                                                      |
| Home           | Greeting + live pill, hero, battery/data rings, devices summary, quick action tiles                                                                                                               |
| Theme          | Four palettes in light and dark, switchable live in Settings → Appearance                                                                                                                         |
| Data plan      | Bottom sheet from Home and Settings                                                                                                                                                               |
| Devices tab    | Capacity, connected, blocked, previously connected; detail sheet with rename / reset name / block / unblock / remove                                                                              |
| SMS            | List, conversations, compose/reply, copy/delete, multi-select, delivery status, badge, clock offsets, settings sheet with storage                                                                 |
| SMS search     | Conversations and matching messages in the list; search inside a conversation — **not checked on the phone**                                                                                      |
| SMS backup     | Encrypted archive on the phone, optional end-to-end encrypted cloud copy kept in sync between phones, "Remove from MiFi" and "Free up space" — automated tests only, **not checked on the phone** |
| Alerts         | New texts, MiFi battery and message storage, also while the app is closed (every 1, 5 or 15 min) — **not checked on the phone**                                                                   |
| Settings       | Group cards (device, network, Wi-Fi, notifications, appearance, app) opening sheets; mobile data, data roaming, network type, guest Wi-Fi, idle auto-off, power off, restart                      |
| Signal / usage | Signal detail sheet (RSRP/SINR/RSRQ, band, cell) and usage detail sheet (cycle/today/connection/lifetime, clear statistics)                                                                       |
| Navigation     | Swipeable tabs (Home, SMS, Devices, Settings), conversation above tabs, content-height form sheets, offline banner; only the focused screen polls                                                 |

The owner confirmed on 2026-12-22 that everything built before SMS search works. The MiFi keeps listing a removed device for a while, so removal is optimistic and every hosts fetch hides it until the MiFi drops it (max 60 s, `useLanHosts.ts`).

---

## Next steps (ordered)

1. **Set up the backup server, build a new APK and run the phone checks** (Next action above).
2. **Wi-Fi password reveal + share QR, then admin password change:** needs RSA-OAEP, PBKDF2 and AES-CBC in JS (no native code; `expo-crypto` has neither). Full protocol detail in `p-docs/device-features.md`. A mistake in the password-change flow can lock the owner out of the web UI, so it needs explicit go-ahead and only ships after a design review.
3. **Profile button → account settings** (change the admin password and similar), when the app's messages and auth screens get their pass; removed from the Home header until then. Folds into item 2 once the admin-password flow exists.
4. Minor: received times can read a few seconds ahead of the sender's clock (the owner will flag it if it matters).
5. Later: re-validate the session on app foreground (auth slice E), throughput chart (tried and dropped; it didn't fit), capture `monitoring/month_used`, try `user/heartbeat` if sessions expire on quiet screens, crash reporting (EAS Observe or Sentry).
6. Later, for the backup: instant alerts on a second phone, and Google Drive for people without a server ([`p-docs/sms-backup.md`](./p-docs/sms-backup.md)).

---

## Docs index

- [`docs/architecture.md`](./docs/architecture.md) — stack table, routes, session/auth, API routes, SMS archive and backup, background checks, query keys, UI components.
- [`docs/device-facts.md`](./docs/device-facts.md) — session/login protocol, error codes, device data fields.
- [`docs/releases.md`](./docs/releases.md) — build, OTA update and fingerprint process.
- [`docs/changelog.md`](./docs/changelog.md) — what changed and was learned, by date.
- [`worker/README.md`](./worker/README.md) — setting up the SMS backup server.
- [`p-docs/`](./p-docs/) — protocol and feature research: `salamek-reference.md` (reference implementation), `webui-endpoints.md` (captured device responses), `sms-research.md` / `sms-backup.md` (SMS protocol and backup design), `device-features.md` (next-phase endpoint research).
