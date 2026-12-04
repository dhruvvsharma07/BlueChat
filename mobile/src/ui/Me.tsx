import { useState } from "react";
import { timeAgo } from "../core/format";
import { useNode, useNow } from "./hooks";
import { Sheet, TierBadge, useToast } from "./parts";

export function MeScreen() {
  const node = useNode();
  const toast = useToast();
  const now = useNow();
  const [confirm, setConfirm] = useState(false);
  const s = node.state, sess = node.session!;
  const chain = node.verifyOwnChain();
  const waiting = Object.values(s.carry).filter((c) => !c.uploaded).length;
  const pendingAudit = s.audit.filter((e) => e.seq > s.auditSynced).length;
  const expDays = Math.max(0, Math.round((JSON.parse(atob(sess.cert.split(".")[0])).exp - node.nowSec()) / 86400));

  return (
    <div className="screen me-screen">
      <div className="card">
        <div className="row">
          <h2 className="grow">{sess.name}</h2>
          <TierBadge tier={sess.tier} />
        </div>
        <dl className="kv" style={{ marginTop: 10 }}>
          <dt>Your ID</dt>
          <dd className="mono">{sess.uid}</dd>
          <dt>Pass valid for</dt>
          <dd>{expDays} more days</dd>
        </dl>
        {sess.tier < 2 && (
          <div className="muted small" style={{ marginTop: 8 }}>
            Officials get a higher level from their organisation. It applies the
            next time this phone connects.
          </div>
        )}
      </div>

      <div className="section-title">Connection</div>
      <div className="card">
        <dl className="kv">
          <dt>Phones in range</dt>
          <dd>{node.connectedCount()}</dd>
          <dt>Internet</dt>
          <dd>{node.online ? "Reachable" : "Not reachable"}</dd>
          <dt>Last sync</dt>
          <dd>
            {s.lastSync
              ? `${timeAgo(s.lastSync.at, now)}. ${s.lastSync.note}`
              : "Not yet"}
          </dd>
          <dt>Waiting to be passed on</dt>
          <dd>
            {waiting} {waiting === 1 ? "message" : "messages"}
          </dd>
        </dl>
        {node.radioError && (
          <div className="error" style={{ marginTop: 10 }} role="alert">
            {node.radioError}
          </div>
        )}
        <button
          className="btn secondary"
          style={{ width: "100%", marginTop: 12 }}
          disabled={node.syncing}
          onClick={async () => {
            const r = await node.syncNow();
            toast(r.note);
          }}
        >
          {node.syncing ? "Syncing" : "Sync now"}
        </button>
        <div className="muted small" style={{ marginTop: 8 }}>
          Any phone with even a weak connection uploads what it carries, for
          everyone.
        </div>
      </div>

      <div className="section-title">Activity record</div>
      <div className="card">
        <p style={{ margin: "0 0 8px" }}>
          This phone keeps a tamper-evident record of who messaged whom and
          when. It stores no message text.
        </p>
        <dl className="kv">
          <dt>Entries</dt>
          <dd>{chain.entries}</dd>
          <dt>Not yet uploaded</dt>
          <dd>{pendingAudit}</dd>
          <dt>Chain check</dt>
          <dd>{chain.ok ? "Intact" : "Broken: something was edited"}</dd>
        </dl>
      </div>

      <div className="section-title">Server</div>
      <div className="card">
        <div className="mono" style={{ overflowWrap: "anywhere" }}>
          {sess.serverUrl}
        </div>
      </div>

      <div className="section-title">Safety</div>
      <button
        className="btn danger"
        style={{ width: "100%" }}
        onClick={() => setConfirm(true)}
      >
        Erase everything on this phone
      </button>
      {confirm && (
        <Sheet title="Erase this phone?" onClose={() => setConfirm(false)}>
          <p style={{ margin: 0 }}>
            This deletes your keys, messages and the activity record. You will
            need to verify your number again. Messages not yet passed on will be
            lost.
          </p>
          <button
            className="btn danger"
            onClick={() => void node.eraseEverything()}
          >
            Erase now
          </button>
        </Sheet>
      )}
    </div>
  );
}
