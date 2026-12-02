"""Endpoints used by the admin dashboard."""
import json
import secrets
import time
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from . import config, services
from .db import (AdminLog, Alert, AuditEntry, Delivery, Device, Event, Report, User, get_db, now)
from .security import (check_admin, decrypt_body, make_token, read_token, sha256_hex, sign_server,
                       verify_envelope)

router = APIRouter(prefix="/admin")


def admin_auth(authorization: Optional[str] = Header(None)) -> str:
    data = read_token(authorization[7:], "admin") if authorization and authorization.lower().startswith("bearer ") else None
    if not data:
        raise HTTPException(401, "Sign in as an admin")
    return data["sub"]


def _iso(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat() + "Z" if dt else None


class LoginBody(BaseModel):
    username: str
    password: str


_login_fails: dict = {}
LOGIN_WINDOW_SECONDS, LOGIN_MAX_FAILS = 300, 5


@router.post("/login")
def login(body: LoginBody, request: Request):
    """Five wrong passwords in five minutes from one address blocks further tries for a while."""
    ip = request.client.host if request.client else "unknown"
    now_s = time.time()
    recent = [t for t in _login_fails.get(ip, []) if now_s - t < LOGIN_WINDOW_SECONDS]
    if len(recent) >= LOGIN_MAX_FAILS:
        raise HTTPException(429, "Too many wrong passwords. Wait a few minutes and try again")
    if not check_admin(body.username, body.password):
        _login_fails[ip] = recent + [now_s]
        raise HTTPException(401, "Wrong username or password")
    _login_fails.pop(ip, None)
    return {"token": make_token("admin", body.username, config.ADMIN_TOKEN_HOURS * 3600), "admin": body.username}


@router.get("/stats")
def stats(admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    return {
        "users": db.query(User).count(),
        "officials": db.query(User).filter(User.tier >= 2).count(),
        "suspended": db.query(User).filter(User.status == "suspended").count(),
        "devices": db.query(Device).filter(Device.status == "active").count(),
        "open_reports": db.query(Report).filter(Report.status == "open").count(),
        "open_sos": db.query(Event).filter(Event.type == "sos", Event.state != "resolved").count(),
        "deliveries": db.query(Delivery).count(),
        "audit_entries": db.query(AuditEntry).count(),
        "broken_chains": db.query(func.count(func.distinct(AuditEntry.device_id)))
                           .filter(AuditEntry.chain_ok.is_(False)).scalar(),
    }


# ---------- users & devices ----------
def _user_json(u: User, db: Session) -> dict:
    devs = db.query(Device).filter(Device.uid == u.uid).all()
    return {"uid": u.uid, "name": u.name, "phone": u.phone_mask, "tier": u.tier, "status": u.status,
            "created_at": _iso(u.created_at),
            "devices": [{"id": d.id, "label": d.label, "status": d.status, "last_seen": _iso(d.last_seen)} for d in devs]}


@router.get("/users")
def users(q: str = "", admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    query = db.query(User).order_by(User.created_at.desc())
    if q:
        like = f"%{q}%"
        query = query.filter((User.name.ilike(like)) | (User.uid.ilike(like)) | (User.phone_mask.ilike(like)))
    return {"users": [_user_json(u, db) for u in query.limit(300)]}


class TierBody(BaseModel):
    tier: int = Field(ge=1, le=2)


@router.post("/users/{uid}/tier")
def set_tier(uid: str, body: TierBody, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    user = db.get(User, uid)
    if not user:
        raise HTTPException(404, "No such user")
    user.tier = body.tier
    db.commit()
    services.log_admin(db, admin, "set_tier", uid, f"tier={body.tier}")
    return _user_json(user, db)


class StatusBody(BaseModel):
    status: str = Field(pattern="^(active|suspended)$")
    note: str = ""


@router.post("/users/{uid}/status")
def set_status(uid: str, body: StatusBody, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    user = db.get(User, uid)
    if not user:
        raise HTTPException(404, "No such user")
    user.status = body.status
    if body.status == "suspended":
        for d in db.query(Device).filter(Device.uid == uid):
            d.status = "revoked"
    db.commit()
    services.log_admin(db, admin, f"user_{body.status}", uid, body.note)
    return _user_json(user, db)


@router.post("/devices/{device_id}/revoke")
def revoke_device(device_id: str, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    dev = db.get(Device, device_id)
    if not dev:
        raise HTTPException(404, "No such device")
    dev.status = "revoked"
    db.commit()
    services.log_admin(db, admin, "revoke_device", device_id)
    return {"ok": True}


# ---------- reports ----------
def _report_json(r: Report, full: bool = False) -> dict:
    out = {"id": r.id, "reporter_uid": r.reporter_uid, "accused_uid": r.accused_uid, "accused_name": r.accused_name,
           "msg_id": r.msg_id, "kind": r.kind, "reason": r.reason, "sig_ok": r.sig_ok, "cert_ok": r.cert_ok,
           "log_match": r.log_match, "status": r.status, "note": r.note, "created_at": _iso(r.created_at),
           "has_plaintext": r.plaintext is not None,
           "is_image": bool(r.plaintext and r.plaintext.startswith("data:image/jpeg;base64,"))}
    if full:
        out.update(plaintext=r.plaintext, msg_hash=r.msg_hash, decided_at=_iso(r.decided_at))
    return out


@router.get("/reports")
def reports(status: str = "", admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    q = db.query(Report).order_by(Report.created_at.desc())
    if status:
        q = q.filter(Report.status == status)
    return {"reports": [_report_json(r) for r in q.limit(200)]}


@router.get("/reports/{rid}")
def report_detail(rid: int, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    r = db.get(Report, rid)
    if not r:
        raise HTTPException(404, "No such report")
    services.log_admin(db, admin, "view_report", str(rid))  # reading evidence is itself logged
    return _report_json(r, full=True)


@router.post("/reports/{rid}/image-opened")
def image_opened(rid: int, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    """Photos stay blurred in the dashboard. Choosing to open one is written to the admin log."""
    if not db.get(Report, rid):
        raise HTTPException(404, "No such report")
    services.log_admin(db, admin, "open_report_photo", str(rid))
    return {"ok": True}


@router.post("/reports/{rid}/verify")
def reverify(rid: int, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    r = db.get(Report, rid)
    if not r:
        raise HTTPException(404, "No such report")
    env = json.loads(r.envelope_json)
    try:
        verify_envelope(env, allow_expired=True)
        r.sig_ok = r.cert_ok = True
    except ValueError:
        r.sig_ok = r.cert_ok = False
    r.log_match = "match" if db.query(AuditEntry).filter(AuditEntry.msg_hash == sha256_hex(env["p"])).first() else "no_entry"
    db.commit()
    return _report_json(r, full=True)


class ActionBody(BaseModel):
    action: str = Field(pattern="^(suspend|dismiss)$")
    note: str = Field(default="", max_length=300)


@router.post("/reports/{rid}/action")
def report_action(rid: int, body: ActionBody, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    r = db.get(Report, rid)
    if not r:
        raise HTTPException(404, "No such report")
    if body.action == "suspend":
        if not (r.sig_ok and r.cert_ok):
            raise HTTPException(400, "Only verified reports can lead to a suspension")
        set_status(r.accused_uid, StatusBody(status="suspended", note=f"report #{rid}"), admin, db)
        r.status = "suspended"
    else:
        r.status = "dismissed"
    r.note, r.decided_at = body.note, now()
    db.commit()
    services.log_admin(db, admin, f"report_{body.action}", str(rid), body.note)
    return _report_json(r, full=True)


# ---------- audit ----------
@router.get("/audit")
def audit(uid: str = "", device: str = "", limit: int = 200, admin: str = Depends(admin_auth),
          db: Session = Depends(get_db)):
    q = db.query(AuditEntry).order_by(AuditEntry.id.desc())
    if uid:
        q = q.filter(AuditEntry.uid == uid)
        services.log_admin(db, admin, "view_audit", uid)  # user-level lookups are logged
    if device:
        q = q.filter(AuditEntry.device_id == device)
    rows = q.limit(min(limit, 1000)).all()
    return {"entries": [{"id": e.id, "device_id": e.device_id, "uid": e.uid, "seq": e.seq, "ts": e.ts, "dir": e.dir,
                         "sender": e.sender, "recipient": e.recipient, "kind": e.kind, "msg_hash": e.msg_hash,
                         "entry_hash": e.entry_hash, "chain_ok": e.chain_ok} for e in rows]}


@router.get("/audit/verify")
def audit_verify(admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    ids = [r[0] for r in db.query(AuditEntry.device_id).distinct()]
    return {"devices": [services.verify_chain(db, d) for d in ids]}


# ---------- SOS & check-ins ----------
@router.get("/events")
def events(type: str = "", admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    q = db.query(Event).order_by(Event.received_at.desc())
    if type:
        q = q.filter(Event.type == type)
    return {"events": [{"id": e.id, "type": e.type, "uid": e.uid, "name": e.name, "tier": e.tier, "lat": e.lat,
                        "lon": e.lon, "text": e.text, "detail": e.detail, "state": e.state, "ts": e.ts,
                        "received_at": _iso(e.received_at)} for e in q.limit(300)]}


class EventState(BaseModel):
    state: str = Field(pattern="^(new|acknowledged|resolved)$")


@router.post("/events/{eid}/state")
def event_state(eid: int, body: EventState, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    e = db.get(Event, eid)
    if not e:
        raise HTTPException(404, "No such event")
    e.state = body.state
    db.commit()
    services.log_admin(db, admin, "event_state", str(eid), body.state)
    return {"ok": True}


@router.get("/deliveries")
def deliveries(admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    rows = db.query(Delivery).order_by(Delivery.created_at.desc()).limit(200).all()
    return {"deliveries": [{"id": d.id, "sender_name": d.sender_name, "sender_uid": d.sender_uid, "channel": d.channel,
                            "to": d.to_ref, "label": d.label, "kind": d.kind, "status": d.status, "ts": d.ts,
                            "created_at": _iso(d.created_at)} for d in rows]}


# ---------- official alerts ----------
class AlertBody(BaseModel):
    title: str = Field(min_length=3, max_length=120)
    body: str = Field(min_length=3, max_length=600)
    area: str = Field(default="", max_length=120)
    severity: str = Field(default="info", pattern="^(info|warning|critical)$")
    hours: int = Field(default=24, ge=1, le=240)


@router.get("/alerts")
def list_alerts(admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    rows = db.query(Alert).order_by(Alert.created_at.desc()).limit(50).all()
    return {"alerts": [{"id": a.id, "title": a.title, "body": a.body, "area": a.area, "severity": a.severity,
                        "created_by": a.created_by, "created_at": _iso(a.created_at),
                        "expires_at": _iso(a.expires_at), "active": a.expires_at > now()} for a in rows]}


@router.post("/alerts")
def create_alert(body: AlertBody, admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    aid = "al_" + secrets.token_hex(6)
    exp = services.expires_in(body.hours)
    signed = sign_server({"id": aid, "title": body.title, "body": body.body, "area": body.area,
                          "sev": body.severity, "ts": int(time.time()), "exp": int(time.time()) + body.hours * 3600})
    db.add(Alert(id=aid, title=body.title, body=body.body, area=body.area, severity=body.severity,
                 created_by=admin, expires_at=exp, signed_json=json.dumps(signed)))
    db.commit()
    services.log_admin(db, admin, "create_alert", aid, body.title)
    return {"id": aid}


@router.get("/log")
def admin_log(admin: str = Depends(admin_auth), db: Session = Depends(get_db)):
    rows = db.query(AdminLog).order_by(AdminLog.id.desc()).limit(200).all()
    return {"log": [{"id": r.id, "admin": r.admin, "action": r.action, "target": r.target, "note": r.note,
                     "created_at": _iso(r.created_at)} for r in rows]}
