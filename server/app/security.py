"""Crypto and tokens.

Wire format (shared with the phone app, see docs/PROTOCOL.md):
  certificate = base64(payload_json) + "." + base64(server_signature_over_payload_json_bytes)
  envelope    = {"p": "<payload json string>", "s": "<sender signature over p's UTF-8 bytes>", "c": "<certificate>"}
Signing the exact payload string (instead of re-serialising JSON) avoids any JS/Python mismatch.
"""
import base64
import binascii
import hashlib
import hmac
import json
import secrets
import time
from typing import Optional

import jwt
from nacl.exceptions import BadSignatureError, CryptoError
from nacl.secret import SecretBox
from nacl.signing import SigningKey, VerifyKey

from . import config

_server_key = SigningKey(config.SERVER_SEED)
_server_verify = _server_key.verify_key
SERVER_PUB_B64 = base64.b64encode(bytes(_server_verify)).decode()


def b64e(b: bytes) -> str:
    return base64.b64encode(b).decode()


def b64d(s: str) -> bytes:
    try:
        return base64.b64decode(s, validate=True)
    except (binascii.Error, ValueError, TypeError) as exc:
        raise ValueError("bad base64") from exc


def sha256_hex(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def phone_digits(phone: str) -> str:
    digits = "".join(ch for ch in str(phone) if ch.isdigit())
    if len(digits) == 10:  # assume India if no country code was typed
        digits = "91" + digits
    if not 11 <= len(digits) <= 15:
        raise ValueError("Enter a valid phone number")
    return digits


def phone_hash(phone: str) -> str:
    return hmac.new(config.PHONE_PEPPER.encode(), phone_digits(phone).encode(), hashlib.sha256).hexdigest()


def phone_mask(phone: str) -> str:
    d = phone_digits(phone)
    return f"+{d[:-10]}••••••{d[-4:]}" if len(d) > 10 else f"••••••{d[-4:]}"


def device_id_for(sign_pub_b64: str) -> str:
    return hashlib.sha256(b64d(sign_pub_b64)).hexdigest()[:16]


def check_pubkey(b64: str) -> None:
    if len(b64d(b64)) != 32:
        raise ValueError("public keys must be 32 bytes")


# ---------- certificates ----------
def issue_cert(uid: str, did: str, name: str, tier: int, sp: str, bp: str) -> str:
    now = int(time.time())
    payload = {"v": 1, "uid": uid, "did": did, "name": name, "tier": tier, "sp": sp, "bp": bp,
               "iat": now, "exp": now + config.CERT_DAYS * 86400}
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True, ensure_ascii=False).encode("utf-8")
    sig = _server_key.sign(raw).signature
    return b64e(raw) + "." + b64e(sig)


def parse_cert(cert: str, allow_expired: bool = False) -> dict:
    try:
        raw_b64, sig_b64 = cert.split(".")
        raw, sig = b64d(raw_b64), b64d(sig_b64)
        _server_verify.verify(raw, sig)
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, BadSignatureError, AttributeError, UnicodeDecodeError) as exc:
        raise ValueError("certificate is not valid") from exc
    if not allow_expired and int(data.get("exp", 0)) + config.CERT_CLOCK_GRACE_SECONDS < time.time():
        raise ValueError("certificate expired")
    return data


def verify_envelope(env: dict, allow_expired: bool = False):
    """Returns (cert_dict, payload_dict) or raises ValueError."""
    if not isinstance(env, dict) or not all(isinstance(env.get(k), str) for k in ("p", "s", "c")):
        raise ValueError("malformed envelope")
    if len(env["p"]) > 20000:
        raise ValueError("payload too large")
    cert = parse_cert(env["c"], allow_expired)
    try:
        VerifyKey(b64d(cert["sp"])).verify(env["p"].encode("utf-8"), b64d(env["s"]))
    except (BadSignatureError, ValueError, KeyError) as exc:
        raise ValueError("signature does not match sender") from exc
    try:
        payload = json.loads(env["p"])
    except ValueError as exc:
        raise ValueError("payload is not JSON") from exc
    if not isinstance(payload, dict) or payload.get("f") != cert["uid"]:
        raise ValueError("sender does not match certificate")
    return cert, payload


def sign_server(obj: dict) -> dict:
    p = json.dumps(obj, separators=(",", ":"), sort_keys=True, ensure_ascii=False)
    return {"p": p, "s": b64e(_server_key.sign(p.encode("utf-8")).signature)}


def decrypt_bytes(enc: dict, key_b64: str) -> bytes:
    """The reporter reveals ONE per-message key; the server can read only that message."""
    try:
        return SecretBox(b64d(key_b64)).decrypt(b64d(enc["ct"]), b64d(enc["n"]))
    except (CryptoError, ValueError, KeyError, TypeError) as exc:
        raise ValueError("key does not open this message") from exc


def decrypt_body(enc: dict, key_b64: str) -> str:
    return decrypt_bytes(enc, key_b64).decode("utf-8", errors="replace")


JPEG_PREFIX = "data:image/jpeg;base64,"


def photo_data_url(raw: bytes) -> str:
    """Only real JPEGs are ever turned into an image the dashboard may display."""
    return JPEG_PREFIX + b64e(raw) if raw[:3] == b"\xff\xd8\xff" else "[not a valid photo]"


def entry_hash(prev: str, seq: int, ts: int, direction: str, sender: str, recipient: str,
               kind: str, msg_hash: str) -> str:
    return sha256_hex(f"{prev}|{seq}|{ts}|{direction}|{sender}|{recipient}|{kind}|{msg_hash}")


GENESIS = "0" * 64


# ---------- tokens ----------
def make_token(typ: str, sub: str, ttl_seconds: int, **extra) -> str:
    now = int(time.time())
    return jwt.encode({"typ": typ, "sub": sub, "iat": now, "exp": now + ttl_seconds, **extra},
                      config.JWT_SECRET, algorithm="HS256")


def read_token(token: str, typ: str) -> Optional[dict]:
    try:
        data = jwt.decode(token, config.JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    return data if data.get("typ") == typ else None


_admin_salt = secrets.token_bytes(16)
_admin_hash = hashlib.pbkdf2_hmac("sha256", config.ADMIN_PASSWORD.encode(), _admin_salt, 100_000)


def check_admin(username: str, password: str) -> bool:
    got = hashlib.pbkdf2_hmac("sha256", password.encode(), _admin_salt, 100_000)
    return hmac.compare_digest(got, _admin_hash) and hmac.compare_digest(
        username.encode(), config.ADMIN_USER.encode())
