"""Database models. SQLite by default; set DATABASE_URL for PostgreSQL."""
from datetime import datetime, timezone

from sqlalchemy import (Boolean, Column, DateTime, Float, ForeignKey, Integer, String, Text,
                        UniqueConstraint, create_engine)
from sqlalchemy.orm import declarative_base, relationship, sessionmaker

from . import config

_args = {"check_same_thread": False} if config.DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(config.DATABASE_URL, connect_args=_args, pool_pre_ping=True, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
Base = declarative_base()


def now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class User(Base):
    __tablename__ = "users"
    uid = Column(String(24), primary_key=True)
    phone_hash = Column(String(64), unique=True, index=True, nullable=False)  # HMAC, never the raw number
    phone_mask = Column(String(32), nullable=False)
    name = Column(String(80), nullable=False)
    tier = Column(Integer, default=1, nullable=False)  # 1 public, 2 verified official
    status = Column(String(16), default="active", nullable=False)  # active | suspended
    created_at = Column(DateTime, default=now)
    devices = relationship("Device", back_populates="user")


class Device(Base):
    __tablename__ = "devices"
    id = Column(String(32), primary_key=True)  # first 16 hex of sha256(sign_pub)
    uid = Column(String(24), ForeignKey("users.uid"), index=True, nullable=False)
    sign_pub = Column(String(64), nullable=False)
    box_pub = Column(String(64), nullable=False)
    label = Column(String(80), default="")
    status = Column(String(16), default="active", nullable=False)  # active | revoked
    created_at = Column(DateTime, default=now)
    last_seen = Column(DateTime, default=now)
    user = relationship("User", back_populates="devices")


class OtpRequest(Base):
    __tablename__ = "otp_requests"
    id = Column(Integer, primary_key=True)
    phone_hash = Column(String(64), index=True, nullable=False)
    code_hash = Column(String(64), nullable=False)
    expires_at = Column(DateTime, nullable=False)
    attempts = Column(Integer, default=0)
    created_at = Column(DateTime, default=now)


class AuditEntry(Base):
    """One link of a device's hash-chained log. Holds metadata and a message hash, never content."""
    __tablename__ = "audit_entries"
    __table_args__ = (UniqueConstraint("device_id", "seq", name="uq_device_seq"),)
    id = Column(Integer, primary_key=True)
    device_id = Column(String(32), index=True, nullable=False)
    uid = Column(String(24), index=True, nullable=False)
    seq = Column(Integer, nullable=False)
    ts = Column(Integer, nullable=False)
    dir = Column(String(4), nullable=False)  # out | in
    sender = Column(String(32), nullable=False)
    recipient = Column(String(80), nullable=False)
    kind = Column(String(16), nullable=False)
    msg_hash = Column(String(64), index=True, nullable=False)
    prev_hash = Column(String(64), nullable=False)
    entry_hash = Column(String(64), nullable=False)
    chain_ok = Column(Boolean, default=True)
    uploaded_at = Column(DateTime, default=now)


class Report(Base):
    __tablename__ = "reports"
    id = Column(Integer, primary_key=True)
    reporter_uid = Column(String(24), index=True)
    accused_uid = Column(String(24), index=True)
    accused_name = Column(String(80), default="")
    msg_id = Column(String(64), index=True)
    msg_hash = Column(String(64))
    kind = Column(String(16), default="chat")
    envelope_json = Column(Text, nullable=False)
    reason = Column(String(200), default="")
    plaintext = Column(Text, nullable=True)  # only if the reporter chose to reveal the message key
    sig_ok = Column(Boolean, default=False)
    cert_ok = Column(Boolean, default=False)
    log_match = Column(String(16), default="no_entry")  # match | no_entry
    status = Column(String(16), default="open")  # open | suspended | dismissed
    note = Column(String(300), default="")
    created_at = Column(DateTime, default=now)
    decided_at = Column(DateTime, nullable=True)


class Event(Base):
    """SOS beacons, safe/injured check-ins and official responder alerts uploaded by any gateway phone."""
    __tablename__ = "events"
    id = Column(Integer, primary_key=True)
    msg_id = Column(String(64), unique=True, index=True)
    type = Column(String(12), index=True)  # sos | status | alert
    uid = Column(String(24), index=True)
    name = Column(String(80))
    tier = Column(Integer, default=1)
    lat = Column(Float, nullable=True)
    lon = Column(Float, nullable=True)
    text = Column(String(500), default="")
    detail = Column(String(40), default="")  # status value (safe/injured/need_help) or severity
    state = Column(String(16), default="new")  # new | acknowledged | resolved
    ts = Column(Integer)
    received_at = Column(DateTime, default=now)


class Delivery(Base):
    """Messages the server was asked to deliver outside the mesh. MOCKED: recorded, nothing is sent."""
    __tablename__ = "deliveries"
    id = Column(Integer, primary_key=True)
    msg_id = Column(String(64), index=True)
    sender_uid = Column(String(24), index=True)
    sender_name = Column(String(80))
    channel = Column(String(16))  # sms-mock | preset-mock
    to_ref = Column(String(80))
    label = Column(String(80), default="")
    kind = Column(String(16))
    status = Column(String(16), default="delivered")
    ts = Column(Integer)
    created_at = Column(DateTime, default=now)


class Inbox(Base):
    """Sealed messages held for a BlueChat user until their phone is online. The server cannot read them."""
    __tablename__ = "inbox"
    id = Column(Integer, primary_key=True)
    msg_id = Column(String(64), unique=True)
    to_uid = Column(String(24), index=True)
    envelope_json = Column(Text, nullable=False)
    fetched = Column(Boolean, default=False)
    created_at = Column(DateTime, default=now)


class Processed(Base):
    __tablename__ = "processed"
    msg_id = Column(String(64), primary_key=True)
    status = Column(String(16))
    created_at = Column(DateTime, default=now)


class Alert(Base):
    __tablename__ = "alerts"
    id = Column(String(32), primary_key=True)
    title = Column(String(120))
    body = Column(String(600))
    area = Column(String(120), default="")
    severity = Column(String(12), default="info")  # info | warning | critical
    created_by = Column(String(40))
    created_at = Column(DateTime, default=now)
    expires_at = Column(DateTime)
    signed_json = Column(Text, nullable=False)  # {"p":..., "s":...} signed by the server key


class AdminLog(Base):
    """Admin actions AND lookups of user data are logged, so accountability applies to admins too."""
    __tablename__ = "admin_log"
    id = Column(Integer, primary_key=True)
    admin = Column(String(40))
    action = Column(String(40))
    target = Column(String(80), default="")
    note = Column(String(300), default="")
    created_at = Column(DateTime, default=now)


def init_db() -> None:
    Base.metadata.create_all(engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
