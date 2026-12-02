"""Fill a FRESH BlueChat server with demo people, SOS signals, a report and an alert, so the dashboard has something to show.

    python scripts/seed_demo.py --server http://localhost:8000 --admin-password bluechat-demo

Run it once on an empty database. It plays the part of several phones using the same signing code as the real app.
"""
import argparse
import os
import sys
import time

import httpx

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from tools.phone_sim import PhoneSim  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--server", default="http://localhost:8000")
    ap.add_argument("--admin-user", default="admin")
    ap.add_argument("--admin-password", default=os.getenv("ADMIN_PASSWORD", "bluechat-demo"))
    ap.add_argument("--code", default=os.getenv("MOCK_OTP_CODE", "123456"), help="the sign-in code the server expects")
    a = ap.parse_args()

    c = httpx.Client(base_url=a.server, timeout=15)
    tok = c.post("/admin/login", json={"username": a.admin_user, "password": a.admin_password}).json()["token"]
    admin = {"Authorization": f"Bearer {tok}"}

    asha = PhoneSim(c, "Asha Verma", "9811100011").register(a.code)   # NDRF team lead
    ravi = PhoneSim(c, "Ravi Kumar", "9811100012").register(a.code)
    meera = PhoneSim(c, "Meera Das", "9811100013").register(a.code)
    imran = PhoneSim(c, "Imran Sheikh", "9811100014").register(a.code)
    vikram = PhoneSim(c, "Vikram Rao", "9811100015").register(a.code)  # will send a threatening message

    c.post(f"/admin/users/{asha.uid}/tier", json={"tier": 2}, headers=admin).raise_for_status()
    asha.renew()
    now = int(time.time())

    # SOS signals relayed by other phones (Asha acts as the gateway for the others)
    sos = [
        (ravi, "preset:ndrf", {"text": "Landslide on the road. 3 people trapped, one injured", "loc": {"lat": 30.5550, "lon": 79.5650}, "bat": 34, "cc": ["tel:+919999911111"]}),
        (meera, "preset:ndrf", {"text": "Boat engine failed, drifting", "loc": {"lat": 11.6234, "lon": 92.7265}, "bat": 61}),
    ]
    for phone, to, body in sos:
        env = phone.envelope("sos", to, body, ts=now - 400)
        phone.audit("out", phone.uid, to, "sos", env, ts=now - 400)
        asha.upload([env])
    for phone, st, note, lat, lon in [(imran, "safe", "At the school shelter", 30.5601, 79.5702), (meera, "injured", "", 11.6250, 92.7301)]:
        env = phone.envelope("status", "room:community", {"s": st, "note": note, "loc": {"lat": lat, "lon": lon}}, ts=now - 200)
        phone.audit("out", phone.uid, "room:community", "status", env, ts=now - 200)
        asha.upload([env])
    off = asha.envelope("alert", "room:community", {"text": "Road closed at km 14, use the river route", "sev": "warning"}, ts=now - 100)
    asha.audit("out", asha.uid, "room:community", "alert", off, ts=now - 100)
    asha.upload([off])

    # Some everyday traffic for the activity records, then upload every phone's log
    for i, (x, y) in enumerate([(ravi, meera), (meera, ravi), (imran, asha), (asha, ravi)]):
        e = x.envelope("chat", "room:community", f"hello {i}", ts=now - 300 + i)
        x.audit("out", x.uid, "room:community", "chat", e, ts=now - 300 + i)
        y.audit("in", x.uid, "room:community", "chat", e, ts=now - 300 + i)
    # Imran's phone log was edited after the fact: the server will flag the broken chain.
    if len(imran.log) > 1:
        imran.log[0]["recipient"] = "edited-later"
    for p in (asha, ravi, meera, imran):
        p.upload_audit()

    # A threatening private message, reported by the person who received it (and revealed with their key)
    body, key = vikram.seal(meera.box_pub, "I know where your camp is. Leave tonight.")
    env = vikram.envelope("chat", f"uid:{meera.uid}", body, ts=now - 60)
    meera.audit("in", vikram.uid, f"uid:{meera.uid}", "chat", env, ts=now - 60)
    meera.upload_audit()
    r = c.post("/reports", json={"envelope": env, "key": key, "reason": "Threat"}, headers=meera.h())
    r.raise_for_status()

    c.post("/admin/alerts", json={"title": "Cyclone warning", "body": "Move to the nearest shelter before 6 pm. Keep phones charged.",
                                  "area": "Odisha coast", "severity": "critical", "hours": 24}, headers=admin).raise_for_status()
    print("Seeded. Sign in to the dashboard with the admin login. Asha Verma is an Official; Imran's activity chain is broken on purpose.")


if __name__ == "__main__":
    main()
