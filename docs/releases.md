# Builds, OTA updates and fingerprints

**The release APK runs on the owner's phone** (preview build, versionCode 6, 17 MB, arm64 only).

- New build: `bun run build:apk` (local, ~10 min; `scripts/build-apk.sh`) or `bun run build:cloud` (EAS queue, uses no local resources). Install by opening the APK on the phone; no developer mode.
- The local build runs in a systemd scope with a hard 10 GB cap (no throttle: it needs ~7 GB, and a 6 GB `MemoryHigh` made it swap for its whole run), `nice 10` and best-effort IO, works in `~/.cache/eas-build-local` (`/tmp` is RAM here), and runs one Gradle JVM (4 GB heap, 2 workers because each C++ task already uses every core, Kotlin compiled inside it, no lingering daemon). It clears its working folder first and refuses to start while another build is running. It's non-interactive and logs to `eas-build.log` via `tee`. Unbounded, it filled RAM and swap and the OOM killer took VS Code. Close the emulator and stray dev servers during a local build.
- JS-only changes: `bun run update "what changed"` (`scripts/publish-update.sh`) (Android only, `preview` channel). It refuses to run with uncommitted `app.json`/`eas.json` changes, prints the runtime it targets, and reverts and fails if EAS rewrites the config. On the phone, Settings → App shows the runtime (first 8 characters) and what's running; Check for updates checks and downloads in one tap, then offers Restart. The app also checks on each cold start.
- An update only reaches an APK with the same Android runtime version (the fingerprint). Native dependencies, config plugins, icons and `app.json` change it: after touching any of them, or the Kotlin code in `modules/mifi-watch`, build a new APK. `fingerprint.config.js` keeps the default preset's skips and adds `package.json` scripts, so script edits don't. Check locally with `bunx expo-updates fingerprint:generate --platform android`.

## Runtime gotchas specific to releases

- **`eas update` can rewrite `app.json`** (it added an iOS `runtimeVersion` and duplicated `blockedPermissions`), which changes the Android fingerprint, so the update targets a runtime no phone has. `runtimeVersion` now sits at the top level of `app.json` so there's nothing for EAS to configure, and `bun run update` reverts and fails if it edits the config anyway.
- **Release builds block cleartext HTTP** unless `expo-build-properties` sets `usesCleartextTraffic` (it does); dev builds allow it, so a missing setting only shows in the APK.
