import { useEffect, useState } from "react";
import { imageGuard, type Verdict } from "../core/imageGuard";
import type { Msg } from "../core/types";

const seen = new Map<string, Verdict>();

/** Incoming photos start hidden. They show only after the on-phone check says they are fine.
 *  If the check finds a problem, or cannot run at all, the photo stays hidden until the person chooses to look. */
export function ImageBubble({ msg, onReport }: { msg: Msg; onReport: () => void }) {
  const incoming = msg.dir === "in";
  const [verdict, setVerdict] = useState<Verdict | null>(incoming ? seen.get(msg.id) ?? null : { state: "safe", explicit: 0, sexy: 0 });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!incoming || !msg.image || verdict) return;
    let live = true;
    imageGuard.check(msg.image).then((v) => { seen.set(msg.id, v); if (live) setVerdict(v); });
    return () => { live = false; };
  }, [msg.id, msg.image, incoming, verdict]);

  const hidden = incoming && !open && verdict?.state !== "safe";
  const checking = incoming && !verdict;

  return (
    <div className={`photo ${hidden ? "hidden" : ""}`}>
      <img src={msg.image} alt={hidden ? "Hidden photo" : `Photo from ${msg.fromName}`} />
      {hidden && (
        <div className="photo-cover" role="group" aria-label="Photo hidden">
          {checking ? <b>Checking this photo</b> : verdict?.state === "flagged" ? (<><b>Hidden: this photo may be explicit</b><span>Checked on your phone. Nothing was uploaded.</span></>) : (<><b>Could not check this photo</b><span>It stays hidden until you choose to look.</span></>)}
          {!checking && (
            <div className="row">
              <button onClick={() => setOpen(true)}>Show anyway</button>
              <button className="warn" onClick={onReport}>Report</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
