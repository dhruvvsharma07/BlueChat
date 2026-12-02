# BlueChat server + admin dashboard in one container.
# Build context is the repo root:  docker build -t bluechat .   then   docker run -p 8000:8000 -e ADMIN_PASSWORD=... bluechat

# ---- 1. build the dashboard ----
FROM node:24-slim AS dashboard
WORKDIR /build
COPY dashboard/package.json dashboard/package-lock.json ./
RUN npm ci
COPY dashboard/ ./
RUN npm run build

# ---- 2. the server, with the built dashboard beside it (the server serves it at /console) ----
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app/server
COPY server/requirements.txt .
RUN pip install -r requirements.txt
COPY server/ /app/server/
COPY --from=dashboard /build/dist /app/dashboard/dist
RUN useradd --create-home bluechat && mkdir -p /app/server/data && chown -R bluechat /app
USER bluechat
ENV BLUECHAT_DATA_DIR=/app/server/data
EXPOSE 8000
# Hosts such as Render set $PORT. --forwarded-allow-ips lets the app see real client addresses behind their proxy.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
