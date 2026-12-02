import importlib
import json
import os
import sys
import tempfile

import pytest

# Use a throwaway database for every test run.
os.environ["BLUECHAT_DATA_DIR"] = tempfile.mkdtemp()
os.environ["ADMIN_PASSWORD"] = "test-admin-pass"
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.security import SERVER_PUB_B64, sha256_hex  # noqa: E402
from tools.phone_sim import PhoneSim  # noqa: E402

client = TestClient(app)


def admin_headers():
    r = client.post("/admin/login", json={"username": "admin", "password": "test-admin-pass"})
    assert r.status_code == 200
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture(scope="module")
def phones():
    return (PhoneSim(client, "Asha", "9876500001").register(),
            PhoneSim(client, "Ravi", "9876500002").register(),
            PhoneSim(client, "Meera", "9876500003").register())


def test_info_and_otp_rules():
    info = client.get("/api/info").json()
    assert info["server_pub"] == SERVER_PUB_B64 and info["presets"]
    assert client.post("/auth/request-otp", json={"phone": "12"}).status_code in (400, 422)
    client.post("/auth/request-otp", json={"phone": "9000000099"})
    bad = client.post("/auth/verify-otp", json={"phone": "9000000099", "code": "000000", "name": "X",
                                                "sign_pub": PhoneSim(client, "x", "9000000099").sign_pub,
                                                "box_pub": PhoneSim(client, "x", "9000000099").box_pub})
    assert bad.status_code == 400


def test_admin_routes_need_login():
    assert client.get("/admin/users").status_code == 401
    assert client.get("/admin/stats", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_sos_via_relay_gateway_and_receipt(phones):
    asha, ravi, _ = phones
    body = {"text": "Trapped under rubble", "loc": {"lat": 11.62, "lon": 92.72}, "bat": 41, "cc": ["tel:+919999900000"]}
    env = asha.envelope("sos", "preset:ndrf", body)
    res = ravi.upload([env])[0]  # Ravi is the gateway phone, Asha has no internet
    assert res["status"] == "delivered" and res["receipt"]
    assert ravi.upload([env])[0]["status"] == "duplicate"
    events = client.get("/admin/events", headers=admin_headers()).json()["events"]
    assert any(e["name"] == "Asha" and e["lat"] == 11.62 for e in events)
    deliveries = client.get("/admin/deliveries", headers=admin_headers()).json()["deliveries"]
    assert {d["to"] for d in deliveries} >= {"preset:ndrf", "tel:+919999900000"}


def test_tampered_or_forged_envelope_is_rejected(phones):
    asha, ravi, _ = phones
    env = asha.envelope("sos", "preset:ndrf", {"text": "help"})
    forged = dict(env, p=env["p"].replace("help", "all clear"))
    assert ravi.upload([forged])[0]["status"] == "rejected"
    other = ravi.envelope("sos", "preset:ndrf", {"text": "x"})
    swapped = dict(other, c=env["c"])  # Asha's certificate on Ravi's message
    assert ravi.upload([swapped])[0]["status"] == "rejected"


def test_only_officials_can_send_alerts(phones):
    asha, ravi, _ = phones
    assert ravi.upload([asha.envelope("alert", "*", {"text": "Evacuate", "sev": "critical"})])[0]["status"] == "rejected"
    uid = asha.uid
    r = client.post(f"/admin/users/{uid}/tier", json={"tier": 2}, headers=admin_headers())
    assert r.status_code == 200 and r.json()["tier"] == 2
    asha.renew()  # the tier lives in the certificate, so the phone must refresh it
    res = ravi.upload([asha.envelope("alert", "*", {"text": "Evacuate", "sev": "critical"})])[0]
    assert res["status"] in ("uploaded", "delivered")


def test_sealed_chat_goes_through_inbox_and_server_cannot_read_it(phones):
    asha, ravi, meera = phones
    body, _key = asha.seal(meera.box_pub, "Meet at the school")
    env = asha.envelope("chat", f"uid:{meera.uid}", body)
    assert ravi.upload([env])[0]["status"] == "uploaded"
    items = client.get("/inbox", headers=meera.h()).json()["items"]
    assert len(items) == 1
    got = json.loads(items[0]["p"])["b"]
    assert meera.unseal(asha.box_pub, got) == "Meet at the school"
    assert "school" not in items[0]["p"]
    assert client.get("/inbox", headers=meera.h()).json()["items"] == []


def test_audit_chain_ok_and_tamper_detected(phones):
    asha, ravi, _ = phones
    for i in range(3):
        env = ravi.envelope("chat", "*", f"hello {i}")
        ravi.audit("out", ravi.uid, "*", "chat", env)
    assert ravi.upload_audit()["chain_ok"] is True
    # Meera's log is edited after the fact: the chain must break.
    meera = phones[2]
    for i in range(3):
        meera.audit("in", asha.uid, meera.uid, "chat", meera.envelope("chat", "*", f"m{i}"))
    meera.log[1]["recipient"] = "someone-else"
    assert meera.upload_audit()["chain_ok"] is False
    verify = client.get("/admin/audit/verify", headers=admin_headers()).json()["devices"]
    by_id = {d["device_id"]: d for d in verify}
    assert by_id[ravi.client and __import__("app.security", fromlist=["x"]).device_id_for(ravi.sign_pub)]["ok"] is True
    assert by_id[__import__("app.security", fromlist=["x"]).device_id_for(meera.sign_pub)]["ok"] is False


def test_report_with_key_verifies_matches_log_and_leads_to_suspension():
    abuser = PhoneSim(client, "Troll", "9876500010").register()
    victim = PhoneSim(client, "Victim", "9876500011").register()
    body, key = abuser.seal(victim.box_pub, "I know where you live")
    env = abuser.envelope("chat", f"uid:{victim.uid}", body)
    victim.audit("in", abuser.uid, victim.uid, "chat", env)
    victim.upload_audit()
    r = client.post("/reports", json={"envelope": env, "key": key, "reason": "threat"}, headers=victim.h())
    assert r.status_code == 200 and r.json()["sig_ok"] and r.json()["log_match"] == "match"
    rid = r.json()["id"]
    admin = admin_headers()
    detail = client.get(f"/admin/reports/{rid}", headers=admin).json()
    assert detail["plaintext"] == "I know where you live" and detail["accused_name"] == "Troll"
    # A wrong key must not reveal anything.
    bad = client.post("/reports", json={"envelope": env, "key": "AAAA" * 11, "reason": "x"}, headers=victim.h())
    assert bad.status_code == 400
    done = client.post(f"/admin/reports/{rid}/action", json={"action": "suspend", "note": "threat"}, headers=admin)
    assert done.status_code == 200 and done.json()["status"] == "suspended"
    rev = client.get("/revocations").json()
    assert abuser.uid in json.loads(rev["p"])["uids"]
    # The suspended account can no longer use the gateway or sign in.
    assert client.post("/gateway/upload", json={"items": []}, headers=abuser.h()).status_code == 403
    again = client.post("/auth/request-otp", json={"phone": abuser.phone})
    assert client.post("/auth/verify-otp", json={"phone": abuser.phone, "code": "123456", "name": "Troll",
                                                 "sign_pub": abuser.sign_pub, "box_pub": abuser.box_pub}).status_code == 403
    # Reading evidence and acting on it are both in the admin log.
    actions = [x["action"] for x in client.get("/admin/log", headers=admin).json()["log"]]
    assert "view_report" in actions and "report_suspend" in actions


def test_official_alert_is_signed_for_offline_checking():
    admin = admin_headers()
    assert client.post("/admin/alerts", json={"title": "Cyclone warning", "body": "Move to shelters", "area": "Odisha coast",
                                              "severity": "critical", "hours": 12}, headers=admin).status_code == 200
    a = client.get("/alerts").json()["alerts"][0]
    assert json.loads(a["p"])["title"] == "Cyclone warning" and a["s"]


def test_reported_photo_is_shown_only_if_it_is_really_a_jpeg_and_opening_it_is_logged():
    sender = PhoneSim(client, "Sender", "9876500020").register()
    victim = PhoneSim(client, "Receiver", "9876500021").register()
    jpeg = b"\xff\xd8\xff\xe0" + os.urandom(300)
    body, key = sender.seal_bytes(victim.box_pub, jpeg)
    env = sender.envelope("chat", f"uid:{victim.uid}", {"k": "img", **body})
    rid = client.post("/reports", json={"envelope": env, "key": key, "reason": "Explicit content"}, headers=victim.h()).json()["id"]
    admin = admin_headers()
    d = client.get(f"/admin/reports/{rid}", headers=admin).json()
    assert d["is_image"] and d["plaintext"].startswith("data:image/jpeg;base64,")

    # A "photo" that is really something else (e.g. SVG with script) is never turned into an image.
    body2, key2 = sender.seal_bytes(victim.box_pub, b"<svg><script>alert(1)</script></svg>")
    env2 = sender.envelope("chat", f"uid:{victim.uid}", {"k": "img", **body2})
    rid2 = client.post("/reports", json={"envelope": env2, "key": key2, "reason": "x"}, headers=victim.h()).json()["id"]
    d2 = client.get(f"/admin/reports/{rid2}", headers=admin).json()
    assert d2["plaintext"] == "[not a valid photo]" and not d2["is_image"]

    # Without the reporter's key the server cannot see the photo at all.
    rid3 = client.post("/reports", json={"envelope": env, "reason": "no key"}, headers=victim.h()).json()["id"]
    assert client.get(f"/admin/reports/{rid3}", headers=admin).json()["plaintext"] is None

    assert client.post(f"/admin/reports/{rid}/image-opened", headers=admin).status_code == 200
    assert "open_report_photo" in [x["action"] for x in client.get("/admin/log", headers=admin).json()["log"]]


def test_admin_login_locks_out_after_repeated_wrong_passwords():
    from app import routes_admin
    routes_admin._login_fails.clear()
    for _ in range(5):
        assert client.post("/admin/login", json={"username": "admin", "password": "wrong"}).status_code == 401
    assert client.post("/admin/login", json={"username": "admin", "password": "test-admin-pass"}).status_code == 429
    routes_admin._login_fails.clear()
    assert client.post("/admin/login", json={"username": "admin", "password": "test-admin-pass"}).status_code == 200


def test_oversized_fields_are_rejected_instead_of_crashing_a_strict_database(phones):
    asha, ravi, _ = phones
    long_to = "tel:+91" + "9" * 120
    assert ravi.upload([asha.envelope("chat", long_to, "hi")])[0]["status"] == "rejected"
    far_future = asha.envelope("sos", "preset:ndrf", {"text": "clock is wrong"}, ts=4_000_000_000)
    assert ravi.upload([far_future])[0]["status"] in ("delivered", "uploaded")  # clamped, not a 500


def test_database_url_from_hosting_providers_is_understood():
    import importlib
    from app import config
    old = os.environ.get("DATABASE_URL")
    try:
        os.environ["DATABASE_URL"] = "postgres://u:p@host:5432/db"
        assert importlib.reload(config).DATABASE_URL == "postgresql+psycopg://u:p@host:5432/db"
        os.environ["DATABASE_URL"] = "postgresql://u:p@host/db"
        assert importlib.reload(config).DATABASE_URL.startswith("postgresql+psycopg://")
    finally:
        if old is None: os.environ.pop("DATABASE_URL", None)
        else: os.environ["DATABASE_URL"] = old
        importlib.reload(config)


def test_server_does_not_keep_sealed_messages_after_delivery_or_forever():
    from datetime import timedelta
    from app.db import Inbox, SessionLocal, now
    a = PhoneSim(client, "Keeper", "9876500030").register()
    db = SessionLocal()
    try:
        db.add(Inbox(msg_id="delivered-old-1", to_uid=a.uid, envelope_json="{}", fetched=True, created_at=now() - timedelta(hours=2)))
        db.add(Inbox(msg_id="never-collected-1", to_uid=a.uid, envelope_json="{}", fetched=False, created_at=now() - timedelta(days=8)))
        db.add(Inbox(msg_id="waiting-fresh-01", to_uid=a.uid, envelope_json='{"p":"x","s":"y","c":"z"}', fetched=False, created_at=now()))
        db.commit()
    finally:
        db.close()
    client.get("/inbox", headers=a.h())
    db = SessionLocal()
    try:
        left = {r.msg_id for r in db.query(Inbox).filter(Inbox.to_uid == a.uid)}
    finally:
        db.close()
    assert left == {"waiting-fresh-01"}
