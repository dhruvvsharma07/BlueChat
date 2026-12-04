import { useState } from "react";
import image from "../assets/logo.png";
import { useNode } from "./hooks";
import { Icon } from "./icons";

export function Onboarding() {
  const node = useNode();
  const [server, setServer] = useState(node.state.serverUrl);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function sendCode() {
    setError("");
    if (!name.trim())
      return setError("Add your name so people nearby know who you are.");
    setBusy(true);
    try {
      const r = await node.requestOtp(server.trim(), phone.trim());
      setHint(r.hint ?? "");
      setStep("code");
    } catch (e: any) {
      setError(
        e.message +
          (e.status === 0
            ? ". Check the server address, and that this phone is on the same Wi-Fi as the server."
            : ""),
      );
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setError("");
    setBusy(true);
    try {
      await node.verifyOtp(
        server.trim(),
        phone.trim(),
        code.trim(),
        name.trim(),
        "My phone",
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <div className="welcome">
        <img
          src={image}
          alt="BlueChat Logo"
          style={{ height: "50px", display: "block", margin: "0 auto" }}
        />
        <h1 style={{ justifyContent: "0 auto" }}>
          Blue<span>Chat</span>
        </h1>
        <p>Connecting People</p>
        <div className="steps">
          <div>
            <Icon name="radio" /> Talks phone to phone, with or without internet
          </div>
          <div>
            <Icon name="shield" /> Every sender is verified
          </div>
          <div>
            <Icon name="lock" /> Messages are end-to-end encrypted
          </div>
        </div>
      </div>
      <div className="screen stack">
        {step === "phone" ? (
          <>
            <h2>Set up this phone</h2>
            <div className="field">
              <label htmlFor="name">Your name</label>
              <input
                id="name"
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                maxLength={40}
              />
            </div>
            <div className="field">
              <label htmlFor="phone">Phone number</label>
              <input
                id="phone"
                className="input"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel"
                autoComplete="tel"
                placeholder="98765 43210"
              />
            </div>
            {error && (
              <div className="error" role="alert">
                {error}
              </div>
            )}
            <button
              className="btn"
              onClick={sendCode}
              disabled={busy || phone.trim().length < 6}
            >
              {busy ? "Sending" : "Send code"}
            </button>
          </>
        ) : (
          <>
            <h2>Enter the code</h2>
            {hint && <div className="hint">{hint}</div>}
            <div className="field">
              <label htmlFor="code">6-digit code</label>
              <input
                id="code"
                className="input"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
              />
            </div>
            {error && (
              <div className="error" role="alert">
                {error}
              </div>
            )}
            <button
              className="btn"
              onClick={verify}
              disabled={busy || code.trim().length < 4}
            >
              {busy ? "Checking" : "Verify and start"}
            </button>
            <button
              className="btn quiet"
              onClick={() => {
                setStep("phone");
                setError("");
              }}
            >
              Change phone number
            </button>
          </>
        )}
      </div>
    </div>
  );
}
