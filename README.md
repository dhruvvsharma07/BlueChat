
# BlueChat

**Chat with people around you, any time, with or without internet. When the network goes down, it keeps working, and it can bring help to you.**

BlueChat is a messaging app where phones talk to each other directly. Everyone is verified, every message carries proof of who sent it, and the people who run the system can stop misuse without ever reading your private chats. Built for the Innovathon 2026 hackathon.

> Independent implementation. We studied the design of the open-source Bitchat project but copied none of its code.

## What is BlueChat?

BlueChat is a chat app you can use every day, like any other messenger, with one big difference: **it does not depend on the internet or a mobile network to reach people near you.**

### Everyday use (anytime, with or without internet)

- **Nearby chat:** message people around you, in a shared **Nearby room** or in a **private chat** with one person. No data pack, no Wi-Fi, no signal needed.
- **Beyond your range:** when your phone has internet, you can also message someone outside the area. Phones in between pass messages along, and any phone that reaches the internet carries messages out for everyone else.
- **Verified people:** you sign up with your phone number, and every sender shows a **Verified** badge, so you know you are talking to a real person.
- **Photos:** send small photos. Incoming photos stay hidden until the phone has checked them, and explicit ones stay blurred unless you choose to open them.
- **Private by design:** private chats are end-to-end encrypted and live on the two phones, not on a server.

Good for: college campuses, hostels, trekking groups, classrooms, shops, neighbourhoods, and any place where data is slow, expensive or missing.

### Special cases: when it matters most

BlueChat is built so that the same app also works when everything else fails:

- **Disasters:** floods, landslides, cyclones and earthquakes damage mobile towers and power. BlueChat keeps working phone to phone.
- **Remote regions:** mountains, forests, border posts, villages and islands such as the Andamans, where coverage is weak or missing even on normal days.
- **Crowded places and overloaded networks:** festivals, stadiums, rallies, pilgrimages and relief camps, where thousands of phones jam the network and calls and messages stop going through.
- **Field teams:** rescue teams, forest staff and volunteers who need a trusted way to coordinate when radios are limited.

## How one connection can bring help

You do not need everyone to have internet. **One phone with even a weak signal is enough.**

1. **Someone sends an SOS.** In the SOS tab they choose what is wrong (for example, *Trapped*) and hold the big button. The SOS carries their location.
2. **Phones pass it on.** Every BlueChat phone in range keeps the SOS and hands it to the next phone it meets. SOS messages are always sent first.
3. **One phone finds signal.** The moment any phone holding the SOS reaches the internet, even briefly or weakly, it uploads the SOS to the BlueChat server for everyone.
4. **The control room sees it.** The server shows the SOS on a **live map** in the admin dashboard, with the person's name, verified status and time, so NDRF, NGOs and help teams can see where to go.
5. **The sender is told.** A signed receipt travels back from phone to phone, and the sender's phone changes from *Nearby phones* to *Internet* to *Delivered*.
6. **Responders on the ground see it too.** A verified responder's phone shows nearby SOS signals at the top, with the distance and the direction to walk.
7. **Official alerts go out.** Verified officials can send warnings, such as "evacuate to higher ground", that every phone shows with an **Official** badge. Ordinary users cannot send these.

### Where the map lives

The map is part of the **admin dashboard, which the server itself serves** at `https://bluechat-kt5o.onrender.com`. There is no separate map service to host. It uses Leaflet with OpenStreetMap, shows each SOS and check-in as a pin from the location the phone sent, and refreshes every few seconds. The map needs internet for its background tiles, but the pins still appear without them.

> **Prototype note:** sending an alert to NDRF or to a phone number is mocked. It is recorded in the dashboard, and nothing is sent outside. A real deployment would connect the server to the control-room systems of the responding agencies.

## Safety for organisations, privacy for users

Most offline chat apps are anonymous, which makes them risky for official use. BlueChat tries to give organisations accountability **without** giving up user privacy.

### What organisations and authorities get

- **Verified identities:** every user is registered with a phone number and holds a server-signed pass. Officials get a separate **Official** level that has to be granted by an admin.
- **Messages that cannot be faked or denied:** every message is signed by the sender's phone. Editing it breaks the signature, and a sender cannot claim they did not send it.
- **Abuse reporting that can be proven:** a user can report a message. In the dashboard, four checks show that the sender is a real registered account and that the signature matches.
- **Action against misuse:** admins can suspend a user. Their messages are then rejected as phones sync, and the withdrawal spreads from phone to phone.
- **A tamper-evident record:** each phone keeps a chain of who sent what to whom and when. Changing any past entry breaks the chain, so tampering shows.
- **Watching the watchers:** admin sign-in locks after repeated wrong attempts, and every sensitive admin action, such as opening a reported photo, is written to the admin log.
- **Explicit-image protection:** photos are checked on the phone. If the check cannot run, the photo stays hidden.

### What users keep

- **Nobody reads your private chats.** They are end-to-end encrypted. The server never stores message text, and only holds encrypted data briefly until delivery, then deletes it.
- **Only the minimum is recorded.** The audit record holds who, to whom, when and what kind, never the message.
- **You decide what is revealed.** Each message uses its own one-time key. If you report a message, you reveal only that one message, not your whole chat.
- **Photos are private and blurred.** The explicit-image check runs on your phone, so photos are not uploaded to be checked. Reported photos reach admins blurred, and opening one is logged.
- **Messages stay on your phone,** and cloud backups of the app are switched off.

The full table of what is stored where, and the honest gaps (no encryption at rest on the phone yet, no forward secrecy), are in **[docs/PRIVACY.md](docs/PRIVACY.md)**.

## What works, and what does not (read this first)

| Part | Status |
|---|---|
| Server (accounts, certificates, gateway, audit, reports, alerts) | Built. 14 automated tests pass, on SQLite and on PostgreSQL 16. |
| Phone app logic (signing, relaying, store-and-forward, sync, photos) | Built. 16 simulated-phone tests + 5 tests against the real server pass. A gateway phone with internet uploads an SOS about 0.4 s after receiving it (measured on one machine, not over a real network). |
| Phone app screens and admin dashboard | Built. Walked through in a headless browser with no errors. |
| Android app and the Nearby Connections plugin | Built and installed on real phones by the team. Sign-up and nearby private chat worked in testing. | SMS / OTP | **Mocked.** The code is always `123456`. No real SMS is sent. |
| Delivery to NDRF, phone numbers | **Mocked.** Recorded in the dashboard, nothing is sent. |
| Photos and explicit-image blur | Built. The classifier ran in a headless browser: an ordinary photo was checked on the device and shown, and with the classifier blocked the photo stayed hidden. | Keys and messages on the phone | Kept unencrypted in the app's storage, not the Android Keystore. Cloud backups are switched off. See docs/PRIVACY.md. |
| Working while the app is closed | Not supported. Keep the app open (it keeps the screen awake). |

Range: phones reach tens of metres, not kilometres. Messages travel further by hopping through other phones, and out to the world through any phone with internet.


## Tech stack

| Part | Technology |
|---|---|
| **Phone app** | React, TypeScript and Vite, packaged as an Android app with Capacitor |
| **Phone-to-phone radio** | Google Nearby Connections, through our own Capacitor plugin written in Java |
| **Cryptography** | Ed25519 signatures, X25519 + XSalsa20-Poly1305 sealing (TweetNaCl on the phone, PyNaCl on the server), SHA-256 hash-chained audit log |
| **Explicit-image check** | NSFWJS with TensorFlow.js, running on the phone |
| **Server** | Python, FastAPI, SQLAlchemy, JWT |
| **Database** | SQLite for local use, PostgreSQL for hosting |
| **Admin dashboard** | React, TypeScript, Vite, Leaflet with OpenStreetMap |
| **Testing** | pytest for the server, Vitest for the phone logic |
| **Deployment** | Docker, Render (`render.yaml`) |

The protocol, including how messages, certificates and the audit log work, is explained in **[docs/PROTOCOL.md](docs/PROTOCOL.md)**.

## How to use it

- **As a user:** install the app on your phone, enter your phone number and the code, and start chatting. Keep Bluetooth and the Wi-Fi switch on, and allow the Nearby-devices permission. After the one-time sign-up, nearby chat works with no internet.
- **As an organisation or admin:** open the control room at `https://blue-chat-alpha.vercel.app`, sign in, verify your officials on the People page, watch SOS signals on the map, review reports, and send alerts.
- **As a developer:** follow the steps below. You can try the whole system in a browser with pretend phones, and then build the Android app for real devices.

## Folders

```
server/      FastAPI + SQLite (or PostgreSQL). Accounts, certificates, gateway, audit, reports, alerts.
dashboard/   React control room for admins: people, reports, activity records, SOS map, alerts, admin log.
mobile/      React + TypeScript phone app (Capacitor). core/ = signing, mesh, sync. ui/ = screens.
  android/   Android project with our Java plugin for Nearby Connections.
docs/        PROTOCOL.md explains how messages, certificates and the audit log work.
```

## Photos and the explicit-image blur

- Tap the paperclip in a chat to send a photo. It is shrunk to a small JPEG (under 12 KB) so it fits in one radio packet. Expect low detail: this is for emergencies, not holiday pictures. Photos can go to the nearby room, to a person nearby (sealed like chats), or to an emergency contact, not to phone numbers.
- **Incoming photos start hidden.** The phone checks them with the NSFWJS classifier, which is bundled in the app and runs offline, with nothing uploaded. If the check passes, the photo shows. If it finds a problem, **or cannot run**, the photo stays blurred with *Show anyway* and *Report*. The first photo takes several seconds while the model loads.
- The sender's phone runs the same check and refuses to send a photo it flags. A modified app could skip that, which is why the receiving side checks too.
- A photo is only ever displayed after its bytes are confirmed to be a real JPEG, so a fake "photo" cannot carry script.
- Reported photos arrive in the dashboard blurred. The admin chooses to open one, and that choice is written to the admin log.
- Only the newest 30 photos are kept on a phone. The classifier adds roughly 5 MB to the app.

Server Deployed - `https://bluechat-kt5o.onrender.com`
Admin Dashboard Deployed - `https://blue-chat-alpha.vercel.app`

## 5. Demo script (3 phones + laptop dashboard)

1. Register all three phones (names Asha, Ravi, Meera; code `123456`). In the dashboard, People page, make Asha **Official**. Her phone picks this up when it next syncs (Me tab, Sync now).
2. **Go offline:** turn off mobile data and leave Wi-Fi networks on Asha's and Ravi's phones (keep Bluetooth and the Wi-Fi switch on). Leave Meera's phone on the hotspot, it will be the gateway.
3. **Nearby chat:** Asha and Ravi open Chats, Nearby room, and message each other. Open a private chat: it is end-to-end encrypted.
4. **Signed alert:** on Asha's phone, Alerts tab, send an alert. Ravi receives it with the Official badge. Try it from Ravi's phone: he cannot, he is not an official.
5. **SOS:** on Ravi's phone, SOS tab, pick Trapped, hold the big button. Asha's phone shows the SOS at the top with a distance and direction. Ravi's tracker shows *This phone, Nearby phones*.
6. **Gateway:** bring Meera's phone (online) within range. It receives the SOS from the phones around it and uploads it. Ravi's tracker moves to *Internet* and *Delivered*, and the dashboard shows the SOS on the map and in Outbound messages.
7. **Explicit photo:** Ravi sends Asha a photo with the paperclip. It appears after a short on-phone check. If the check cannot run, or flags it, the photo stays blurred.
8. **Abuse:** Asha reports a message (Report under the bubble). In the dashboard, Reports page: the four checks show the sender is a real registered account and the signature matches. Suspend the sender, then watch their messages get rejected after phones sync.
9. **Accountability:** the Activity records page shows each phone's chain. The Admin log shows that opening the report was recorded.


## 7. Settings (environment variables, server)

| Name | Default | Meaning |
|---|---|---|
| `ADMIN_USER`, `ADMIN_PASSWORD` | `admin`, `bluechat-demo` | Dashboard login. Change the password. |
| `MOCK_OTP`, `MOCK_OTP_CODE` | `true`, `123456` | Fixed demo code. Plug a real SMS provider in at `routes_public.request_otp`. |
| `CERT_DAYS` | `30` | How long a phone's pass is valid. |
| `DATABASE_URL` | local SQLite file | PostgreSQL URL. `postgres://` and `postgresql://` forms are accepted. |
| `BLUECHAT_SERVER_SEED`, `BLUECHAT_JWT_SECRET`, `BLUECHAT_PHONE_PEPPER` | random, kept in `BLUECHAT_DATA_DIR` | **Set these on any hosted server and never change them.** Changing the seed invalidates every phone. |
| `SHOW_OTP_HINT` | `true` | Show the demo code on the app's sign-in screen. Set `false` on a public server. |
| `BLUECHAT_DATA_DIR` | `server/data` | Where the database and the server's signing key live. Back this up, and never commit it. |
| `CORS_ORIGINS` | `*` | Restrict to your dashboard address in production. |

## Privacy: what is stored where

Private chats live on the two phones, end-to-end encrypted. The server keeps only ciphertext, and deletes it soon after delivery. See **[docs/PRIVACY.md](docs/PRIVACY.md)** for the full table and the honest gaps (not yet encrypted at rest on the phone, no forward secrecy).


## Contributing and branches

`main` is the stable, demo-ready code. Work happens on three working branches:

| Branch | For |
|---|---|
| `app` | the phone app (`mobile/`) |
| `admin` | the admin dashboard (`dashboard/`) |
| `server` | the backend (`server/`) |

1. Clone the repo and check out the branch for your task (`git checkout app`).
2. Create your own branch from it: `git checkout -b app/fix-onboarding-text`.
3. Commit, push, and open a **Pull Request** into `app`, `admin` or `server`, never straight into `main`.
4. Only the repository owner merges. Pull requests need an approval first.

Never commit `server/data/` (it holds the server's signing key) or any `.env` file. The `.gitignore` already excludes them.

## License

MIT. See [LICENSE](LICENSE).
