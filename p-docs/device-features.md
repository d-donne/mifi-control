# Device Features — Research

Built since: storage meter, signal and usage sheets, data roaming, network mode, guest Wi-Fi, idle auto-off, power off and the lockout countdown. Still open: maximum Wi-Fi clients, and everything under "Needs crypto work".

Researched 2026-11-09 on the E5576-320 (firmware 11.0.1.1, WebUI W11SP6C03). Three sources:

1. **Unauthenticated GETs** from the workstation (no login, so the app's session isn't disturbed). `100002` = not supported, `125002`/`100003` = exists but needs a session.
2. **Authenticated GETs** run once through the dev app's own client (read only; temporary probe, removed).
3. **The device's own web UI scripts** (`/js/<page>.js`, served to a logged-in session). They show the exact bodies this firmware's web UI posts, which beats both Salamek and HAR captures for request shape. Page scripts are named after menu ids (`menu.js` loads `../js/<id>.js`).

Personal identifiers seen in responses (IMEI, IMSI, ICCID, serial) are deliberately not recorded here.

## Transport facts learned

- **Encryption is optional.** The web UI marks some posts `Content-Type: …;enc` (whole XML body RSA-encrypted) or `;enp`. `sms/send-sms` is one of them, and the app already sends it as plain `text/xml` successfully, so the device accepts plaintext where the web UI encrypts. Expect the same for `dialup/profiles`, `user/password_scram`, etc.; confirm per endpoint.
- The RSA scheme, if ever needed: `webserver/publickey` (`encpubkeyn`, `encpubkeye=010001`), body base64'd, split into 214-char chunks (`rsapadingtype=1` → OAEP) or 245 (PKCS#1 v1.5), each chunk RSA'd to hex, concatenated.
- **Lockout countdown is available:** `user/state-login` (unauthenticated) returns `remainwaittime` and `lockstatus`.
- `time/timeout` → `5`: the web session times out after 5 idle minutes. Our polling keeps it alive; `user/heartbeat` is the web UI's keep-alive.
- `global/module-switch` gates features: `ussd_enabled=0` (no USSD balance checks), `poweroff_enabled=1`, `multssid_enable=1`, `roamdisplay_enable=1`, `qrcode_enabled=0`, `get_pwd_enable=1`, `sntpdisplay_enabled=0`.

## Ready, read only (data exists, nothing to write)

| Feature               | Endpoint                                                   | Sample / fields                                                                                                                                                                                                                                                                      |
| --------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **SMS storage meter** | `sms/sms-count`                                            | `LocalInbox 479`, `LocalOutbox 11`, `LocalDraft 0`, `LocalMax 500` (also answers unauthenticated)                                                                                                                                                                                    |
| **Signal detail**     | `device/signal`                                            | `rsrp -104dBm`, `rsrq -11.0dB`, `rssi -87dBm`, `sinr 2dB`, `band 7`, `dlbandwidth/ulbandwidth 20MHz`, `pci`, `cell_id`, `enodeb_id`, `earfcn`, `plmn`, `txpower`, `cqi0/1`, `transmode`. Values carry units as text: parse the number. The web UI's Device information page polls it |
| **Usage detail**      | `month_statistics`, `traffic-statistics`                   | already fetched: `CurrentDayDuration`, `MonthDuration`, `Total*`, `Current*`                                                                                                                                                                                                         |
| **Network details**   | `device/information`, `monitoring/status`, `dhcp/settings` | `WanIPAddress`, `wan_dns_address`, `workmode`, `supportmode LTE                                                                                                                                                                                                                      | WCDMA | GSM`; DHCP pool `.100`–`.200`, lease 86400 |
| **Boot time**         | `device/boot_time`                                         | `[29]:[25]:[19]` (hours:minutes:seconds since boot, bracketed)                                                                                                                                                                                                                       |
| **SIM state**         | `pin/status`, `pin/simlock`                                | `SimState 257` ready, `SimPinTimes 3`, `SimPukTimes 10`, `SimLockEnable 0`                                                                                                                                                                                                           |
| **Roaming state**     | `monitoring/status`                                        | `RoamingStatus 0`; `cellroam 1` is a capability flag, not "roaming now"                                                                                                                                                                                                              |

## Ready, with writes (body taken from the web UI script)

### Data roaming — `dialup/connection`

GET: `RoamAutoConnectEnable 0`, `MaxIdelTime 0`, `ConnectMode 0`, `MTU 1500`, `auto_dial_switch 1`, `pdp_always_on 0`.
POST: the **whole GET object** with `RoamAutoConnectEnable` flipped (`mobileconnection.js` `changeRoamAutoConnect`). The web UI confirms before turning roaming **on** (charges abroad). Plain, unencrypted.

### Clear usage statistics — `monitoring/clear-traffic`

POST `{ ClearTraffic: 1 }` (`statistic.js`). Resets traffic counters; destructive, confirm first.

### Data plan, full shape — `monitoring/start_date`

`statistic.js` posts `StartDay`, `DataLimit` (`"30GB"`), `MonthThreshold`, `SetMonthData` (1 on / 0 off). GET also has `trafficmaxlimit` (bytes) and `turnoffdata*`. Note: the device holds `DataLimit 30GB` with `SetMonthData 0`, so the limit is remembered while the plan is off. After the device cuts data at the limit (`turnoffdataflag`), the web UI resumes with the same fields plus `turnoffdataswitch: 2` (`mobileconnection.js`). There is no web UI setting for `turnoffdataenable` on this firmware. `monitoring/daily-data-limit` → `100002` (no daily limit here).

### Network mode — `net/net-mode` (Salamek body; no page script on this firmware's menu)

GET: `NetworkMode 00`, `NetworkBand 3FFFFFFF`, `LTEBand 20080800C5`. `net-mode-list`: `AccessList` `00` auto, `02` 3G only, `03` 4G only.
POST (Salamek, order matters): `NetworkMode`, `NetworkBand`, `LTEBand`, passing the current band values back unchanged. Changing it re-registers on the network (a few seconds offline): never test on the live MiFi without asking.

### Power off — `device/control`

`Control: 1` is the restart the app already uses (`public.js` `rebootExe`); `Control: 4` powers off (Salamek `ControlModeEnum.POWER_OFF`, `poweroff_enabled=1`). `2` is a **factory reset**: never send it.

### Wi-Fi auto-off when idle — `wlan/multi-security-settings-ex`

GET `ssids.ssid[]`: `Wifioffenable 0`, `Wifiofftime 600` (seconds), `WifiMode b/g/n`, `WifiChannel`, `WifiIsolate`, … per SSID. `wifiadvanced.js` posts the **whole list** with `Wifioffenable`/`Wifiofftime` set on each SSID. Values are HTML-escaped (`b&#x2F;g&#x2F;n`); decode before writing back.

### Guest Wi-Fi — `wlan/multi-basic-settings` + `wlan/guesttime-setting`

- `multi-basic-settings` lists both SSIDs: index 0 (main) and index 1 `HUAWEI-0CD0_Guest` (`wifiisguestnetwork`, `WifiEnable`, `wifiguestofftime`). `wlan/multi-switch-settings` `multissidstatus 0`.
- `guestwifi.js` posts `{ Ssids: { Ssid: [...] }, WifiRestart: 1 }` with **all secrets nulled** (`WifiSsid`, `WifiWpapsk`, `WifiWepKey*`, … cleared, so the device keeps them). `WifiRestart: 1` restarts Wi-Fi: every client, including the phone, drops for a moment.
- `guesttime-setting`: `extendtime 30`, `isvalidtime`, `remaintime`; POST `{ extendtime }` extends a timed guest session.
- Main SSID `WifiBroadcast 0` here means the SSID **is** broadcast (Huawei's inverted flag); don't flip it by accident.

### Max Wi-Fi clients

`wifiadvanced.js` sets `wifi_max_assoc` per SSID in `multi-basic-settings`. `TotalWifiUser 16`; `wifi_chip_maxassoc 10` in `wifi-feature-switch`. Same Wi-Fi restart caveat.

## Needs crypto work (not blocked, bigger)

### Show the Wi-Fi password / share QR — `user/pwd`

`guestwifi.js` `getWifiKey`: POST `user/pwd` `{ module: "wlan", nonce: RSA(nonce + salt) }`, response `{ pwd, hash, iter }`; the client derives a key with SCRAM `saltedPassword(nonce, salt, iter)` (PBKDF2-SHA256) and AES-decrypts `pwd`. `multi-basic-settings` returns `WifiWpapsk` empty on purpose. This unblocks the Wi-Fi share QR (`isShowQrCode 1` on the main SSID). Needs RSA-OAEP (BigInt modpow + OAEP padding), PBKDF2 and AES in JS: `expo-crypto` has neither RSA nor AES-CBC.

### Change the admin password — `user/password_scram`

`modifypassword.js` posts to `user/password_scram` (`;enc`), SCRAM-derived. Read the full flow before building; a mistake here locks the owner out of the web UI.

### Change Wi-Fi name / password

Main SSID edits go through `multi-basic-settings` with `;enp` (field-level encryption). Read `wifinetworks`' script (not in this firmware's menu list) or the guest page's save path before building.

## Not available on this firmware

USSD (`ussd_enabled=0`), daily data limit (`100002`), SNTP/wall clock (see [`../docs/device-facts.md`](../docs/device-facts.md)), `net/network` (`100003`), `dialup/auto-apn` (`100003`), LED control (`led/nightmode` `100003`), `statistic/feature-roam-statistic` (error).
