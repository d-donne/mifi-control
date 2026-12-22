# Mobile WiFi Manager for Huawei

Expo + TypeScript app that controls a Huawei Mobile WiFi (tested on the E5576-320) over its own Wi-Fi through the local HiLink HTTP API. The phone talks to the device at `http://192.168.8.1` directly; no server is needed, except an optional one for SMS backups. Not affiliated with Huawei.

## Run

A development build is required (native modules such as `react-native-pager-view` aren't in Expo Go).

```bash
bun install
bun run android      # build + install the dev client (needed after native dependency changes)
bunx expo start      # start Metro for an installed dev client
```

## Checks

```bash
bun run lint         # oxlint (type-aware, includes type checking)
bun run fmt:check    # oxfmt
bunx tsc --noEmit    # TypeScript 7
```

## SMS backup

The app keeps an encrypted archive of the MiFi's messages on the phone. To back it up and share it between phones, set up your own server on Cloudflare's free plan: see [`worker/README.md`](./worker/README.md). Messages are encrypted before they leave the phone.

## Releases

```bash
bun run build:apk    # local EAS build → installable APK
bun run build:cloud  # EAS build in the cloud
bun run update "…"   # publish a JS-only OTA update
```

See [`docs/releases.md`](./docs/releases.md) for the build environment and the OTA/fingerprint rules.

## Docs

- [`PROJECT.md`](./PROJECT.md) — the tracker: where to resume, how we work, status, next steps.
- [`docs/`](./docs/) — project reference: [`architecture.md`](./docs/architecture.md) (stack, routes, API, UI), [`device-facts.md`](./docs/device-facts.md) (protocol and device data), [`releases.md`](./docs/releases.md) (builds and OTA), [`changelog.md`](./docs/changelog.md) (what changed, by date).
- [`p-docs/`](./p-docs/) — protocol and feature research: `salamek-reference.md`, `webui-endpoints.md`, `sms-research.md`, `sms-backup.md`, `device-features.md`.

## License

See [`LICENSE`](./LICENSE).
