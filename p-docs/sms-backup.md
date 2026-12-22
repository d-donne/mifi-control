# SMS backup — design

Built in December 2026 from research in November. Where this page and the code differ, the code is right. Code map: [`../docs/architecture.md`](../docs/architecture.md). Server setup: [`../worker/README.md`](../worker/README.md).

**Goal:** keep every SMS forever, off the MiFi, so old messages can leave the device without loss. It holds 500 messages, and when it's full new ones stop arriving.

**Owner's rules:** local first, then cloud; strong encryption with no noticeable cost in speed; a message leaves the MiFi only once both the local and the cloud copy exist.

## Measured on the device (2026-11-04)

Read through the running app's own session (Metro CDP, see `PROJECT.md` → Running the app): `GET sms/sms-count`, `GET sms/config`, `POST sms-list` page 1 of boxes 3–9, and the cached `["sms","all"]` result. No second login, no writes.

| Fact                     | Value                                                                                                        | Consequence                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Capacity                 | `LocalMax 500`; `LocalInbox 476` + `LocalOutbox 8` = 484 used (97 %), after the owner deleted a batch        | Read `LocalMax` instead of hard-coding 500; usage = inbox + outbox + draft                   |
| Arrival rate             | 217 in Sep, 93 in Oct, 32 in Nov 1–4 (≈ 8/day now)                                                           | 16 free slots ≈ 2 days. The backup is urgent; cleanup must start at a threshold, not at full |
| Deletes are immediate    | `LocalDeleted 0` and box 4 (trash) empty after the owner's deletes                                           | `delete-sms` frees the slot; there's no trash step                                           |
| `Index` is a slot number | Indexes 40000–40497; the 16 gaps add up to exactly 500 − 484; the newest messages sit at 40306–40368         | `Index = 40000 + slot`; the lowest free slot is reused. **`Index` is not an identity**       |
| Same sender, same second | 13 pairs share `Phone` + `Date`; 4 of them (MobileMoney) also share identical content                        | Neither `(phone, date)` nor a content hash is unique                                         |
| Device key               | `Index + Date + Phone` unique across all 484                                                                 | Usable identity while the message is on the device                                           |
| Other boxes              | Drafts, trash, SIM inbox/sent/draft, mix boxes: all empty                                                    | Only boxes 1 and 2 need backing up                                                           |
| SIM                      | `SimMax 50`, `SimUsed 6`, but SIM boxes list nothing; `SaveMode 0` (store on device)                         | Six SIM slots are in use by something the API doesn't list. Open question                    |
| Size                     | ≈ 120 KB for 484 messages (longest text 468 chars)                                                           | A lifetime archive is a few MB; size never drives a design choice                            |
| Multipart                | 386 of 484 are multipart; none currently has empty content                                                   | Content can still change while a message is reassembling                                     |
| Clock                    | Received stamps carry the sending centre's zone (see `sms-research.md`); sent stamps the sending app's clock | Archive raw stamps (below)                                                                   |

## How it works

- **Local first.** The phone reaches the cloud through the MiFi's own data. When the bundle runs out, exactly when top-up and MoMo messages arrive, only the local copy exists. So every fetch goes into an SQLCipher database on the phone, and the UI reads from it.
- **Identity:** `HMAC-SHA256(id key, [box, Index, Date, Phone])`. It's the same on every phone and tells the server nothing. Text isn't part of it: long messages fill in later, and four MobileMoney pairs on the device have identical text.
- **Raw facts only.** Rows keep the MiFi's own `Date`, never the corrected time, because the clock logic has changed three times. A message missing from an incomplete fetch never changes its row.
- **Revisions:** each row has a `rev` and the `cloudRev` the server confirmed; it needs uploading when they differ. An upload names the revision it started from, so the server returns its own copy if another phone changed the message first.
- **Two-way sync:** the server numbers every change and remembers deletions. A phone asks for what's new since its last number. A tag tells it when the server was restored from an older copy, and then it compares everything again.
- **Delete** removes a message from the MiFi, the phone and the backup.

## Encryption

The server stores only ciphertext and opaque ids.

```
password ─Argon2id(salt)─▶ root   (a generated code is the root itself)
                            ├─HKDF─▶ access token (server keeps its SHA-256)
                            └─HKDF─▶ wrapping key ── locks ──┐
keyring on the server: data key + id key ◀───────────────────┘
   data key ─HKDF─▶ record key (AES-256-GCM) and key id
```

- **Password:** your own, one Google suggests, or a random code the app generates. Argon2id uses 64 MiB, 3 passes and parallelism 4. It runs only when connecting or changing the password.
- **A new password** only re-locks the keyring. **Replacing the data key** encrypts every message again and switches over once all are uploaded. The id key stays, so messages deleted earlier are still recognised.
- **Losing the password and every connected phone loses the backup,** by design.
- **Records:** random nonce, with the id and revision authenticated so a copy can't be moved or relabelled. Padded to 256 bytes to hide the length.
- **Local database:** its own random key in SecureStore, unrelated to the password.
- **Libraries:** `expo-crypto` for AES and key generation (its docs say `getRandomBytes` can fall back to `Math.random` in development, so it isn't used for keys), `@noble/hashes` for HKDF, HMAC and SHA-256, `react-native-quick-crypto` for Argon2id.
- **What Cloudflare can still see:** upload times, the number of records, padded sizes, and which records change.
- **Server access:** the first password to connect owns the server. There is no rate limiting.

## Leaving the MiFi

A message is deleted from the MiFi only when all of these hold:

1. Its current revision is confirmed by the cloud, and it isn't still arriving (empty text).
2. The cloud copy was just downloaded, decrypted and compared with the text on the phone.
3. A listing taken just before still shows the same message in that slot. Slots are reused and `delete-sms` takes only a slot number, so this is the only guard against deleting a newer message.

"Free up space" goes from 400 used slots to 300, oldest first, and keeps the newest 5 per conversation and anything unread. That leaves about two weeks of room at 8 texts a day. The automatic version is off by default and runs only while the app is open.

## Why Cloudflare

| Need                   | Cloudflare Worker + D1           | Google Drive                                                                                                |
| ---------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Confirm each message   | One query                        | Files only; per-message state has to be rebuilt on the phone                                                |
| Change a message later | Update a row                     | New files, merged on restore                                                                                |
| Undo our own mistakes  | Point-in-time restore for 7 days | Revisions per file                                                                                          |
| Losing the backup      | Only with the Cloudflare account | `appDataFolder` is deleted when the user disconnects the app; `drive.file` files can be deleted by the user |
| Sign-in                | Our own token                    | Google Sign-In, one OAuth client per signing key                                                            |
| Cost                   | Free at this volume              | Free, within the 15 GB quota                                                                                |

## Open questions

- **What happens to new texts when the MiFi is full?** Normally the network retries until they expire. Unknown here, and testing would lose messages.
- **`SimUsed 6` with empty SIM boxes:** the SIM may hold six old messages the API doesn't list.
- **Argon2id speed** on the owner's phone hasn't been measured.

## Later: instant alerts on a second phone

A second phone on the MiFi's Wi-Fi could be told about a new text by the Worker, which would push after another phone uploads it. Such pushes must show a notification: Android downgrades silent ones, so they can't be used just to wake the app.

## Later: Google Drive for people who can't run a server

The cloud backup needs a Worker that someone has to deploy, which rules out non-developers. Signing in with Google would let each person keep the backup in their own Drive, with no server to run and nobody holding other people's data.

- **Keep:** the encryption, the password and the local archive. The Worker stays as the "use my own server" choice.
- **Build:** Google sign-in, a file format for the encrypted records, merging on restore, and a way for "Free up space" to check each message's Drive copy before it leaves the MiFi. That check is the hardest part, because Drive stores files, not records.
- **Decide first:** `appDataFolder` (hidden, but deleted when the user disconnects the app) or `drive.file` (visible, and the user can delete it). See "Why Cloudflare".

Also considered:

- **A "Deploy to Cloudflare" button:** less work, but it still needs a Cloudflare account, so it only helps technical people.
- **One shared server:** the easiest for users, but whoever runs it stores strangers' data, handles abuse and shares one free quota.

## Sources

- Expo SDK 58: [expo-sqlite](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/) (`useSQLCipher`, `PRAGMA key`, `cipher_version`), [expo-crypto](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/) (AES-GCM API), [expo-secure-store](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/) (uninstall, Auto Backup, "not a single source of truth"), [expo-background-task](https://docs.expo.dev/versions/v58.0.0/sdk/background-task/) (WorkManager, 15 min).
- Cloudflare: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) (500 MB free, Time Travel 7 days).
- Google: [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) (`drive.appdata`, `drive.file` non-sensitive), [appDataFolder](https://developers.google.com/workspace/drive/api/guides/appdata) (hidden, deleted when the app is disconnected), [react-native-google-signin Original](https://react-native-google-signin.github.io/docs/original) (legacy Android SDK, manual token refresh).
- [react-native-quick-crypto Argon2](https://crypto.margelo.com/docs/api/argon2).
