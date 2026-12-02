"""Endpoints used by phones."""
import json
import secrets
import time
from datetime import timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from . import config, services
from .db import (Alert, AuditEntry, Device, Inbox, OtpRequest, Report, User, get_db, now)
from .security import (SERVER_PUB_B64, b64d, check_pubkey, decrypt_bytes, device_id_for, issue_cert, make_token,
                       phone_hash, phone_mask, photo_data_url, read_token, sha256_hex, sign_server, verify_envelope)

router = APIRouter()


# ---------- device auth ----------
class DeviceCtx:
    def __init__(self, user: User, device: Device):
        self.user, self.device = user, device


def device_auth(authorization: Optional[str] = Header(None), db: Session = Depends(get_db)) -> DeviceCtx:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Sign in again")
    data = read_token(authorization[7:], "device")
    if not data:
        raise HTTPException(401, "Session expired. Sign in again")
    user, device = db.get(User, data["sub"]), db.get(Device, data.get("dev", ""))
    if not user or not device or user.status != "active" or device.status != "active":
        raise HTTPException(403, "This account or device has been suspended")
    device.last_seen = now()
    db.commit()
    return DeviceCtx(user, device)


# ---------- public info ----------
@router.get("/api/info")
def info():
    return {"name": "BlueChat server", "version": "0.1.0", "server_pub": SERVER_PUB_B64, "now": int(time.time()),
            "presets": config.PRESETS, "mock_otp": config.MOCK_OTP}


@router.get("/revocations")
def revocations(db: Session = Depends(get_db)):
    """Signed list so phones can trust it even when it is passed around offline."""
    return sign_server(services.revocation_snapshot(db))


@router.get("/alerts")
def official_alerts(db: Session = Depends(get_db)):
    rows = db.query(Alert).filter(Alert.expires_at > now()).order_by(Alert.created_at.desc()).limit(20).all()
    return {"alerts": [json.loads(a.signed_json) for a in rows]}


# ---------- OTP login (mocked) ----------
class OtpRequestBody(BaseModel):
    phone: str = Field(min_length=6, max_length=20)


@router.post("/auth/request-otp")
def request_otp(body: OtpRequestBody, db: Session = Depends(get_db)):
    try:
        ph = phone_hash(body.phone)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    recent = db.query(OtpRequest).filter(OtpRequest.phone_hash == ph,
                                         OtpRequest.created_at > now() - timedelta(hours=1)).count()
    if recent >= config.OTP_MAX_REQUESTS_PER_HOUR:
        raise HTTPException(429, "Too many codes requested. Try again in an hour")
    code = config.MOCK_OTP_CODE if config.MOCK_OTP else f"{secrets.randbelow(10**6):06d}"
    db.add(OtpRequest(phone_hash=ph, code_hash=sha256_hex(code + ph),
                      expires_at=now() + timedelta(seconds=config.OTP_TTL_SECONDS)))
    db.commit()
    if config.MOCK_OTP:
        print(f"[mock otp] code for {phone_mask(body.phone)} is {code}")
        return {"ok": True, "demo": True, "hint": f"Demo mode: the code is {code}" if config.SHOW_OTP_HINT else None}
    raise HTTPException(501, "No SMS provider configured. Plug one in at routes_public.request_otp")


class VerifyBody(BaseModel):
    phone: str
    code: str = Field(min_length=4, max_length=8)
    name: str = Field(min_length=1, max_length=60)
    sign_pub: str
    box_pub: str
    device_label: str = Field(default="", max_length=60)


def _session_for(db: Session, user: User, device: Device) -> dict:
    return {"token": make_token("device", user.uid, config.DEVICE_TOKEN_DAYS * 86400, dev=device.id),
            "cert": issue_cert(user.uid, device.id, user.name, user.tier, device.sign_pub, device.box_pub),
            "user": {"uid": user.uid, "name": user.name, "tier": user.tier},
            "device_id": device.id, "server_pub": SERVER_PUB_B64}


@router.post("/auth/verify-otp")
def verify_otp(body: VerifyBody, db: Session = Depends(get_db)):
    try:
        ph = phone_hash(body.phone)
        check_pubkey(body.sign_pub)
        check_pubkey(body.box_pub)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    otp = (db.query(OtpRequest).filter(OtpRequest.phone_hash == ph, OtpRequest.expires_at > now())
           .order_by(OtpRequest.id.desc()).first())
    if not otp or otp.attempts >= config.OTP_MAX_ATTEMPTS:
        raise HTTPException(400, "Request a new code")
    otp.attempts += 1
    if otp.code_hash != sha256_hex(body.code + ph):
        db.commit()
        raise HTTPException(400, "That code is not right")
    db.delete(otp)

    user = db.query(User).filter(User.phone_hash == ph).first()
    if user is None:
        user = User(uid="u_" + secrets.token_hex(5), phone_hash=ph, phone_mask=phone_mask(body.phone),
                    name=body.name.strip(), tier=1)
        db.add(user)
    elif user.status != "active":
        db.commit()
        raise HTTPException(403, "This account has been suspended")
    else:
        user.name = body.name.strip() or user.name

    did = device_id_for(body.sign_pub)
    device = db.get(Device, did)
    if device is None:
        device = Device(id=did, uid=user.uid, sign_pub=body.sign_pub, box_pub=body.box_pub,
                        label=body.device_label)
        db.add(device)
    elif device.uid != user.uid or device.status != "active":
        db.commit()
        raise HTTPException(403, "This device cannot be used")
    db.commit()
    return _session_for(db, user, device)


@router.post("/certs/renew")
def renew(ctx: DeviceCtx = Depends(device_auth), db: Session = Depends(get_db)):
    return _session_for(db, ctx.user, ctx.device)


# ---------- gateway: any phone with internet uploads what it carries ----------
class UploadBody(BaseModel):
    items: List[dict] = Field(max_length=50)


@router.post("/gateway/upload")
def gateway_upload(body: UploadBody, ctx: DeviceCtx = Depends(device_auth), db: Session = Depends(get_db)):
    return {"results": [services.process_item(db, env) for env in body.items]}


INBOX_FETCHED_KEEP_HOURS = 1   # a delivered sealed message is removed from the server after an hour
INBOX_UNFETCHED_KEEP_DAYS = 7  # one nobody collects is removed after a week


@router.get("/inbox")
def inbox(ctx: DeviceCtx = Depends(device_auth), db: Session = Depends(get_db)):
    """Sealed messages waiting for this person. The server only ever holds ciphertext and deletes it soon after delivery."""
    db.query(Inbox).filter(or_(
        and_(Inbox.fetched.is_(True), Inbox.created_at < now() - timedelta(hours=INBOX_FETCHED_KEEP_HOURS)),
        Inbox.created_at < now() - timedelta(days=INBOX_UNFETCHED_KEEP_DAYS),
    )).delete(synchronize_session=False)
    db.commit()
    rows = db.query(Inbox).filter(Inbox.to_uid == ctx.user.uid, Inbox.fetched.is_(False)).limit(100).all()
    items = [json.loads(r.envelope_json) for r in rows]
    for r in rows:
        r.fetched = True
    db.commit()
    return {"items": items}


# ---------- audit log sync ----------
class AuditBody(BaseModel):
    entries: List[dict] = Field(max_length=500)


@router.post("/audit/upload")
def audit_upload(body: AuditBody, ctx: DeviceCtx = Depends(device_auth), db: Session = Depends(get_db)):
    return services.ingest_audit(db, ctx.device, body.entries)


# ---------- reports ----------
class ReportBody(BaseModel):
    envelope: dict
    key: Optional[str] = None  # per-message key, only if the reporter chooses to reveal the text
    reason: str = Field(default="", max_length=200)


@router.post("/reports")
def create_report(body: ReportBody, ctx: DeviceCtx = Depends(device_auth), db: Session = Depends(get_db)):
    sig_ok = cert_ok = False
    cert, payload = {}, {}
    try:
        cert, payload = verify_envelope(body.envelope, allow_expired=True)
        sig_ok = cert_ok = True
    except ValueError as exc:
        raise HTTPException(400, f"That message could not be verified: {exc}")
    plaintext = None
    msg_body = payload.get("b")
    is_photo = isinstance(msg_body, dict) and msg_body.get("k") == "img"
    if isinstance(msg_body, dict) and msg_body.get("enc"):
        if body.key:
            try:
                raw = decrypt_bytes(msg_body, body.key)
            except ValueError as exc:
                raise HTTPException(400, str(exc))
            plaintext = photo_data_url(raw) if is_photo else raw.decode("utf-8", errors="replace")
    elif is_photo and isinstance(msg_body.get("img"), str):
        try:
            plaintext = photo_data_url(b64d(msg_body["img"]))
        except ValueError:
            plaintext = "[not a valid photo]"
    elif isinstance(msg_body, str):
        plaintext = msg_body
    elif isinstance(msg_body, dict):
        plaintext = json.dumps(msg_body, ensure_ascii=False)[:1000]
    msg_hash = sha256_hex(body.envelope["p"])
    matched = db.query(AuditEntry).filter(AuditEntry.msg_hash == msg_hash).first() is not None
    rep = Report(reporter_uid=ctx.user.uid, accused_uid=cert["uid"], accused_name=cert["name"],
                 msg_id=str(payload.get("id", ""))[:64], msg_hash=msg_hash, kind=str(payload.get("t", "chat"))[:16],
                 envelope_json=json.dumps(body.envelope), reason=body.reason, plaintext=plaintext,
                 sig_ok=sig_ok, cert_ok=cert_ok, log_match="match" if matched else "no_entry")
    db.add(rep)
    db.commit()
    return {"id": rep.id, "sig_ok": sig_ok, "log_match": rep.log_match}
