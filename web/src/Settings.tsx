// Copyright 2026 Ayesh Almeida
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { useEffect, useState } from "react";
import { REQUEST_FAILED, get, write } from "./api";
import type { FieldIssue } from "./types";
import { Card, Input } from "./ui";

interface Setting {
  key: string;
  description: string;
  default: number;
  value: number;
}

/** Turns "camelCaseName" into "Camel case name" for a readable label. */
function labelOf(key: string): string {
  const words = key.replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Row({ setting, onSaved }: { setting: Setting; onSaved: (next: Setting) => void }) {
  const [text, setText] = useState(String(setting.value));
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => setText(String(setting.value)), [setting.value]);

  const changed = text.trim() !== String(setting.value);

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const outcome = await write<{ value: number }>("PATCH", `/settings/${setting.key}`, { value: text });
      if (outcome.kind === "stored") {
        setError(undefined);
        setNote("Saved");
        onSaved({ ...setting, value: outcome.value.value });
      } else if (outcome.kind === "invalid") {
        const issue: FieldIssue | undefined = outcome.issues[0];
        const reason = issue?.message ?? outcome.message;
        setError(reason.charAt(0).toUpperCase() + reason.slice(1));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    try {
      const response = await fetch(`/api/settings/${setting.key}/reset`, { method: "POST" });
      if (response.ok) {
        setError(undefined);
        setNote("Back to the default");
        onSaved({ ...setting, value: setting.default });
        setText(String(setting.default));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sub-card">
      <Input label={labelOf(setting.key)} value={text} onChange={(v) => { setText(v); setNote(null); }} type="number" step="any" error={error} hint={`${setting.description}. Default ${setting.default}.`} />
      <div className="actions">
        <button type="button" disabled={busy || !changed} onClick={() => void save()}>Save</button>
        <button type="button" className="secondary" disabled={busy || setting.value === setting.default} onClick={() => void reset()}>Use the default</button>
        {note ? <span className="muted small" role="status">{note}</span> : null}
      </div>
    </div>
  );
}

/** Ends every session on every device. Needs the password again, so it cannot be used from an unlocked screen alone. */
function SignOutEverywhere() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch("/api/auth/logout-everywhere", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
      if (response.ok) {
        window.location.assign("/login");
        return;
      }
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      setError(body?.message ?? "Something went wrong.");
    } catch {
      setError(REQUEST_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Sign-in sessions">
      <p className="muted">Signing out only ends the session in this browser. If a phone or laptop is lost, or you are unsure who is signed in, end every session on every device at once; each will need the password again. Changing the password does the same.</p>
      {open ? (
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <Input label="Password" value={password} onChange={setPassword} type="password" autoComplete="current-password" autoFocus error={error} hint="Enter the password again to confirm." />
          <div className="actions">
            <button type="submit" disabled={busy || password.length === 0}>Sign out everywhere</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => { setOpen(false); setPassword(""); setError(undefined); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="actions"><button type="button" className="secondary" onClick={() => setOpen(true)}>Sign out everywhere…</button></div>
      )}
    </Card>
  );
}

export function Settings() {
  const [signInOn, setSignInOn] = useState(false);
  const [settings, setSettings] = useState<Setting[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    get<{ enabled: boolean }>("/auth/status").then((s) => setSignInOn(s.enabled)).catch(() => undefined);
  }, []);

  useEffect(() => {
    get<Setting[]>("/settings").then(setSettings).catch((e: unknown) => setFailure(e instanceof Error ? e.message : "Could not load the settings."));
  }, []);

  return (
    <>
    <Card title="Settings">
      <p className="muted">These control when the app warns you and how estimates are made. The defaults are starting points: change one if it warns too often or too rarely. Distances are in each vehicle's own unit.</p>
      {failure ? <div className="banner banner-error" role="alert">{failure}</div> : null}
      {settings === null && !failure ? <p className="muted" role="status">Loading…</p> : null}
      <div className="stack">
        {settings?.map((s) => (
          <Row key={s.key} setting={s} onSaved={(next) => setSettings((all) => all?.map((x) => (x.key === next.key ? next : x)) ?? null)} />
        ))}
      </div>
    </Card>
    {signInOn ? <SignOutEverywhere /> : null}
    </>
  );
}
