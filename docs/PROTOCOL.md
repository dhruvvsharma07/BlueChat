# BlueChat protocol (v1)

Everything below is implemented twice, in `mobile/src/core` (TypeScript) and `server/app` (Python), and the two are tested against each other.

## Identity
Each phone makes two key pairs when it first registers: Ed25519 (signing) and X25519 (encryption). After the phone number is verified, the server returns a **certificate**:

```
certificate = base64(payload_json) + "." + base64(server_signature_over_those_bytes)
payload     = { v, uid, did, name, tier, sp, bp, iat, exp }
```
`uid` is the user, `did` the device, `tier` is 1 (verified user) or 2 (official), `sp`/`bp` are the signing and encryption public keys. Certificates last `CERT_DAYS` (default 30) and are renewed when the phone is online. Every phone is given the server's public key at sign-up, so it can check any certificate with no internet.

## Message envelope
```
envelope = { p: "<payload JSON string>", s: base64(Ed25519 signature of p's UTF-8 bytes), c: certificate }
payload  = { v:1, id, t, f, to, ts, b }
```
The signature is over the exact `p` string, so JavaScript and Python never have to agree on how to re-serialise JSON. A receiver accepts a message only if: the certificate is signed by the server and not expired (one day of clock grace), the sender is not on the revocation list, the signature matches the certificate's key, and `f` equals the certificate's `uid`.

| `t` (kind) | `b` (body) | Who may send |
|---|---|---|
| `chat` | text, or a sealed object for `uid:` recipients | anyone |
| `sos` | `{ text, loc?, bat?, cc? }` | anyone |
| `status` | `{ s: safe/injured/need_help, note, loc? }` | anyone |
| `alert` | `{ text, sev }` | tier 2 only (enforced by phones and server) |

`to` is one of `room:community` (everyone in range), `uid:<id>` (one person, sealed), `tel:+91...` or `preset:ndrf` (delivered by the server once any phone is online).

## Photos
A photo is a `chat` message whose body is `{ k: "img", img: <base64 JPEG> }`, or for a `uid:` recipient the sealed form `{ k: "img", enc: 1, n, ct, wk, wn }` where the encrypted bytes are the JPEG itself. The JPEG must be at most 12,000 bytes so a whole packet stays under the 32 KB radio limit. A receiver rebuilds the displayed `data:image/jpeg` URL itself and only if the bytes start with the JPEG signature `FF D8 FF`; the server applies the same rule before showing a reported photo. Receivers keep photos hidden until an on-device classifier approves them.

## Sealed chats
A random one-time key encrypts the text (XSalsa20-Poly1305). That key is wrapped for the recipient with X25519. `b = { enc:1, n, ct, wk, wn }`. Relays and the server see only ciphertext. A reporter can reveal **just that one message** by sending its one-time key to the admin; nothing else is exposed.

## Activity record (audit log)
Each phone appends an entry for every message it sends or receives for itself (not for messages it only relays):
```
entry_hash = SHA-256( prev_hash | seq | ts | dir | sender | recipient | kind | msg_hash )
msg_hash   = SHA-256( the envelope's p string )
```
It stores a fingerprint and metadata, never the text. The first `prev_hash` is 64 zeros. Phones upload new entries when online. The server recomputes each hash and flags a chain whose entries were edited, removed or reordered.

## Mesh packets (over the radio)
`{k:"hello", cert}` sent on connect · `{k:"msg", ttl, e: envelope}` · `{k:"official", ttl, p, s}` (server-signed alert) · `{k:"receipt", ttl, p, s}` (server-signed delivery receipt).
- Messages are flooded to every neighbour except the one they came from, with TTL 7 and duplicate suppression (by id + hash).
- SOS, status, alerts and anything addressed outside the mesh are also **carried**: stored on the phone (3 days, up to 200) and handed to every new phone it meets, SOS first.
- Any phone that reaches the server uploads what it carries (`POST /gateway/upload`). The server verifies each envelope, records it, and returns a signed receipt, which that phone broadcasts so the original sender's status moves from *queued* to *uploaded* or *delivered*.

## Server-signed objects
Revocation list (`GET /revocations`), official alerts (`GET /alerts`) and receipts are `{p, s}` pairs signed with the server key, so they stay trustworthy even when passed phone to phone.
