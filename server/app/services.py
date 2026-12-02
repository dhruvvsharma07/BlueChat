"""Business rules shared by the public and admin routes."""
import json
import time
from datetime import timedelta
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import config
from .db import (AdminLog, AuditEntry, Delivery, Device, Event, Inbox, Processed, User, now)
from .security import (GENESIS, entry_hash, sha256_hex, sign_server, verify_envelope)


MAX_INT = 2_147_483_647


def preset_label(preset_id: str) -> Optional[str]:
    for p in config.PRESETS:
        if p["id"] == preset_id:
            return p["label"]
    return None


def revocation_snapshot(db: Session) -> dict:
    uids = [u.uid for u in db.query(User).filter(User.status == "suspended")]
    dids = [d.id for d in db.query(Device).filter(Device.status == "revoked")]
    return {"ts": int(time.time()), "uids": sorted(uids), "dids": sorted(dids)}


def is_revoked(db: Session, cert: dict) -> bool:
    user = db.get(User, cert["uid"])
    dev = db.get(Device, cert.get("did", ""))
    return bool(user is None or user.status != "active" or (dev is not None and dev.status != "active"))


def receipt(msg_id: str, status: str) -> dict:
    return sign_server({"id": msg_id, "st": status, "ts": int(time.time())})


def log_admin(db: Session, admin: str, action: str, target: str = "", note: str = "") -> None:
    db.add(AdminLog(admin=admin, action=action, target=target[:80], note=note[:300]))
    db.commit()


def _loc(body) -> tuple:
    loc = body.get("loc") if isinstance(body, dict) else None
    if isinstance(loc, dict):
        try:
            return float(loc["lat"]), float(loc["lon"])
        except (KeyError, TypeError, ValueError):
            pass
    return None, None


def process_item(db: Session, env: dict) -> dict:
    """Handle one envelope uploaded by a gateway phone. Idempotent per message id."""
    try:
        cert, p = verify_envelope(env)
    except ValueError as exc:
        return {"id": None, "status": "rejected", "reason": str(exc)}

    msg_id, kind, to = p.get("id"), p.get("t"), str(p.get("to", ""))
    if not isinstance(msg_id, str) or not 8 <= len(msg_id) <= 64:
        return {"id": None, "status": "rejected", "reason": "bad message id"}
    if len(to) > 80:
        return {"id": msg_id, "status": "rejected", "reason": "recipient is too long"}
    if is_revoked(db, cert):
        return {"id": msg_id, "status": "rejected", "reason": "sender is suspended or revoked"}

    done = db.get(Processed, msg_id)
    if done:
        return {"id": msg_id, "status": "duplicate", "receipt": receipt(msg_id, done.status)}

    body = p.get("b")
    try:
        ts = int(p.get("ts") or time.time())
    except (TypeError, ValueError):
        ts = int(time.time())
    if not 0 < ts <= MAX_INT:  # PostgreSQL integers are 32-bit; a phone clock must not be able to crash an insert
        ts = int(time.time())
    status = "uploaded"

    if kind in ("sos", "status", "alert"):
        if kind == "alert" and cert["tier"] < 2:
            return {"id": msg_id, "status": "rejected", "reason": "only verified officials can send alerts"}
        lat, lon = _loc(body)
        text = (body.get("text") or body.get("note") or "") if isinstance(body, dict) else str(body or "")
        detail = (body.get("s") or body.get("sev") or "") if isinstance(body, dict) else ""
        db.add(Event(msg_id=msg_id, type=kind, uid=cert["uid"], name=cert["name"], tier=cert["tier"],
                     lat=lat, lon=lon, text=str(text)[:500], detail=str(detail)[:40], ts=ts))
        targets = [to] if to.startswith(("preset:", "tel:")) else []
        if isinstance(body, dict):
            targets += [t for t in (body.get("cc") or []) if isinstance(t, str) and t.startswith("tel:")][:5]
        for t in targets:
            status = _deliver_external(db, msg_id, cert, kind, t, ts) or status
    elif kind == "chat":
        if to.startswith("uid:"):
            rcpt = db.get(User, to[4:])
            if rcpt is None or rcpt.status != "active":
                return {"id": msg_id, "status": "rejected", "reason": "unknown recipient"}
            db.add(Inbox(msg_id=msg_id, to_uid=rcpt.uid, envelope_json=json.dumps(env)))
        elif to.startswith(("preset:", "tel:")):
            status = _deliver_external(db, msg_id, cert, kind, to, ts) or "rejected"
            if status == "rejected":
                return {"id": msg_id, "status": "rejected", "reason": "unknown contact"}
        else:
            status = "ignored"  # nearby/room chat stays on the mesh
    else:
        return {"id": msg_id, "status": "rejected", "reason": "unknown message kind"}

    db.add(Processed(msg_id=msg_id, status=status))
    try:
        db.commit()
    except IntegrityError:  # the same message arrived twice at the same moment through two gateway phones
        db.rollback()
        done = db.get(Processed, msg_id)
        return {"id": msg_id, "status": "duplicate", "receipt": receipt(msg_id, done.status if done else status)}
    return {"id": msg_id, "status": status, "receipt": receipt(msg_id, status)}


def _deliver_external(db: Session, msg_id: str, cert: dict, kind: str, to: str, ts: int) -> Optional[str]:
    if to.startswith("preset:"):
        label = preset_label(to[7:])
        if label is None:
            return None
        channel = "preset-mock"
    else:
        label, channel = "", "sms-mock"
    db.add(Delivery(msg_id=msg_id, sender_uid=cert["uid"], sender_name=cert["name"], channel=channel,
                    to_ref=to, label=label, kind=kind, status="delivered", ts=ts))
    return "delivered"


def ingest_audit(db: Session, device: Device, entries: list) -> dict:
    """Store a device's hash-chained log, checking that the chain is unbroken."""
    last = (db.query(AuditEntry).filter(AuditEntry.device_id == device.id)
            .order_by(AuditEntry.seq.desc()).first())
    last_seq = last.seq if last else 0
    last_hash = last.entry_hash if last else GENESIS
    accepted, all_ok = 0, True
    for e in sorted(entries, key=lambda x: int(x.get("seq", 0))):
        try:
            seq, ts = int(e["seq"]), int(e["ts"])
            fields = [str(e[k]) for k in ("dir", "sender", "recipient", "kind", "msg_hash", "prev_hash", "entry_hash")]
        except (KeyError, TypeError, ValueError):
            all_ok = False
            continue
        if not (0 < seq <= MAX_INT and 0 <= ts <= MAX_INT):
            all_ok = False
            continue
        if seq <= last_seq:
            continue  # already stored
        d, sender, recipient, kind, msg_hash, prev, eh = fields
        ok = (seq == last_seq + 1 and prev == last_hash
              and eh == entry_hash(prev, seq, ts, d, sender, recipient, kind, msg_hash))
        all_ok = all_ok and ok
        db.add(AuditEntry(device_id=device.id, uid=device.uid, seq=seq, ts=ts, dir=d[:4], sender=sender[:32],
                          recipient=recipient[:80], kind=kind[:16], msg_hash=msg_hash, prev_hash=prev,
                          entry_hash=eh, chain_ok=ok))
        last_seq, last_hash, accepted = seq, eh, accepted + 1
    db.commit()
    return {"accepted": accepted, "last_seq": last_seq, "chain_ok": all_ok}


def verify_chain(db: Session, device_id: str) -> dict:
    rows = db.query(AuditEntry).filter(AuditEntry.device_id == device_id).order_by(AuditEntry.seq).all()
    prev, expected, broken = GENESIS, 1, []
    for r in rows:
        good = (r.seq == expected and r.prev_hash == prev
                and r.entry_hash == entry_hash(r.prev_hash, r.seq, r.ts, r.dir, r.sender, r.recipient,
                                               r.kind, r.msg_hash))
        if not good:
            broken.append(r.seq)
        prev, expected = r.entry_hash, r.seq + 1
    return {"device_id": device_id, "entries": len(rows), "ok": not broken, "broken_at": broken[:10]}


def expires_in(hours: int):
    return now() + timedelta(hours=hours)


__all__ = ["process_item", "ingest_audit", "verify_chain", "revocation_snapshot", "receipt", "log_admin",
           "is_revoked", "expires_in", "sha256_hex"]
