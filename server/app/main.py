"""BlueChat server. Run:  uvicorn app.main:app --host 0.0.0.0 --port 8000"""
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from . import config
from .db import init_db
from .routes_admin import router as admin_router
from .routes_public import router as public_router

init_db()
app = FastAPI(title="BlueChat server", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS, allow_methods=["*"], allow_headers=["*"])
app.include_router(public_router)
app.include_router(admin_router)


@app.get("/health")
def health():
    return {"ok": True}


# Serve the built dashboard at /console if it exists (cd dashboard && npm run build).
_console = Path(__file__).resolve().parents[2] / "dashboard" / "dist"
if _console.exists():
    app.mount("/console", StaticFiles(directory=_console, html=True), name="console")

if config.USING_DEFAULT_ADMIN:
    print("[bluechat] WARNING: using the default admin login (admin / bluechat-demo). "
          "Set ADMIN_PASSWORD before sharing this server.")
