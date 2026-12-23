# Change log

What changed and what was learned, by date. The details are in the commits.

## 2026-12-23

- **Contact names** in the SMS list, conversations, search and notifications, and "Save contact" for unknown numbers (`a3fddb4`).
- **Similar numbers kept apart:** conversations were grouped by a number's last 9 digits, so a reply or delete could reach someone else (`75a3559`).
- **Checks every 10 seconds** as an option, and long texts announced in the same check instead of 5 to 15 minutes later (`67047ff`).
- **Local builds** were killed at the 10 GB cap: eight Gradle workers each started a compiler per core. Now two (`dc543b3`).
- **Wi-Fi password and share QR** in Settings → Wi-Fi (`c4f5f88`). The first live try failed on the reply's XML header, which can arrive garbled; the app now skips to `<response>`, as the web UI does.
- **Account sheet** behind a profile button on Home: who is signed in, and sign out (`539a1ad`).
- **Admin password change** from the account sheet (`ef97e14`). The request is sent once and the new password is saved first, so a lost reply or a killed app doesn't lose it. A review before the commit fixed eight faults, among them saving a password the MiFi never took. The form has its own sheet: inside the account sheet, the keyboard covered its button.
- **Backup tests** had failed since the app started showing the Wi-Fi password: their stand-in for `react-native-quick-crypto` lacked the functions it uses (`290ef9e`).

## 2026-12-22

- **SMS search:** conversations and matching messages in the list, and search inside a conversation (`1b868a0`).
- **SMS backup:** an encrypted server (`5dbc963`), an encrypted archive on the phone, "Remove from MiFi" and "Free up space" (`9da60ee`), then sync between phones (`583ddaf`). Forwarding by the MiFi itself was ruled out: this model doesn't offer it.
- **Alerts:** a native watch checks for new texts every 1 or 5 minutes while the app is closed, with alerts for a low MiFi battery and nearly full storage (`9b054a1`). Texts are announced even when the archive can't be opened (`3e6d2ff`).
- **UI:** neutral icons on the settings cards, because tinted ones looked like switched-on toggles (`a1db0b1`). SMS is the second tab (`06ce6be`).

## 2026-11-09

- **SMS settings sheet** with MiFi and SIM storage (`4838383`).
- **Signal and data usage sheets** from Home (`4ef79da`, `7520e27`).
- **Settings as cards that open sheets** (`b52a46e`), with data roaming and network type (`fd914ff`), guest Wi-Fi and idle auto-off (`977d802`), and power off (`d731088`). Restart now follows the MiFi until it's back.
- **Sign-in lockout countdown** (`d731088`).
- **Navigation theme from the palette:** screens that hadn't rendered yet flashed the light default (`618fc60`).

## 2026-11-05

- **Palettes and Home redesign:** a blue accent with flat bars was rejected; four palettes instead, Kente gold by default, and the rings kept (`8cb2c28`).
- **SMS multi-select** (`8e5a596`). Sheets fit their content, so actions stay in thumb reach (`243be5f`).
- **Updates that arrive:** the first OTA update never reached the phone, because EAS rewrote `app.json` and changed the runtime. `bun run update` now guards against it, and Settings → App shows the runtime (`656dee9`).
- **Local builds fenced off from the desktop:** an unbounded build ran out of memory and took VS Code with it (`04ef4ea`).

## 2026-11-04

- **Release prep:** renamed to Mobile WiFi, package `com.ddonne.mobilewifimanager` (`7dda141`). EAS Update (`3ebc0ff`), fingerprint runtime (`cd46168`), app icon and splash (`b8b3fc8`), build scripts (`af22e95`). APK from 99 to 17 MB (`cd46168`).
- **Review fixes:** only the focused screen polls, quieter errors, no session ID in logs (`c0eb1e2`). Messages identified by `Index:Date`, because the MiFi reuses slots (`e8611bc`).
- **SMS times:** offsets are learned only from real arrivals. Old messages reappearing after deletes had shifted whole conversations by hours (`d39f9d3`).
- **Error screen** instead of a crash; storage and overlay permissions blocked (`03e878a`).
- **Offline banner** on every tab (`60bb3ed`); data refreshes on return to the app (`23c9e7e`).

## 2026-11-03

- **SDK 58, TypeScript 7, Oxlint and Oxfmt.** Hermes lacks `toSorted`, so copies are sorted with `sort`.
- **Auth:** Zustand session store, protected routes, and a client that stops after a rejected login so polls can't cause a lockout.
- **Web UI captures** gave the real request shapes for usage, carrier, devices and blocking. The data ring had been showing lifetime usage against a made-up 5 GB.
- **Swipeable tabs**, with conversations above them. A live throughput chart was tried on Home and dropped.
- **Devices:** detail sheet, rename, block and unblock, remove offline devices.
- **SMS:** redesigned list and conversations, notifications, tab badge, compose and reply with delivery reports, copy and delete, corrected receive times (`97ef0ef` … `3f2ae28`).
- **No clock on the MiFi:** 13 endpoints probed, none has one. Uptime is shown instead.

## 2026-09

- **09-13 — Missing contacts and messages.** Three causes: the XML parser turned phone numbers and codes into numbers (leading zeros lost), senders with names were all merged into one conversation, and paging trusted `Count`. Fetching both boxes in parallel also broke the MiFi's single session.
- **09-10 — First SMS list.** A crash in search turned out to be a stale Metro bundle, not a code bug.
- **09-03 — Login fixed (`125003`).** The CSRF token has to come from the home page, as in Salamek's client, and this firmware doesn't always send a new cookie on login.
