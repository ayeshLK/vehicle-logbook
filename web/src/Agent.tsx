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

import { useCallback, useEffect, useState } from "react";
import { get, write } from "./api";
import { formatDateTime } from "./format";
import { Card, Segmented } from "./ui";

type Level = "read_only" | "write" | "full";

interface Status {
  hasToken: boolean;
  level: Level;
  tokenCreatedAt: string | null;
}

interface AuditEntry {
  id: string;
  at: string;
  tool: string;
  action: "create" | "correct" | "delete" | "attach";
  entityType: string;
  entityId: string;
  previous: unknown;
  next: unknown;
}

interface AuditPage {
  entries: AuditEntry[];
  nextCursor?: string;
}

const LEVELS: Array<{ value: Level; label: string; help: string }> = [
  { value: "read_only", label: "Read only", help: "The agent can look things up and ask what is due, but cannot record anything. This is the safe default." },
  { value: "write", label: "Write without delete", help: "It can also record checks, charges and services, and correct values (each correction is shown to you first). It cannot delete anything." },
  { value: "full", label: "Full", help: "It can also delete records, after you confirm each one." },
];

const ACTION_LABEL: Record<AuditEntry["action"], string> = { create: "Recorded", correct: "Corrected", delete: "Deleted", attach: "Attached a file to" };

const pretty = (value: unknown) => (value === null || value === undefined ? "nothing" : JSON.stringify(value, null, 2));

export function Agent() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const [copied, setCopied] = useState(false);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [cursor, setCursor] = useState<string | undefined>();
  const [loadedAudit, setLoadedAudit] = useState(false);

  const loadAudit = useCallback(async (from?: string) => {
    const page = await get<AuditPage>(`/agent/audit?limit=20${from ? `&cursor=${encodeURIComponent(from)}` : ""}`);
    setAudit((all) => (from ? [...all, ...page.entries] : page.entries));
    setCursor(page.nextCursor);
    setLoadedAudit(true);
  }, []);

  useEffect(() => {
    get<Status>("/agent").then(setStatus).catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load agent access."));
    loadAudit().catch(() => setLoadedAudit(true));
  }, [loadAudit]);

  async function issue() {
    const response = await fetch("/api/agent/token", { method: "POST" });
    if (!response.ok) {
      setError("Could not create a token.");
      return;
    }
    const data = (await response.json()) as { token: string };
    setNewToken(data.token);
    setConfirmingReplace(false);
    setCopied(false);
    setStatus(await get<Status>("/agent"));
  }

  async function chooseLevel(level: string) {
    const outcome = await write<Status>("PATCH", "/agent/level", { level });
    if (outcome.kind === "stored") setStatus(outcome.value);
    else if (outcome.kind === "invalid") setError(outcome.issues[0]?.message ?? outcome.message);
  }

  const url = `${window.location.origin}/mcp`;
  const command = `claude mcp add --transport http vehicle-logbook ${url} --header "Authorization: Bearer ${newToken ?? "<your token>"}"`;

  if (error) return <Card title="Agent access"><div className="banner banner-error" role="alert">{error}</div></Card>;
  if (!status) return <Card title="Agent access"><p className="muted" role="status">Loading…</p></Card>;

  return (
    <div className="stack">
      <Card title="Agent access">
        <p className="muted">
          Let an AI agent record and look up your data by name, for example "I charged 18 kWh at home yesterday". It connects to this app on your computer with a private token and can only do what the level below allows. Everything it changes is listed under Changes made by the agent.
        </p>

        <section className="form-section" aria-labelledby="token-heading">
          <h3 id="token-heading">Token</h3>
          {newToken ? (
            <div className="banner banner-warning" role="status">
              <p><strong>Copy this token now. It is shown only once</strong> and is not stored in readable form.</p>
              <pre className="token-box">{newToken}</pre>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  void navigator.clipboard.writeText(newToken).then(() => setCopied(true));
                }}
              >
                {copied ? "Copied" : "Copy token"}
              </button>
            </div>
          ) : status.hasToken ? (
            <p className="muted small">A token was created on {formatDateTime(status.tokenCreatedAt!)}. For safety it cannot be shown again.</p>
          ) : (
            <p className="muted small">No token yet, so no agent can connect.</p>
          )}
          {confirmingReplace ? (
            <div className="actions">
              <span className="small">The current token will stop working straight away.</span>
              <button type="button" onClick={() => void issue()}>Replace it</button>
              <button type="button" className="secondary" onClick={() => setConfirmingReplace(false)}>Cancel</button>
            </div>
          ) : (
            <div className="actions">
              <button type="button" className={status.hasToken ? "secondary" : undefined} onClick={() => (status.hasToken ? setConfirmingReplace(true) : void issue())}>
                {status.hasToken ? "Create a new token" : "Create a token"}
              </button>
            </div>
          )}
        </section>

        <section className="form-section" aria-labelledby="level-heading">
          <h3 id="level-heading">What the agent may do</h3>
          <Segmented label="Access level" value={status.level} onChange={(v) => void chooseLevel(v)} options={LEVELS.map((l) => ({ value: l.value, label: l.label }))} />
          <p className="muted small">{LEVELS.find((l) => l.value === status.level)?.help}</p>
          {!status.hasToken ? <p className="muted small">Create a token first; the level applies to it.</p> : null}
        </section>

        <section className="form-section" aria-labelledby="connect-heading">
          <h3 id="connect-heading">Connect an agent</h3>
          <p className="muted small">
            Endpoint: <code>{url}</code>, sending the token as a bearer token. In Claude Code:
          </p>
          <pre className="token-box">{command}</pre>
        </section>
      </Card>

      <Card title="Changes made by the agent">
        {!loadedAudit ? <p className="muted" role="status">Loading…</p> : audit.length === 0 ? <p className="muted">The agent has not changed anything yet.</p> : null}
        <div className="history">
          {audit.map((entry) => (
            <article key={entry.id} className="history-item">
              <div className="history-top">
                <span className="history-date">{formatDateTime(entry.at)}</span>
                <span className="strong">{ACTION_LABEL[entry.action]} {entry.entityType.replace(/_/g, " ")}</span>
                <span className="tag">{entry.tool.replace(/_/g, " ")}</span>
              </div>
              <details className="more">
                <summary>Before and after</summary>
                <div className="audit-diff">
                  <div>
                    <span className="eyebrow">Before</span>
                    <pre className="token-box">{pretty(entry.previous)}</pre>
                  </div>
                  <div>
                    <span className="eyebrow">After</span>
                    <pre className="token-box">{pretty(entry.next)}</pre>
                  </div>
                </div>
              </details>
            </article>
          ))}
        </div>
        {cursor ? <button type="button" className="secondary" onClick={() => void loadAudit(cursor)}>Show older changes</button> : null}
      </Card>
    </div>
  );
}
