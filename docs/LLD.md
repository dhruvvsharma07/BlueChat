# BlueChat: Component Low-Level Design (LLD)

| | |
|---|---|
| **Target Component** | Nearby Messaging & Relay |
| **Author** | BlueChat Team |
| **Status** | Draft Specification |
| **Version** | 1.0 |

---

## 1. Overview and Scope

**Responsibility:** The Nearby Messaging & Relay component runs on every phone. It sends signed messages to phones in range, checks every message it receives, passes valid messages on to other phones (relay), keeps messages for people who are not in range yet (carry), tracks delivery receipts, and hands messages to the Gateway whenever the phone has internet.

**Out of Scope:**
- Registering users, phone verification and issuing or withdrawing identities belongs to Identity and Verification.
- Creating signatures, sealing private messages and opening them belongs to Message Protection. This component calls it but does not own the cryptography.
- Checking photos for explicit content belongs to Content Safety.
- Recording the audit trail, handling misuse reports and showing data to authorities belongs to Audit and Reporting and the Admin Console.
- The radio itself (finding and connecting to nearby phones) is a platform service. This component only uses it.

**Upstream and Downstream Dependencies:**
- **Identity and Verification (Dependency):** Provides the phone's own signed identity, the server's public key, and the list of withdrawn identities. All of it is stored on the phone, so no internet is needed at message time.
- **Message Protection (Dependency):** Called to sign outgoing messages and to verify incoming ones.
- **Content Safety (Downstream, on the phone):** Receives photo messages after they are accepted, before they are shown.
- **Gateway and Sync (Downstream):** Receives messages waiting to leave the area, uploads them when there is internet, and returns delivery receipts, official alerts and withdrawn identities.

---

## 2. Internal Structure

The component is divided into three internal parts so that radio details, message rules and storage stay separate.

| A. Radio Adapter | B. Messaging Engine | C. Local Store and Gateway Client |
|---|---|---|
| Finds nearby phones and reports when one appears or leaves. Sends one message to one phone, or to all connected phones. Delivers received data to the Engine. Knows nothing about message rules. | Decides whether a message is valid, new, for this user, or only to be passed on. Applies the hop limit, relays to other phones, keeps carry items and creates delivery receipts. Owns all message status changes. | Keeps messages, the seen list, carry items and receipts on the phone. Uploads waiting items to the Gateway and applies what comes back. Never decides whether a message is trusted. |

All message rules and status changes stay in the Engine. The Radio Adapter only moves data, and the Store only keeps it.

---

## 3. Operation Contracts

The component exposes five operations.

| Operation | Input Parameters | Output Data | Possible Errors |
|---|---|---|---|
| **sendMessage** (COMMAND) | `kind`: chat, sos, status or alert<br>`to`: nearby room, one user, phone number or preset group<br>`body`: text, photo or location<br>`senderIdentity` (from the phone) | `messageId`<br>`status`: queued or relayed<br>`sentAt` | `ERR_NOT_REGISTERED`<br>`ERR_BODY_TOO_LARGE` (photo over 12 KB)<br>`ERR_NOT_AUTHORISED` (alert from a non-official)<br>`ERR_RECIPIENT_UNKNOWN` (private message without the receiver's key) |
| **receiveMessage** (COMMAND) | `envelope`<br>`fromPeer`<br>`hopsLeft` | `result`: stored, relayed only, or dropped<br>`messageId` | `ERR_BAD_SIGNATURE`<br>`ERR_IDENTITY_EXPIRED`<br>`ERR_SENDER_WITHDRAWN`<br>`ERR_DUPLICATE`<br>`ERR_UNKNOWN_KIND`<br>`ERR_NOT_AUTHORISED` |
| **handOverCarry** (COMMAND) | `peerId` | `forwardedCount`<br>`receiptsForwarded` | `ERR_PEER_GONE` |
| **syncWithGateway** (COMMAND) | none (uses the phone's session) | `uploadedCount`<br>`receiptsApplied`<br>`withdrawnIdentitiesUpdated` | `ERR_GATEWAY_UNREACHABLE`<br>`ERR_SESSION_REJECTED` |
| **getThread** (QUERY) | `threadId`: room, user, sos or alerts<br>`limit` | `items`: list of messages with status and sender level | `ERR_THREAD_NOT_FOUND` |

---

## 4. Data Model

The component owns four entities. No other component reads or changes them directly.

| Entity | Field | Type | Description and Constraints |
|---|---|---|---|
| **Message** (what the user sees) | `messageId` | Unique ID | One per message, created by the sender. |
| | `kind`, `to` | Enum, text | chat, sos, status or alert. Room, user, number or preset. |
| | `direction` | Enum | `in` or `out`. |
| | `status` (outgoing only) | Enum | `queued` → `relayed` → `uploaded` → `delivered`, or `failed`. A status only moves forward. |
| | `sender`, `senderLevel` | ID, number | Who sent it and whether they are a verified official. |
| **CarryItem** (waiting to be passed on) | `messageId`, `envelope` | ID, signed data | The exact signed message. |
| | `kind`, `to`, `createdAt` | Enum, text, time | Used for priority and expiry. |
| | `own` | Boolean | True if this phone wrote it. |
| **SeenRecord** (loop prevention) | `messageId`, `contentHash` | ID, hash | A message already handled is never handled twice. |
| **DeliveryReceipt** (proof of delivery) | `messageId`, `status` | ID, enum | Signed by the server. Kept and passed to phones that need them. |

Limits: carry items are kept for 3 days, at most 200 are kept, and calls for help are kept and sent first when space runs out.

---

## 5. Main Flow: Sending a Message

The flow for `sendMessage` and what happens after it:

1. **Prepare:** The Engine builds the message with a unique ID, the sender, the recipient and the time.
2. **Protect:** Message Protection signs the exact message text with the user's private key and attaches the user's signed identity. A private message is also sealed so only the receiver can open it.
3. **Record locally:** The Engine saves the message as `queued` and adds it to the seen list so it never comes back as a new message.
4. **Keep for later:** Calls for help, status updates, alerts, and messages for a user or a phone number are added to the carry list. Room chat is not, because it only makes sense to people in range at the time.
5. **Send to nearby phones:** The Radio Adapter sends the message to every connected phone with a hop limit of 7. If at least one phone received it, the status becomes `relayed`.
6. **Receivers check it:** Each receiving phone checks the signature, the sender's identity and expiry, and the withdrawn list. It drops anything invalid, stores what is for it, and passes the rest on with the hop limit lowered by one.
7. **Leave the area:** If any phone holding the message has internet, Gateway and Sync uploads it, and the receipt comes back. The status moves to `uploaded` and then `delivered`.
8. **Catch up later:** When two phones meet, each hands over the carry items and receipts the other may need.

---

## 6. Error Handling and Edge Cases

| Failure Scenario | Root Cause and State | Handling and Resolution |
|---|---|---|
| **Message loops between phones** | Phones in a group keep forwarding the same message to each other. | Every message ID and content hash is stored in the seen list. A message already seen is dropped, and the hop limit of 7 stops it spreading forever. |
| **Forged or edited message** | Someone changes the text or pretends to be another user. | The signature covers the exact text, so any change makes it invalid. The message is dropped and not passed on. |
| **Withdrawn sender** | A user's access was withdrawn but their phone still sends. | Phones that have the latest withdrawn list drop their messages. The list comes back through Gateway and Sync, and phones share it. |
| **Fake alert** | An ordinary user tries to send an official alert. | The receiver checks the sender's level. An alert from anyone below verified official level is dropped. |
| **Nobody in range at send time** | The phone is alone, so the radio reaches nobody. | The message stays `queued`. Calls for help and private messages are carried, and the Engine sends them as soon as a phone appears. Room chat is not kept, by design. |
| **Phone leaves mid-send** | The connection drops while sending. | The send fails for that phone only. The message stays in the carry list and goes out to the next phone. |
| **Gateway unreachable** | The phone has weak or no internet. | The upload is skipped and tried again on the 10-second timer and when a new phone arrives. Nothing is lost, because items stay in the carry list. |
| **Wrong phone clock** | The phone time is far off, so identities look expired or far in the future. | Identity expiry is checked against the phone clock, so a wrong clock is shown as an error. The server limits timestamps to a safe range so one wrong clock cannot break storage. |

---

## 7. Design Decisions

1. **Flood with a hop limit and a seen list, instead of routing tables.**
   *Rationale:* Phones move, join and leave all the time, so fixed routes break straight away. Passing every new message to everyone in range, with a hop limit of 7 and a seen list, is simple and works with unreliable connections.

2. **Sign the exact message text, and check it on every phone.**
   *Rationale:* Because the check happens on each phone and needs no internet, trust works in a disaster. A message cannot be edited on its way, and a sender cannot deny sending it.

3. **Carry messages, and hand them over when phones meet.**
   *Rationale:* Phones are not always in range of each other. Keeping calls for help and private messages, and passing them on when someone new appears, lets a message travel with people instead of needing a continuous chain.

4. **Calls for help go first.**
   *Rationale:* When the carry list is full or time is short, the message that may save a life is kept and sent before everything else.

5. **Upload as soon as any phone has internet, and keep signed receipts.**
   *Rationale:* One phone with weak signal can help the whole group. Signed receipts let the sender be told "delivered" even if they were out of range when it happened, and receipts travel between phones like messages do.

6. **Keep message storage on the phone.**
   *Rationale:* Messages stay in the hands of the people who wrote them. The server only keeps the metadata it needs for accountability, so message content is not collected in one place.