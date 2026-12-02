# Blue-Chat

**Messaging that still reaches people when the network is gone.** Phones talk to each other directly, every sender is verified, and an SOS is carried from phone to phone until any one of them finds signal. Built for the Innovathon 2026 hackathon.

- **Community mode:** anyone with a verified phone number can text people nearby with no internet.
- **Responder mode:** officials get a verified badge, can send signed alerts, and see nearby SOS signals with the direction to walk.
- **Accountability without reading messages:** every message is signed, abuse can be reported and traced to an account, and each phone keeps a tamper-evident activity record. The server never stores message text.

> Independent implementation. We studied the design of the open-source Bitchat project but copied none of its code.

## What works, and what does not (read this first)

| Part | Status |
|---|---|
| Server (accounts, certificates, gateway, audit, reports, alerts) | Built. 14 automated tests pass, on SQLite and on PostgreSQL 16. |
| Phone app logic (signing, relaying, store-and-forward, sync, photos) | Built. 16 simulated-phone tests + 5 tests against the real server pass. A gateway phone with internet uploads an SOS about 0.4 s after receiving it (measured on one machine, not over a real network). |
| Phone app screens and admin dashboard | Built. Walked through in a headless browser with no errors. |
| Android app and the Nearby Connections plugin | **Written but never run on a real phone or compiled by its author.** The Java was only syntax-checked. Expect to fix permission or device quirks on the first run. |
| Real phone-to-phone range, speed and reliability | **Not measured.** |
| SMS / OTP | **Mocked.** The code is always `123456`. No real SMS is sent. |
| Delivery to NDRF, phone numbers | **Mocked.** Recorded in the dashboard, nothing is sent. |
| Photos and explicit-image blur | Built. The classifier ran in a headless browser: an ordinary photo was checked on the device and shown, and with the classifier blocked the photo stayed hidden. **Never tested on real explicit images** (none were used), and the thresholds are untuned. The classifier makes mistakes both ways. |
| Keys and messages on the phone | Kept unencrypted in the app's storage, not the Android Keystore. Cloud backups are switched off. See docs/PRIVACY.md. |
| Working while the app is closed | Not supported. Keep the app open (it keeps the screen awake). |

Range: phones reach tens of metres, not kilometres. Messages travel further by hopping through other phones, and out to the world through any phone with internet.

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

## 1. Run the server

Needs Python 3.10+.

```bash
cd server
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Admin login for the dashboard: `admin` / `bluechat-demo`. **Change it** with `ADMIN_PASSWORD=...` before sharing the server (see `server/.env.example`).

Optional: fill an empty database with demo people, SOS signals, a report and an alert so the dashboard is not empty:

```bash
python scripts/seed_demo.py --server http://localhost:8000
```

## 2. Run the admin dashboard

Needs Node 20+ (Node 24+ for the Android part below).

```bash
cd dashboard
npm install
npm run build        # the server then serves it at http://localhost:8000/console/
```
For development use `npm run dev` (http://localhost:5174). Sign in with the admin login and the server address.

## 3. Try the phone app in a browser (no Android needed)

```bash
cd mobile
npm install
npm run dev          # http://localhost:5173
```

Open several tabs. Each `?dev=` name is a separate pretend phone, and they find each other automatically:

- `http://localhost:5173/?dev=alice`
- `http://localhost:5173/?dev=bob`
- A relay chain: `?dev=alice&hears=bob`, `?dev=bob`, `?dev=carol&hears=bob`. Alice and Carol cannot hear each other, so their messages must hop through Bob.

On the first screen use server address `http://localhost:8000`, any phone number, and the code `123456`.
In a browser the "radio" is a browser channel between tabs. Real Bluetooth only exists in the Android app.

## 4. Build the Android app

You need: **Node 24 or newer** (the Capacitor 9 command-line tool requires it), the **latest stable Android Studio** (the generated project uses Android Gradle Plugin 9.4 and Gradle 9.8), **Android SDK Platform 37** (Studio offers to install missing parts), and Android phones with USB debugging turned on.

```bash
cd mobile
npm install
npm run android:sync     # builds the web app and copies it into android/
npm run android:open     # or open the mobile/android folder in Android Studio
```

In Android Studio, let Gradle sync, pick your phone, press Run. Repeat `npm run android:sync` whenever you change the web code.

On first launch the app asks for **Nearby devices** (and Location on older Android). Allow them. On every phone keep **Bluetooth and Wi-Fi switched on** (they do not need to be connected to anything).

**Server address inside the app:** the phone must reach your laptop once to register. Put the laptop and phones on the same Wi-Fi or on a phone hotspot, find the laptop's IP address (for example `192.168.1.23`), allow port 8000 through the firewall, and type `http://192.168.1.23:8000`. After registering, the app works with no internet.

Tested phones in the plan: vivo iQOO Z11x (Android 16), OPPO A18 (Android 14), Samsung F16 (Android 16).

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

## 6. Tests

```bash
cd server && python -m pytest                    # 14 tests
cd mobile && npm test                            # 16 tests, integration tests skipped
# Integration: JavaScript phones against a real server (use a throwaway database):
cd server && BLUECHAT_DATA_DIR=/tmp/bctest uvicorn app.main:app --port 8123 &
cd mobile && SERVER_URL=http://127.0.0.1:8123 npm test     # PowerShell: $env:SERVER_URL="http://127.0.0.1:8123"; npm test
```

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

## Deploying

See **[docs/DEPLOY.md](docs/DEPLOY.md)**: run the server on your laptop for the live demo, and deploy a cloud copy to Render with the included `Dockerfile` and `render.yaml`.

## Troubleshooting

- **"Cannot reach the server" in the app:** wrong IP, different Wi-Fi, or the firewall blocks port 8000. Open `http://<laptop-ip>:8000/health` in the phone's browser to test.
- **Phones do not see each other:** check Bluetooth and the Wi-Fi switch are on, Nearby-devices permission was allowed, Location is on (older Android), and both phones have the app open with the screen on. Google Play services is required (Nearby Connections).
- **Gradle download times out:** the wrapper allows 60 seconds per request. On a very slow network, download once on better Wi-Fi.
- **Gradle cannot find `play-services-nearby:19.3.0`:** open `mobile/android/app/build.gradle` and use the newest version of that library listed on Google's Maven.
- **`cap sync` complains about Node:** Capacitor 9 needs Node 24 or newer.
- **Android Studio asks for SDK Platform 37 or newer build tools:** accept the install.
- **After a fresh `git clone`, the Android build fails:** run `npm install` and `npm run android:sync` in `mobile/` first. Capacitor generates some Android files that are not committed.
- **The dashboard map is blank:** the map needs internet for its background tiles (OpenStreetMap). The pins still appear.

## Pushing this to GitHub

```bash
cd Blue-Chat
git init && git add . && git commit -m "BlueChat prototype"
git branch -M main
git remote add origin https://github.com/<you>/Blue-Chat.git
git push -u origin main
```
Never commit `server/data/` (it holds the server's signing key); the `.gitignore` already excludes it.

