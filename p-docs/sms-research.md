# SMS — Research Notes

How SMS work on the Huawei E5576-320 (firmware `11.0.1.1(H697SP11C00)`). Sources: `Salamek/huawei-lte-api` (`api/Sms.py`, `enums/sms.py`), its TypeScript port, and measurements on the device in September and November 2026. For how the app is built on this, see [`../docs/architecture.md`](../docs/architecture.md); for storage and backup, [`sms-backup.md`](./sms-backup.md).

## Endpoints (`/api/sms/…`, signed in unless noted)

| Path                                    | HTTP       | Body                                                                | Response                                                                                   |
| --------------------------------------- | ---------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `sms-count`                             | GET        | —                                                                   | `LocalUnread`, `LocalInbox`, `LocalOutbox`, `LocalDraft`, `LocalMax`, …; no sign-in needed |
| `sms-list`                              | **POST**   | PageIndex, ReadCount, BoxType, SortType, Ascending, UnreadPreferred | `{ Count, Messages: { Message: [...] } }`                                                  |
| `delete-sms`                            | POST       | `{ Index }`                                                         | `"OK"`                                                                                     |
| `set-read`                              | POST       | `{ Index }`                                                         | `"OK"`                                                                                     |
| `send-sms`                              | POST       | Index, Phones{Phone[]}, Sca, Content, Length, Reserved, Date        | `"OK"`                                                                                     |
| `save-sms` (draft)                      | POST       | same as `send-sms`                                                  | `"OK"`                                                                                     |
| `cancel-send`                           | POST       | `{ request: 1 }`                                                    | `"OK"`                                                                                     |
| `send-status`                           | GET        | —                                                                   | send queue status                                                                          |
| `config`                                | GET / POST | SaveMode, Validity, Sca, UseSReport, SendType, Priority             | the app only reads it                                                                      |
| `sms-count-contact`, `sms-list-contact` | GET / POST | lowercase keys (`pageindex`, `readcount`), unlike the rest          | not used                                                                                   |

Also in Salamek and not used: `get-cbsnewslist`, `splitinfo-sms`, `sms-feature-switch`, the PDU calls, `split-sms`, and recover, copy and move.

## Wire details

1. **Field order matters** in `sms-list` (Salamek's note, for another model). Build every body in the order above.
2. **`Count` isn't a total.** Page until an empty or partial page (`fetchAllSms`).
3. **One message arrives as an object, not a list**, and an empty box has no `Messages` at all.
4. **Fetch the boxes one after the other.** The device keeps one session with 2 or 3 tokens; parallel loops log each other out.
5. **Everything is a string.** Letting the parser guess types ate leading zeros in phone numbers and turned codes into numbers.
6. **Text and sender contain HTML references** (`/` arrives as `&#x2F;`).
7. **Senders can be names** ("MTN", banks). Numbers arrive as `024…`, `233…` or `+233…`, so conversations match on the last 9 digits, and named senders on the name.
8. **Long messages arrive in parts.** Salamek skips `MULTIPART` messages under 10 s old; so do we, using the corrected time. One part from September 2026 never got its text.
9. **Send defaults:** `Index: -1`, `Sca: ''`, `Length` = string length, `Reserved: 1`, `Date` = the phone's local time.

## Enums

- `BoxType`: LOCAL_INBOX=1, LOCAL_SENT=2, LOCAL_DRAFT=3, LOCAL_TRASH=4, SIM_INBOX=5, SIM_SENT=6, SIM_DRAFT=7, MIX_INBOX=8, MIX_SENT=9, MIX_DRAFT=10. Only 1 and 2 hold anything on this device.
- `Smstat`: NEW=0, READ=1, PENDING=2, SEND=3, SEND_FAILED=4. The last three are ours.
- `SmsType`: SINGLE=1, MULTIPART=2, UNICODE=5, DELIVERY_SUCCESS=7, DELIVERY_FAILURE=8.
- `SortType`: DATE=0, PHONE=1, INDEX=2.
- `SaveMode`: LOCAL=0, SIM_CARD=1, SIM_CARD_FIRST=2, LOCAL_FIRST=3.
- `Reserved` (text mode): UCS2=0, SEVEN_BIT=1, EIGHT_BIT=2. `SendType`: SEND=0, SEND_AND_SAVE=1.

## Slots

`Index` is `40000 + slot`. Inbox, sent and drafts share 500 slots, and a new message takes the lowest free one, so **an `Index` is reused**. Identify a message by `Index` + `Date`. `delete-sms` frees the slot at once; there is no trash.

## Receive times

`Date` is `YYYY-MM-DD HH:MM:SS` with no zone. For a received message it's the wall clock of the **sending network's SMS centre**; for a sent one, the clock of the app that sent it.

- MTN's centre stamps UTC+5:30. 71 MobileMoney messages that state their own time were all exactly 330 minutes ahead, from July 2025 to November 2026. A Telecel number stamped UTC+0.
- The zone can't be read: `sms-list` drops it, `Sca` is empty on every message, there's no PDU access, and the MiFi has no clock. The web UI shows the wrong times too.
- **Default** (`defaultOffsetMin`): +5:30 for MTN Ghana numbers, sender names, short codes and delivery reports; 0 for other numbers. A number ported between networks gets the wrong default.
- **Learned** (`src/sms/clock.ts`): when a message is seen arriving, its stamp minus the current time, rounded to 15 minutes, becomes that sender's offset and re-times their whole history.
- **Learn only from real arrivals:** an unread message, newer than every earlier stamp from that sender, between two complete fetches under 90 s apart. Without those limits, old messages reappearing after a delete taught MobileMoney −11 h.
- A wrong offset does more than misplace messages: while a stamp looked hours ahead, the 10 s guard for long messages hid them for as long.
- Untested: whether `POST host/info`, which gives the device a client's clock and zone, would change the stamps. Testing costs an SMS.
- Unresolved: times can read a few seconds ahead of the sender's clock.

## Delivery reports

Sending with the default settings puts a report in the **inbox**: `SmsType` 7 or 8, empty text, the recipient's number, on MTN's clock. It arrives about 2 s after the send.

- Keep reports out of the message list; they'd show as empty messages and trigger notifications.
- A report belongs to the latest message sent to that number at or before it, with a minute of slack for the two clocks (`deliveryByMessage`).
- Mark them read with their conversation, or they hold up the unread count, and delete them with it.
- The MiFi dropped the two newest reports a few minutes after they arrived, so the archive may hold the only copy.
