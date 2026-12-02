# Deploying BlueChat

Two ways to run the server. **Use both:** the laptop for the live demo, the cloud copy as a backup and a public link.

| | Laptop on a hotspot | Cloud (Render) |
|---|---|---|
| Needs venue internet | No | Yes, on the gateway phone |
| Cold start | None | About a minute on the free plan after 15 idle minutes |
| Data survives | Yes (SQLite file) | Yes, **if** you use the Render database |
| Judges can open the dashboard | Only on your network | Anywhere, by link |
| Cost | Free | Free tier (check Render's current terms) |

## A. Laptop server (live demo)
1. Put the laptop and phones on the same phone hotspot or travel router. Venue Wi-Fi often blocks devices from talking to each other.
2. `cd server && uvicorn app.main:app --host 0.0.0.0 --port 8000` (set `ADMIN_PASSWORD` first).
3. Find the laptop's IP (`ipconfig` on Windows, `ip a` on Linux, System Settings on Mac). Allow port 8000 through the firewall.
4. On a phone browser open `http://<ip>:8000/health`. It must show `{"ok":true}`.
5. In the app use `http://<ip>:8000` as the server address. Dashboard: `http://<ip>:8000/console/` after `cd dashboard && npm run build`.

## B. Cloud server on Render
**What you need:** a GitHub account with this repo pushed, and a Render account. Render may ask for a payment method; read the screen, the free instances are meant not to charge.

1. **Push the repo to GitHub** (README, last section).
2. **Render dashboard, New, Blueprint.** Connect GitHub, choose the repo. Render reads `render.yaml`.
3. It asks for two values:
   - `ADMIN_PASSWORD`: a long password for the control room.
   - `MOCK_OTP_CODE`: the shared sign-in code for your team, 4 to 8 characters. It is not shown in the app on this server.
4. Click Apply. The first build takes several minutes (it builds the dashboard, then the server).
5. Open `https://<your-service>.onrender.com/health`. Then `https://<your-service>.onrender.com/console/` and sign in with `admin` and your password.
6. **Optional demo data:** from your laptop,
   ```bash
   cd server
   python scripts/seed_demo.py --server https://<your-service>.onrender.com --admin-password "<password>" --code "<code>"
   ```
7. **Point the phone app at it** and rebuild the Android app:
   ```bash
   cd mobile
   VITE_SERVER_URL=https://<your-service>.onrender.com npm run android:sync     # PowerShell: $env:VITE_SERVER_URL="https://..."; npm run android:sync
   ```
   Then press Run in Android Studio. Users can also type the address on the sign-in screen.

### Things that will bite you if you skip them
- **Never delete `BLUECHAT_SERVER_SEED`, `BLUECHAT_JWT_SECRET` or `BLUECHAT_PHONE_PEPPER`** in Render. Phones pin the server's public key when they sign up; if the seed changes, every phone's pass becomes invalid. (I tested this: with the seed set, the key survives restarts and redeploys; without it, it changes.) The pepper protects stored phone numbers; changing it makes existing numbers unrecognisable.
- **Free web services sleep.** Render's docs say a free service spins down after 15 minutes without traffic and takes about a minute to wake. Open `/health` a few minutes before a demo.
- **Free databases expire.** Render's docs say a free Postgres database expires 30 days after creation, so create it close to your demo date, and do not rely on it afterwards.
- **Do not restrict `CORS_ORIGINS`.** The Android app's page origin is `http://localhost`, and the dashboard is served by the same server. Access is controlled by tokens, not cookies, so the default `*` is fine.
- **Public server, shared code.** Anyone who guesses the sign-in code can register. Use a code that is hard to guess, keep real personal data off this server, and take it down after the event.
- **Admin password.** Five wrong passwords from one address lock further tries for five minutes. Use a long password anyway.

## What was and was not tested
- Tested here: the full server test suite and the phone-app integration tests against **PostgreSQL 16**; the server starting from the same file layout the Dockerfile builds, with Render-style settings; the dashboard being served at `/console`; restarts with an empty data folder keeping the key, sessions and users.
- **Not tested:** building the Docker image itself (no Docker where this was prepared), Render accepting `render.yaml` as written (if it complains about the region or plan names, change them in that file), real internet latency, and the Android app over HTTPS.
- If the Dockerfile fails to build, the log shows which step. The two stages are independent: `npm ci && npm run build` in `dashboard/`, then `pip install -r requirements.txt` in `server/`.

## Moving on from the free plan later
Use a paid instance with the same Blueprint, a paid database, and (for production) a real SMS provider instead of the mock code, an Android Keystore for phone keys, and a privacy review against India's DPDP Act.
