import type { Envelope, Session } from "./types";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export class Api {
  constructor(public baseUrl: string, public token?: string, private fetchImpl: typeof fetch = (...a) => fetch(...a)) {}

  private async req<T>(path: string, opts: { method?: string; body?: unknown; timeout?: number } = {}): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeout ?? 8000);
    try {
      const res = await this.fetchImpl(this.baseUrl.replace(/\/+$/, "") + path, {
        method: opts.method ?? (opts.body ? "POST" : "GET"),
        headers: { "Content-Type": "application/json", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: ctl.signal,
      });
      const text = await res.text();
      let data: any = null;
      try { data = text ? JSON.parse(text) : null; } catch { /* not json */ }
      if (!res.ok) {
        const d = data?.detail;
        throw new ApiError(res.status, typeof d === "string" ? d : Array.isArray(d) ? "Check the details you entered" : `Server error (${res.status})`);
      }
      return data as T;
    } catch (e: any) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(0, e?.name === "AbortError" ? "The server did not answer in time" : "Cannot reach the server");
    } finally {
      clearTimeout(timer);
    }
  }

  ping() { return this.req<{ ok: boolean }>("/health", { timeout: 3500 }); }
  info() { return this.req<{ server_pub: string; presets: { id: string; label: string }[]; mock_otp: boolean }>("/api/info"); }
  requestOtp(phone: string) { return this.req<{ ok: boolean; hint?: string }>("/auth/request-otp", { body: { phone } }); }
  verifyOtp(b: { phone: string; code: string; name: string; sign_pub: string; box_pub: string; device_label: string }) {
    return this.req<{ token: string; cert: string; user: { uid: string; name: string; tier: number }; device_id: string; server_pub: string }>("/auth/verify-otp", { body: b });
  }
  renew() { return this.req<{ token: string; cert: string; user: { uid: string; name: string; tier: number }; device_id: string; server_pub: string }>("/certs/renew", { method: "POST", body: {} }); }
  revocations() { return this.req<{ p: string; s: string }>("/revocations"); }
  alerts() { return this.req<{ alerts: { p: string; s: string }[] }>("/alerts"); }
  upload(items: Envelope[]) {
    return this.req<{ results: { id: string | null; status: string; reason?: string; receipt?: { p: string; s: string } }[] }>("/gateway/upload", { body: { items }, timeout: 15000 });
  }
  uploadAudit(entries: unknown[]) { return this.req<{ accepted: number; last_seq: number; chain_ok: boolean }>("/audit/upload", { body: { entries }, timeout: 15000 }); }
  inbox() { return this.req<{ items: Envelope[] }>("/inbox"); }
  report(b: { envelope: Envelope; key?: string; reason: string }) { return this.req<{ id: number; sig_ok: boolean; log_match: string }>("/reports", { body: b }); }
}

export const sessionFrom = (d: { token: string; cert: string; user: { uid: string; name: string; tier: number }; device_id: string; server_pub: string }, serverUrl: string): Session => ({
  token: d.token, cert: d.cert, uid: d.user.uid, name: d.user.name, tier: d.user.tier, deviceId: d.device_id, serverUrl, serverPub: d.server_pub,
});
