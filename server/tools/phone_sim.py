"""A pretend phone, used by the tests and by scripts/seed_demo.py.
It does exactly what the real app does: makes keys, signs envelopes, seals chats, keeps a hash-chained log."""
import base64
import json
import os
import time
import uuid

from nacl.public import Box, PrivateKey, PublicKey
from nacl.secret import SecretBox
from nacl.signing import SigningKey

import hashlib

GENESIS = "0" * 64


def sha256_hex(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def entry_hash(prev, seq, ts, direction, sender, recipient, kind, msg_hash):
    return sha256_hex(f"{prev}|{seq}|{ts}|{direction}|{sender}|{recipient}|{kind}|{msg_hash}")


def b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def unb64(s: str) -> bytes:
    return base64.b64decode(s)


class PhoneSim:
    def __init__(self, client, name: str, phone: str):
        self.client, self.name, self.phone = client, name, phone
        self.sk, self.bk = SigningKey.generate(), PrivateKey.generate()
        self.sign_pub, self.box_pub = b64(bytes(self.sk.verify_key)), b64(bytes(self.bk.public_key))
        self.token = self.cert = self.uid = None
        self.seq, self.prev = 0, GENESIS
        self.log = []

    # --- account ---
    def register(self, code="123456"):
        self.client.post("/auth/request-otp", json={"phone": self.phone}).raise_for_status()
        r = self.client.post("/auth/verify-otp", json={"phone": self.phone, "code": code, "name": self.name,
                                                       "sign_pub": self.sign_pub, "box_pub": self.box_pub,
                                                       "device_label": f"{self.name}'s phone"})
        r.raise_for_status()
        self._take(r.json())
        return self

    def renew(self):
        r = self.client.post("/certs/renew", headers=self.h())
        r.raise_for_status()
        self._take(r.json())

    def _take(self, d):
        self.token, self.cert, self.uid = d["token"], d["cert"], d["user"]["uid"]

    def h(self):
        return {"Authorization": f"Bearer {self.token}"}

    # --- messages ---
    def envelope(self, kind, to, body, mid=None, ts=None):
        payload = {"v": 1, "id": mid or uuid.uuid4().hex, "t": kind, "f": self.uid, "to": to,
                   "ts": ts or int(time.time()), "b": body}
        p = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
        return {"p": p, "s": b64(self.sk.sign(p.encode()).signature), "c": self.cert}

    def seal(self, recipient_box_pub: str, text: str):
        return self.seal_bytes(recipient_box_pub, text.encode())

    def seal_bytes(self, recipient_box_pub: str, data: bytes):
        key, nonce, wn = os.urandom(32), os.urandom(24), os.urandom(24)
        ct = SecretBox(key).encrypt(data, nonce).ciphertext
        wk = Box(self.bk, PublicKey(unb64(recipient_box_pub))).encrypt(key, wn).ciphertext
        return {"enc": 1, "n": b64(nonce), "ct": b64(ct), "wk": b64(wk), "wn": b64(wn)}, b64(key)

    def unseal(self, sender_box_pub: str, body: dict) -> str:
        key = Box(self.bk, PublicKey(unb64(sender_box_pub))).decrypt(unb64(body["wk"]), unb64(body["wn"]))
        return SecretBox(key).decrypt(unb64(body["ct"]), unb64(body["n"])).decode()

    # --- audit log ---
    def audit(self, direction, sender, recipient, kind, env, ts=None):
        self.seq += 1
        ts = ts or int(time.time())
        mh = sha256_hex(env["p"])
        eh = entry_hash(self.prev, self.seq, ts, direction, sender, recipient, kind, mh)
        self.log.append({"seq": self.seq, "ts": ts, "dir": direction, "sender": sender, "recipient": recipient,
                         "kind": kind, "msg_hash": mh, "prev_hash": self.prev, "entry_hash": eh})
        self.prev = eh
        return self.log[-1]

    def upload_audit(self):
        r = self.client.post("/audit/upload", json={"entries": self.log}, headers=self.h())
        r.raise_for_status()
        return r.json()

    def upload(self, envs):
        r = self.client.post("/gateway/upload", json={"items": envs}, headers=self.h())
        r.raise_for_status()
        return r.json()["results"]
