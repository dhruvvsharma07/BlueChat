"""Settings. Everything can be overridden with environment variables."""
import hashlib
import os
import secrets
from pathlib import Path

DATA_DIR = Path(os.getenv("BLUECHAT_DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)

def _database_url() -> str:
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        return f"sqlite:///{DATA_DIR / 'bluechat.db'}"
    # Hosts like Render hand out postgres:// or postgresql://; SQLAlchemy needs the driver named.
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


DATABASE_URL = _database_url()


def _persisted_secret(env_name: str, filename: str, nbytes: int) -> str:
    """Use the env var if set, else create a random secret once and keep it on disk."""
    value = os.getenv(env_name)
    if value:
        return value
    path = DATA_DIR / filename
    if not path.exists():
        path.write_text(secrets.token_hex(nbytes))
        try:
            path.chmod(0o600)
        except OSError:
            pass
    return path.read_text().strip()


def _server_seed() -> bytes:
    """The server's Ed25519 signing seed. Phones pin the matching public key at sign-up, so it must never change.
    BLUECHAT_SERVER_SEED can be any long random string (it is hashed to 32 bytes). Without it, a key file is kept in DATA_DIR."""
    env = os.getenv("BLUECHAT_SERVER_SEED")
    if env:
        return hashlib.sha256(env.encode()).digest()
    return bytes.fromhex(_persisted_secret("", "server_sign.key", 32))


SERVER_SEED = _server_seed()
JWT_SECRET = _persisted_secret("BLUECHAT_JWT_SECRET", "jwt.secret", 32)
PHONE_PEPPER = _persisted_secret("BLUECHAT_PHONE_PEPPER", "phone.pepper", 32)

# --- OTP (mocked for the hackathon prototype) ---
MOCK_OTP = os.getenv("MOCK_OTP", "true").lower() == "true"
MOCK_OTP_CODE = os.getenv("MOCK_OTP_CODE", "123456")
# Show the demo code inside the app's sign-in screen. Turn this OFF on a public server and tell your team the code.
SHOW_OTP_HINT = os.getenv("SHOW_OTP_HINT", "true").lower() == "true"
OTP_TTL_SECONDS = 300
OTP_MAX_ATTEMPTS = 5
OTP_MAX_REQUESTS_PER_HOUR = 5

# --- Admin dashboard login (CHANGE THESE outside a demo) ---
ADMIN_USER = os.getenv("ADMIN_USER", "admin")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "bluechat-demo")
USING_DEFAULT_ADMIN = "ADMIN_PASSWORD" not in os.environ

CERT_DAYS = int(os.getenv("CERT_DAYS", "30"))
CERT_CLOCK_GRACE_SECONDS = 86400  # phones may have wrong clocks while offline
DEVICE_TOKEN_DAYS = 30
ADMIN_TOKEN_HOURS = 12

CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",")]

# Emergency contacts a phone can address. Delivery is MOCKED (recorded, not sent).
PRESETS = [
    {"id": "ndrf", "label": "NDRF control room (demo)"},
    {"id": "medic", "label": "Medical helpline (demo)"},
    {"id": "forest", "label": "Forest department (demo)"},
]
