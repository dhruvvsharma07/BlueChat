# What BlueChat stores, and where

The idea: **a private conversation lives on the two phones that had it.** The server never keeps readable messages, and nobody in between can read them.

| Data | Where it lives | Who can read it | How long |
|---|---|---|---|
| Private chat text and photos (to one person) | The sender's phone and the recipient's phone, in the app's storage | The two people, and anyone who can open the unlocked phone or read its app data | Until the person erases it (Me > Erase everything) or clears app data |
| The same message while travelling | Radio, and relay phones that pass it on | **Ciphertext only.** Relays can see who sent it, to whom, when, the kind, and the size | A relay keeps a copy up to 3 days if it is waiting to be handed on or uploaded; only the newest 10 photos |
| The same message on the server | Only if addressed to a BlueChat user and uploaded by a gateway phone | The server holds **ciphertext only** and cannot open it | Removed about an hour after the recipient's phone collects it, or after 7 days if nobody does |
| Nearby-room messages, SOS, check-ins, alerts | Every phone in range | Everyone in range. **Not private, by design** | Same as chats on each phone |
| SOS and check-ins (text, position) | Also on the server, once any phone uploads them | Admins | Until an admin removes them |
| Activity record | Each phone and the server | Admins: sender, recipient, time, kind and a fingerprint of the message. **Never the text** | Kept, so abuse can be traced |
| Reports | Server | Admins see the sender check and, **only if the reporter chose to reveal that one message**, its text or photo. Photos open blurred, and opening is logged | Until deleted |
| Phone number | Server | Stored as a keyed hash plus a masked display, never in the clear | While the account exists |
| Keys | The phone | Private keys never leave the phone | Until erased |

## Why message leaking is limited
- **Server leak:** a stolen database has no readable messages, only ciphertext that is purged quickly, metadata and a few reported messages.
- **Relay or eavesdropper:** direct chats are end-to-end encrypted. A one-time key encrypts each message and is wrapped for the recipient only.
- **Reporting never exposes a conversation:** the reporter hands over a single message's one-time key, not an account key.
- **Backups:** Android cloud backup and device-to-device transfer of app data are switched off, so keys and messages are not copied to Google or to a new phone.

## Honest gaps (read before you claim "fully private")
1. **Not encrypted at rest on the phone yet.** Messages and the phone's private keys sit in the app's storage unencrypted. The Android app sandbox and the phone's lock screen protect them, but a rooted phone, malware, or someone with the unlocked phone could read them. Fix: keep a key in the Android Keystore and encrypt the stored data with it.
2. **No forward secrecy.** Each phone has long-lived keys. If a key were stolen later, ciphertext that was captured earlier (for example from a relay that held it for up to 3 days) could be opened. Fix: per-conversation session keys that rotate, as in Signal or the Noise protocol.
3. **Metadata is visible on purpose.** Who messaged whom, when, and what kind is visible to relays and recorded for accountability. Only the content is protected.
4. **The other person is an endpoint.** They can screenshot, copy or forward. No technology prevents that.
5. **A lost phone means lost history.** There is deliberately no server copy and no backup.
6. **Room messages, SOS and alerts are not secret.** They are signed, not encrypted.
7. **Nearby connections are accepted automatically.** Anyone running the app can connect; trust comes from verified certificates, and direct chats are sealed.
