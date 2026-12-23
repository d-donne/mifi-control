# Architecture

> Update this page when the code changes.

## Stack

| Area            | Choice                                                                                                                                | Version                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Framework       | Expo SDK 58, React 19.3, React Native 0.88 (new architecture, Hermes V1)                                                              | `expo ~58.0.23`, `react-native 0.88.1` |
| Language        | TypeScript 7 (native `tsc`); excluded from `expo install` checks via `expo.install.exclude`                                           | `^7.0.2`                               |
| Package manager | Bun (`bunx`, `bunx expo install <pkg>`)                                                                                               | —                                      |
| Routing         | Expo Router, protected routes, `expo-router/js-top-tabs` for swipeable tabs                                                           | `~58.0.30`                             |
| Pager           | `react-native-tab-view` + `react-native-pager-view` (native)                                                                          | `^4.3.4`, `9.0.7`                      |
| Data            | TanStack Query for all device data; polling via `refetchInterval`                                                                     | `^5.102.8`                             |
| Session state   | Zustand (`useSession`)                                                                                                                | `^5.0.16`                              |
| UI              | Gluestack UI (Uniwind adapter) + Uniwind classes, lucide icons, FlashList                                                             | `uniwind ^1.3.0`, `flash-list 2.3.2`   |
| Animation       | Reanimated 4 (React Compiler on: use `.get()`/`.set()`)                                                                               | `4.7.1`                                |
| SMS archive     | `expo-sqlite` built with SQLCipher                                                                                                    | `~58.0.19`                             |
| Encryption      | `expo-crypto` (AES-256-GCM), `@noble/hashes` (HKDF, HMAC, SHA-256), `react-native-quick-crypto` (Argon2id, Wi-Fi and admin passwords) | `~58.0.7`, `^2.5.1`, `^1.1.11`         |
| Contacts        | `expo-contacts`, read only: `WRITE_CONTACTS` is blocked in `app.json`                                                                 | `~58.0.12`                             |
| Background      | `modules/mifi-watch` (Kotlin, Expo module) and `expo-background-task`                                                                 | `~58.0.15`                             |
| Backup server   | Cloudflare Worker + D1 in `worker/`, with its own `package.json` and typecheck                                                        | `wrangler ^4.176.2`                    |
| XML             | `fast-xml-parser` (`parseTagValue: false`) + `fast-xml-builder`                                                                       | `^5.12.0`                              |
| Lint / format   | Oxlint (type-aware + type-check via `oxlint-tsgolint`), Oxfmt (`printWidth 80`, Tailwind class sort, `package.json` sort)             | `^1.91.0`, `^0.76.0`                   |
| Builds          | EAS Build (APK profiles), EAS Update (`expo-updates`, runtime policy `fingerprint`), `expo-build-properties` (see below)              | `expo-updates ~58.0.21`                |

Scripts: `bun run lint`, `lint:fix`, `fmt`, `fmt:check`, `android`, `prebuild`, `start`, `build:apk` (local EAS build), `build:cloud`, `update`.

**APK size** (99 MB → 17 MB): `expo-build-properties` builds `arm64-v8a` only (add `armeabi-v7a` to `buildArchs` for old 32-bit phones), stores native libraries compressed (`useLegacyPackaging`), and turns on R8 and resource shrinking. Icons come from `@/components/icons`, one `lucide-react-native/icons/<name>` import each: Metro doesn't tree-shake, and the package root pulls in every icon. Oxlint blocks direct `lucide-react-native` imports.

## Routes (`src/app/`)

```
_layout.tsx              providers, SplashScreenController, RootNavigator:
                         Stack.Protected guard on status === "connected";
                         exports ErrorBoundary (AppErrorBoundary)
sign-in.tsx              available while not connected (SignInScreen)
(app)/                   available while connected
  _layout.tsx            HiLinkProvider (client context), SmsNotifier,
                         BatteryNotifier, StorageNotifier, BackgroundChecks,
                         BackupRunner, Stack (animation: slide_from_right)
  (tabs)/_layout.tsx     TopTabs, tabBarPosition "bottom", custom TabBar,
                         lazy + lazyPreloadDistance 1; order: Home, SMS,
                         Devices, Settings
  (tabs)/index.tsx       Home: Header (greeting, date, live pill), HeroCard
                         (network, carrier, signal, rates, uptime, weave),
                         BatteryRingCard + DataRingCard (→ data plan sheet),
                         DevicesSummaryCard (→ Devices tab), QuickActions
  (tabs)/sms.tsx         SmsList
  (tabs)/devices.tsx     DeviceList
  (tabs)/settings.tsx    DeviceCard, NetworkCard, WifiCard,
                         NotificationsCard, AppearanceCard, AppCard, PowerCard,
                         sign out; cards open sheets
  settings/device.tsx    form sheet: device info, uptime
  settings/network.tsx   form sheet: mobile data, data roaming, network type
  settings/wifi.tsx      form sheet: WifiRows (main network, guest, auto-off),
                         WifiShare (password and QR code)
  settings/account.tsx   form sheet: who is signed in, change password, sign out
  settings/admin-password.tsx  form sheet: AdminPasswordForm
  settings/notifications.tsx  form sheet: alert switches, storage threshold,
                         checks while the app is closed
  settings/appearance.tsx  form sheet: PalettePicker
  settings/app.tsx       form sheet: AppUpdates (version, runtime, check/restart)
  signal.tsx             form sheet: SignalDetail (RSRP/SINR/RSRQ, band, cell)
  usage.tsx              form sheet: UsageDetail (cycle/today/connection/lifetime)
  sms-settings.tsx       form sheet: SmsSettings (storage, backup, message centre)
  sms-backup.tsx         form sheet: BackupSheet (connect, sync, password,
                         automatic clean-up)
  conversation/[phone].tsx  ThreadView, full screen above the tabs; `message`
                         param opens at that message
  data-plan.tsx          form sheet: DataPlanEditor
  device/[mac].tsx       form sheet: DeviceDetail (info, rename, block, remove)
```

Signing in/out only flips the session status; the guards redirect. No manual navigation in auth code.

Sheets share one options object in `(app)/_layout.tsx`: `presentation: "formSheet"`, `sheetAllowedDetents: "fitToContents"` (the sheet is as tall as its content, so actions sit within thumb reach; it resizes as the content grows), `sheetCornerRadius: 28`, and the background via `contentStyle` (the Android sheet tints its rounded shape with it; a background painted by the screen itself hides the corners).

## Session and auth

- **`src/hooks/useSession.ts`** (Zustand): `status` (`hydrating` → `signedOut` | `connecting` → `connected`), `restoring` (holds the splash during the startup reconnect, max 4 s), `credentials` (last known-good, in `expo-secure-store` keys `mifi.baseUrl`/`mifi.username`/`mifi.password`), `draft` (last attempted), `client`, typed `error` (`credentials` | `blocked` | `network` | `other`), cached `deviceName` (`mifi.deviceName`). Actions: `signIn` (connects first, persists only on success), `retry`, `signOut` (best-effort device logout), `changePassword`. A generation counter drops superseded attempts. `hydrate()` runs on import.
- **`src/api/main.ts` `HiLinkClient`**: `connect()` (warm `state-login` gate, else home-page CSRF scrape + login), `isReachable()` (unauthenticated probe), `loginGate()` (unauthenticated; reads `lockstatus`/`remainwaittime` from `state-login` for the sign-in lockout countdown), token pool per Salamek (GET attaches a token only when one remains; POST responses refill), single-flight `loginOnce()`, one retry on `125001/2/3`. **Login rejections latch**: after `108001/2/6`, `108007` or `115002` the client never logs in again and fires `onLoginRejected`. `close()` stops a replaced client; `logout()` is best-effort.
- **Changing the admin password:** `changePassword` saves the new password as `mifi.pendingPassword` before sending, closes the client, lets running requests finish because they share its CSRF tokens, and sends the change once (`HiLinkClient.closeWith`: never repeated, never signs in). It then signs in again: new password first, or the old one first if the MiFi refused. A pending password left by a lost reply or a killed app is tried by the next `signIn` with the saved credentials, and cleared as soon as the MiFi rejects it or a password works. While two passwords are possible, `108003` (already signed in) doesn't count as proof of either. A short Wi-Fi drop after the change is waited out with `isReachable`, which costs no login attempt. `useAdminPassword.ts` keeps the progress outside the form, so closing the sheet doesn't stop it; if the change ends signed out, the result is a toast.
- **`src/hooks/HiLinkProvider.tsx`**: provides the client to `(app)`; renders nothing without one; removes device queries from the cache on unmount (keeps `["probe", …]`).
- **`components/auth/SignInScreen.tsx`**: device reachability card, password-first form (username/address under a toggle), per-error messages, auto-retry once the MiFi becomes reachable **only with known-good credentials**. Polls `loginGate()` (6 s while locked) and shows the remaining lockout minutes, disabling sign-in until it clears.

## API (`src/api/`)

- `routes/monitoring.ts`: `getMonitoring(client, "status" | "traffic-statistics" | "month_statistics" | "start_date" | "check-notifications")` via a coercion table; `setDataPlan` (POST `start_date`, Salamek field order); `clearTraffic`.
- `routes/device.ts` (`information`, decoded HTML entities; `reboot`; `powerOff`; `getSignal`), `routes/dialup.ts` (`getMobileData`, `setMobileData`, `getDataRoaming`, `setDataRoaming`), `routes/net.ts` (`getCurrentPlmn`, `getNetworkMode`, `setNetworkMode`).
- `routes/sms.ts`: `getSmsList`, `fetchAllSms` (pages until empty, multipart youth guard), `getSmsCount`, `setSmsRead`, `deleteSms`, `sendSms`; `smsTime` / `defaultOffsetMin` (received stamps by sending network), `isDeliveryReport`. Learned per-sender offsets: `src/sms/clock.ts`.
- `routes/lan.ts`: `getLanHosts` (names decoded), `renameDevice` (`lan/changedevicename`), `forgetDevice` (offline hosts only), `splitHostAddresses`.
- `routes/wlan.ts`: `getMacFilter` (block list of SSID 0), `blockDevice` / `unblockDevice`. Both read the list fresh, refuse allow-list mode, never block the requesting device, cap at 32, and write the whole list in the web UI's shape. `getWifiSettings`, `setGuestWifi` (restarts Wi-Fi), `setWifiAutoOff`, using the web UI's own request shapes. `getWifiPassword` reads the password through an encrypted exchange (steps in [`../p-docs/device-features.md`](../p-docs/device-features.md)).
- `routes/user.ts`: `getPublicKey`, `prepareAdminPasswordChange` (encrypts the request and returns the function that sends it). Rules for a new password: `utils/adminPassword.ts`.
- `HiLinkClient.request` throws on non-2xx responses after checking for a device `<error>` body.
- `errors/index.ts`: code sets, `NETWORK_ERROR_CODE`, `SESSION_CLOSED_CODE`, `isLoginRejection`.
- `utils/`: `num`/`flag`/`str`, `decodeHtmlEntities`, `formatBytes`, `parseDataLimit`, `formatNetRate`, date helpers (`formatListTime`, `formatDayLabel`, `formatClockTime`, `formatDuration`, …), `xhrRequest` (Cookie-header workaround: RN `fetch` drops `Cookie`).

## SMS archive and backup (`src/sms/`)

Design and reasoning: [`../p-docs/sms-backup.md`](../p-docs/sms-backup.md). Server setup: [`../worker/README.md`](../worker/README.md).

- `capture.ts` `captureSms`: the one way SMS are read. Lists inbox then sent, stores them in the archive, and returns the archive merged with what's on the MiFi, plus `arrived` (unread texts this phone hadn't seen on the MiFi). If the archive fails, it returns the MiFi's own messages with `archiveError`.
- `archive.ts` + `archiveSql.ts`: the SQLCipher database. Its random key and file name are in SecureStore (`mifi.smsArchive`). A row is one message (`box`, `Index`, `Date`, `Phone`); `rev` against `cloudRev` tells what still needs uploading, `onDevice` whether it's still on the MiFi.
- `backup.ts`: connect, `syncBackup` (download changes, upload, then delete from the cloud), password and key changes. State in `useBackup` (Zustand); config in SecureStore (`mifi.smsBackup`).
- `keys.ts` (password → keys, recovery code, record ids), `records.ts` (encrypt and decrypt one message), `cloud.ts` (requests; batches of 50).
- `remove.ts`: `deleteEverywhere`, `removeFromMifi` and `offload`, which decrypts the cloud copy and lists the MiFi again before deleting. `cleanup.ts`: "Free up space", from 400 used slots down to 300, keeping the newest 5 per conversation and anything unread. Running it automatically is off by default and happens only while the app is open.
- `lock.ts`: `withSmsSession` queues long SMS jobs, since the MiFi keeps one session.
- `worker/`: `src/index.ts` (routes under `/v1/`), `src/protocol.ts` (types shared with the app), `migrations/`, and `test/`, which runs the app's real backup code as two phones against an in-memory server.

## Contacts (`src/contacts/contacts.ts`)

- Names from the phone's contacts, keyed by `phoneKey` and read again on every return to the app. They're only read, and never leave the phone. `useContactName` shows them in the list, conversations and search; notifications use `contactName`.
- `saveContact` opens the phone's own contacts app. Access is asked for only from "Save contact" and the card in SMS settings.

## Alerts and background checks

- `src/notifications/`: `sms.ts`, `battery.ts` and `storage.ts` each decide and post one kind of alert, and keep what they already announced in SecureStore. The app (`*Notifier.tsx`) and background runs call the same functions. Preferences: `prefs.ts` (`mifi.notifications`).
- **New texts** come from `arrived`. If the archive can't be opened, `notifyArrivals` compares the unread texts with its saved list (`mifi.knownTexts`) instead.
- **Battery** alerts at 25 % unless charging, and again only after charging or going above 50 %. **Storage** alerts at 50, 25 or 10 free slots, and once more when full.
- **Every 10 seconds, 1 or 5 minutes:** `modules/mifi-watch` sets an Android alarm (no more often than every 3 minutes with the screen off). The 10-second one is exact where Android allows it. It finds the Wi-Fi whose router is the MiFi and reads `sms-count`, which needs no sign-in. It starts the app's JS for a full run when the counts grow or an hour has passed, and for the battery alone every 15 minutes while that's at 50 % or less. A full run is repeated until JS confirms it, and waits for a long text whose parts are still arriving. Needs the battery optimisation exemption; without it the app falls back to 15 minutes.
- **Every 15 minutes:** `expo-background-task`, which skips its run while the watch is reaching the MiFi.
- `src/sms/background.ts` is what both start: sign in if needed, capture, announce, check storage and battery, sync the backup. It does nothing while the app is in the foreground. Signing in ends any web UI session.

## Queries

| Key                 | Source                                             | Poll                                   | Used by                                         |
| ------------------- | -------------------------------------------------- | -------------------------------------- | ----------------------------------------------- |
| `["status"]`        | `monitoring/status`                                | 8 s                                    | Header, HeroCard, BatteryRingCard, DeviceList   |
| `["traffic"]`       | `monitoring/traffic-statistics`                    | 2 s                                    | HeroCard (live rates)                           |
| `["device"]`        | `device/information`                               | 60 s                                   | HeroCard, Settings                              |
| `["plmn"]`          | `net/current-plmn`                                 | 60 s                                   | HeroCard carrier                                |
| `["month"]`         | `monitoring/month_statistics`                      | 30 s                                   | DataRingCard                                    |
| `["plan"]`          | `monitoring/start_date`                            | stale 5 min                            | DataRingCard, QuickActions, Settings, editor    |
| `["hosts"]`         | `lan/HostInfo`                                     | 30 s                                   | DeviceList, DeviceDetail                        |
| `["macfilter"]`     | `wlan/multi-macfilter-settings-ex`                 | 30 s                                   | DeviceList (Blocked), DeviceDetail              |
| `["mobile-data"]`   | `dialup/mobile-dataswitch`                         | 30 s                                   | QuickActions, Settings                          |
| `["roaming"]`       | `dialup/connection`                                | on open                                | MobileNetworkRows                               |
| `["net-mode"]`      | `net/net-mode`                                     | on open                                | MobileNetworkRows                               |
| `["wifi"]`          | `wlan/multi-basic-settings` + related              | on open                                | WifiCard, WifiRows                              |
| `["signal"]`        | `device/signal`                                    | 3 s while open                         | SignalDetail                                    |
| `["notifications"]` | `monitoring/check-notifications`                   | 5 s                                    | TabBar badge, SmsList (storage full), heartbeat |
| `["sms","all"]`     | `captureSms`: MiFi (inbox then sent) + archive     | 60 s (10 s while settling) + heartbeat | SmsList, ThreadView, SmsNotifier, ComposeSheet  |
| `["sms","config"]`  | `sms/config`                                       | stale 5 min                            | SmsSettings                                     |
| `["smsArchive", …]` | the archive (stats, backed-up keys, clean-up plan) | after each sync                        | BackupCard, BackupSheet, StoredIn               |
| `["probe", url]`    | `HiLinkClient.isReachable`                         | 3 s until reachable                    | SignInScreen                                    |

Hooks are in `src/hooks/`, one file per area. What isn't obvious from them:

- `useHiLinkQuery` injects the client and pauses on unfocused screens.
- `useSmsHeartbeat` refetches SMS when `UnreadMessage` changes; `useBackupRunner` syncs the backup after every SMS fetch.
- SMS writes share one mutation scope, and so do block, unblock, rename and forget, so list rewrites never interleave.
- Mobile data and network type update at once; network type then checks what the MiFi applied. `useRestart` follows the MiFi through the restart.

## UI building blocks

- `components/TabBar.tsx`: floating pill; highlight follows the pager `position`; `useTabBarClearance()` gives the bottom padding for tab pages.
- **Palettes:** `src/theme/palettes.ts` holds every colour: four palettes (Kente gold default, Harmattan dusk, Cocoa pod, Sobolo), each with light and dark tokens as `rgb(...)` plus the hero `weave`. `usePalette` (Zustand) applies the chosen one with `Uniwind.updateCSSVariables`, saves it (`mifi.palette` in SecureStore) and holds the splash until it's loaded. `useAppColors()` returns the active palette's tokens for native props; `useAppColors("dark")` for anything on the hero, which stays dark in both themes. `global.css` mirrors Kente for the first frame and Tailwind's utilities: edit a colour in `palettes.ts`, then mirror Kente there. Picker: `components/settings/PalettePicker.tsx`.
- `components/devices/`: `DeviceList` (capacity card, connected, blocked, previously connected), `DeviceDetail`, `hostDisplay.tsx` (`displayName` with `ActualName`, "Unnamed device" for MAC-only names, `DeviceIcon` guessed from the name).
- `components/dashboard/`: `HeroCard` (network, carrier, `SignalBars` in the accent, live rates, uptime, a woven band in palette colours — bars link to the signal sheet), `RingCard` + `BatteryRingCard` (level colours at 30 % / 15 %) + `DataRingCard` (no plan: download/upload split; plan: used of limit with warn/over colours; links to the usage sheet), `DevicesSummaryCard` (avatar stack, names, `router.navigate("/devices")` switches tabs), `QuickActions` (tiles: mobile data toggle filled when on, new SMS opens `ComposeSheet`, data plan), `SignalDetail` (RSRP/SINR/RSRQ grading, band, cell), `UsageDetail` (cycle/today/connection/lifetime usage, clear statistics with a confirm). `components/common/CircularProgress.tsx` draws one or more animated arcs with gaps.
- `components/common/ConfirmDialog.tsx`: in-app confirmation (Gluestack `AlertDialog`, card background, pill buttons). Used for restart, block, remove and sign out. **Don't use the native `Alert.alert`**: the owner finds it out of place. Toggles (mobile data) never confirm.
- `components/sms/`: `SmsList` (search split into conversations and matching messages, new-message button, a Settings button that dots when storage is almost full), `ThreadView` (reply bar, delivery status, mark read on open, search with a filtered list and older/newer arrows), `Composer` (character/SMS count, "Not sent" line), `ComposeSheet`, `MessageActions` (long-press: copy codes/text, select, remove from the MiFi, delete), `RemovalActions`, `StoredIn` (marks where a message is kept: MiFi, cloud, both or only this phone), `BackupCard` / `BackupSheet` / `BackupSetup` / `ChangePassword`, `SmsSettings` (MiFi/SIM storage summary and detail, backup, message centre); `ThreadView` selection mode (tap to toggle, select all, delete several in one confirm; Back cancels), `SenderAvatar`; pure selectors in `threads.ts`.
- `SmsNotifier`: one notification per sender with new unread SMS, keyed by `messageKey`; a tap opens `/conversation/[phone]`, also from a cold start. The `sms` channel is lock-screen private. The storage alert opens SMS settings.
- `components/dashboard/Header.tsx`: greeting, the phone's date, and a pill that pulses "Live" while status polls land and turns amber with the age after 30 s, and a profile button that opens the account sheet.
- `components/common/OfflineBanner.tsx`: above the tab bar on every tab when the 5 s notifications check fails.
- `components/settings/AppUpdates.tsx`: Settings → App: version, built-in or update date, runtime; one button checks and downloads (`checkForUpdateAsync` → `fetchUpdateAsync`), then restarts (`reloadAsync`), with its own status line (the `useUpdates()` state misses errors thrown in JS). Off in dev builds.
- `components/settings/SettingsCards.tsx`: `GroupCard` (neutral icon tile, so it doesn't look like a switched-on toggle; title, one-line summary, chevron, opens a sheet) and `QuickToggle` (compact toggle tile) as shared primitives; `NetworkCard`, `WifiCard`, `NotificationsCard`, `AppearanceCard`, `AppCard` built from them. `SettingsParts.tsx`: `SettingsSheet`, `Section`, `InfoRow`, `Segmented`.
- `components/settings/MobileNetworkRows.tsx`: `DataRoamingRow`, `NetworkModeRow` (Auto / 4G only / 3G only); network type changes confirm first since the MiFi reconnects.
- `components/settings/WifiRows.tsx`: `MainNetworkInfo`, `GuestWifiRows`, `AutoOffRows`, a segmented picker shared with network type, `useWifiSummary()`. Guest network changes confirm first and re-check what the MiFi applied once its Wi-Fi restart cuts the response off.
- `components/settings/WifiShare.tsx`: shows the Wi-Fi password and a QR code (`components/common/QrCode.tsx`) on request. The password is a mutation result, so it's never cached and goes when the sheet closes.
- `components/settings/AdminPasswordForm.tsx`: current password (compared with the saved one on the phone) and the new one twice, then a confirmation. `components/common/SecretInput.tsx` is the password box it shares with the backup sheet.
- `components/settings/PowerCard.tsx`: Restart and Power off rows, each confirmed, following the MiFi through the action with a busy/failed state per row.
- `components/common/AppErrorBoundary.tsx`: root error screen (plain RN: it renders outside the providers; hides the splash).
- Layout reference: `assets/ui-frame.png` (dark, rounded cards). Its blue accent was rejected; colours come from the palettes. Gluestack primitives in `components/ui/*`.
