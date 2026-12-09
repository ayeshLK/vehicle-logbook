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

import { useId, type ChangeEvent, type ReactNode } from "react";
import { AlertIcon, CheckIcon, ClockIcon } from "./icons";
import type { DueStatus, FieldIssue, Warning } from "./types";

interface FieldShellProps {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean | undefined;
  children: (props: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}

function FieldShell({ label, hint, error, required, children }: FieldShellProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const describedBy = error || hint ? noteId : undefined;
  return (
    <div className={`field${error ? " field-error" : ""}`}>
      <label htmlFor={id}>
        {label}
        {required ? <span className="required"> *</span> : null}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {error ? (
        <p id={noteId} className="note note-error" role="alert">
          {error.charAt(0).toUpperCase() + error.slice(1)}
        </p>
      ) : hint ? (
        <p id={noteId} className="note">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

interface InputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean;
  placeholder?: string;
  step?: string;
  min?: string;
  max?: string;
  list?: string;
  inputMode?: "numeric" | "decimal" | "text";
  autoComplete?: string;
  autoFocus?: boolean;
  /** A unit shown inside the field, such as kWh or km. */
  suffix?: string | undefined;
}

export function Input({ label, value, onChange, type = "text", hint, error, required, placeholder, step, min, max, list, inputMode, autoComplete, autoFocus, suffix }: InputProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} required={required}>
      {({ id, describedBy, invalid }) => (
        <div className="control">
          <input
            id={id}
            className={suffix ? "has-suffix" : undefined}
            type={type}
            value={value}
            onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            required={required}
            placeholder={placeholder}
            step={step}
            min={min}
            max={max}
            list={list}
            inputMode={inputMode}
            autoComplete={autoComplete ?? "off"}
            autoFocus={autoFocus}
          />
          {suffix ? <span className="suffix" aria-hidden="true">{suffix}</span> : null}
        </div>
      )}
    </FieldShell>
  );
}

interface SelectProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean;
}

export function Select({ label, value, onChange, options, hint, error, required }: SelectProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} required={required}>
      {({ id, describedBy, invalid }) => (
        <select
          id={id}
          value={value}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          required={required}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </FieldShell>
  );
}

/** Looks up the message for one field in a list of issues from the server. */
export function issueFor(issues: FieldIssue[], field: string): string | undefined {
  return issues.find((i) => i.field === field)?.message;
}

/** Issues for fields the form does not show, so nothing the server says is lost. */
export function OtherIssues({ issues, shown }: { issues: FieldIssue[]; shown: string[] }) {
  const other = issues.filter((i) => !shown.includes(i.field));
  if (other.length === 0) return null;
  return (
    <div className="banner banner-error" role="alert">
      <ul>
        {other.map((i) => (
          <li key={`${i.field}-${i.message}`}>
            <strong>{i.field}:</strong> {i.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface WarningsPanelProps {
  warnings: Warning[];
  onConfirm: () => void;
  onEdit: () => void;
  busy: boolean;
}

/** Shown when the server held a write back because something looked wrong. Nothing is saved until confirmed. */
export function WarningsPanel({ warnings, onConfirm, onEdit, busy }: WarningsPanelProps) {
  return (
    <div className="banner banner-warning" role="alert">
      <h3>Please check before saving</h3>
      <p className="muted">Nothing has been saved yet.</p>
      <ul>
        {warnings.map((w) => (
          <li key={`${w.code}-${w.message}`}>{w.message}</li>
        ))}
      </ul>
      <div className="actions">
        <button type="button" className="secondary" onClick={onEdit} disabled={busy}>
          Go back and edit
        </button>
        <button type="button" onClick={onConfirm} disabled={busy}>
          {busy ? "Saving…" : "Save anyway"}
        </button>
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<DueStatus, string> = { overdue: "Overdue", due_soon: "Due soon", upcoming: "Upcoming" };

export function StatusChip({ status }: { status: DueStatus }) {
  return (
    <span className={`chip chip-${status}`}>
      {status === "overdue" ? <AlertIcon size={13} /> : status === "due_soon" ? <ClockIcon size={13} /> : null}
      {STATUS_LABEL[status]}
    </span>
  );
}

export function Card({ title, icon, aside, children }: { title: string; icon?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <header>
        {icon ? <span className="card-icon">{icon}</span> : null}
        <h2>{title}</h2>
        {aside ? <div className="aside">{aside}</div> : null}
      </header>
      {children}
    </section>
  );
}

interface SegmentedProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean;
}

/** A toggle between a few options. Native radio buttons underneath, so keyboard and screen readers work as expected. */
export function Segmented({ label, value, onChange, options, hint, error, required }: SegmentedProps) {
  const name = useId();
  return (
    <fieldset className={`field${error ? " field-error" : ""}`}>
      <legend>
        {label}
        {required ? <span className="required"> *</span> : null}
      </legend>
      <div className="segmented">
        {options.map((o) => (
          <label key={o.value}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      {error ? (
        <p className="note note-error" role="alert">
          {error.charAt(0).toUpperCase() + error.slice(1)}
        </p>
      ) : hint ? (
        <p className="note">{hint}</p>
      ) : null}
    </fieldset>
  );
}

/** A green tick that draws itself, shown when something has been saved. */
export function SuccessMark() {
  return (
    <span className="success-mark" aria-hidden="true">
      <CheckIcon size={16} />
    </span>
  );
}

/** Placeholder tiles while the home screen loads. */
export function HomeSkeleton() {
  return (
    <div className="bento" role="status" aria-label="Loading">
      <div className="skeleton tile-vehicle" />
      <div className="skeleton tile-battery" />
      <div className="skeleton tile-due" style={{ minHeight: 300 }} />
      <div className="skeleton tile-efficiency" />
      <div className="skeleton tile-health" />
    </div>
  );
}

interface TextareaProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string | undefined;
  error?: string | undefined;
  rows?: number;
  placeholder?: string;
}

export function Textarea({ label, value, onChange, hint, error, rows = 3, placeholder }: TextareaProps) {
  return (
    <FieldShell label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <textarea
          id={id}
          value={value}
          rows={rows}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={describedBy}
          aria-invalid={invalid}
        />
      )}
    </FieldShell>
  );
}
