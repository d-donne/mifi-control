# Device facts (Huawei E5576-320)

Firmware `11.0.1.1(H697SP11C00)`, WebUI `11.0.1.1(W11SP6C03)`. Full captured endpoint shapes: [`../p-docs/webui-endpoints.md`](../p-docs/webui-endpoints.md). Protocol background: [`../p-docs/salamek-reference.md`](../p-docs/salamek-reference.md).

**Session and login**

- The session cookie is `SessionID` (the `<SesInfo>` XML tag name is not the cookie name).
- Login is mandatory for protected endpoints. `GET /api/user/state-login` works **unauthenticated** (`State: -1`, `password_type: 4` pre-login); the sign-in probe relies on this. `sms-count` also answers unauthenticated, so background checks use it; `monitoring/status` answers `125002` without a sign-in, so reading the battery needs one.
- Login flow: GET `/` → scrape `<meta name="csrf_token">` tokens + `Set-Cookie: SessionID` → POST `user/login` with the first token. Some firmware doesn't re-issue `Set-Cookie` on login; keep the home-page cookie then.
- Password hash (`password_type: 4`): `base64(hex(sha256(username + base64(hex(sha256(password))) + token)))`, base64 of the **hex string**.
- `Referer` is required on login. The client sends `<baseUrl>/html/home.html` (the web UI itself sends `/html/content.html`); confirmed working.
- Token pool after login: observed size 2 on this device. The client follows Salamek: prefer `__RequestVerificationTokenone`+`two`, fall back to the `#`-delimited `__RequestVerificationToken`.
- **The device keeps one session.** Two clients logging in independently invalidate each other's `SessionID` (this caused SMS fetch races and is why replaced clients are closed).

**Error codes**

| Code                           | Meaning                                            | Handling                                                    |
| ------------------------------ | -------------------------------------------------- | ----------------------------------------------------------- |
| `125001`/`125002`/`125003`     | token/session invalid                              | one shared re-login, retry once                             |
| `108001` / `108002` / `108006` | wrong username / password / either                 | **never retry**; show on the form                           |
| `108007`                       | too many attempts (lockout)                        | **never retry**; tell the user to wait                      |
| `115002`                       | admin password must be changed first               | **never retry**; tell the user to change it on the web page |
| `108003`                       | already logged in                                  | treat as success                                            |
| `100002`                       | endpoint not supported (e.g. `cradle/status-info`) | skip                                                        |

**Do not brute-force the login.** Every failed attempt counts toward the lockout; the client latches after a rejection so polls can't burn attempts.

**Data**

- `monitoring/status`: `ConnectionStatus 901` = connected; `BatteryStatus 1` = charging; `BatteryPercent` only takes 0, 25, 50, 75 or 100; `CurrentWifiUser` / `TotalWifiUser` (limit).
- `traffic-statistics`: `Current*` = this connection, `Total*` = lifetime, rates in bytes/s. Cycle usage comes from `month_statistics`.
- `start_date`: `SetMonthData 0` = no plan (this device); `DataLimit` like `"0MB"`/`"20GB"`.
- `current-plmn` `FullName` is `"MTN"` (`Numeric 62001` = Ghana + MTN).
- `lan/HostInfo`: `HostName` is what the device reports, `ActualName` what was set in the web UI (equal until renamed). No-name devices get their MAC with dashes. Rename = `lan/changedevicename {ID, ActualName}`; there's no reset, rename back to `HostName`. Names max 64 bytes.
- Block list: `wlan/multi-macfilter-settings-ex` (read), `wlan/multi-macfilter-settings` (write, **replaces the whole list**). `wifimacfilterstatus` 0 off / 1 allow-list / 2 block-list (this device: 2). Allow-list writes can lock out every device including the phone. Details in `../p-docs/webui-endpoints.md`.
- Mobile data: `dialup/mobile-dataswitch` (`dataswitch` 0/1).
- **No wall clock on this firmware.** `sntp/timeinfo`, `serverinfo`, `sntpswitch` → `100002`, `sntp/settings` → `100003` (although `global/module-switch` says `sntp_enabled=1`). `system/onlinestate`, `system/HostInfo` → `100002`; `system/deviceinfoex` → `100003`. Uptime exists: `uptime` in `device/information`, `UpTime` in `system/deviceinfo` (that endpoint answers **JSON**, which the XML parser turns into `{}`).
- `traffic-statistics` `CurrentConnectTime` was larger than the uptime (2d 18h vs 2d 13h), so it isn't the current session length; not shown.
- SMS: see [`../p-docs/sms-research.md`](../p-docs/sms-research.md) (POST `sms-list` with ordered body, `Count` isn't a total, fetch until an empty page, sequential boxes, alphanumeric sender IDs, received stamps by sending network).
- SMS storage: `LocalMax 500` shared by inbox and sent; `Index` = 40000 + slot, the lowest free slot is reused; `delete-sms` frees a slot at once (no trash). It holds ~480 messages at ~8 new a day, so it fills in days. `sms/config`: `SaveMode 0` (device storage), `Sca +233244500000`, `sms_forward_enable 0`. Measurements: [`../p-docs/sms-backup.md`](../p-docs/sms-backup.md).
- **SMS forwarding: not offered by this model, dropped 2026-12-22.** `sms_forward_enable` is a capability flag, 0 in both `sms/config` and the firmware's `config/sms/config.xml`, so the web UI hides the option. The setting itself is `switch_enable`, `country_number` (`+233` style) and `phone_number` in the same `sms/config` POST. Whether the firmware obeys them anyway was never tested: it would forward every text, and each one costs SMS credit.
