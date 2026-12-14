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

import type { FieldIssue, Warning } from "./types";

/** Shown when a request gets no answer at all. The server may well be running: a restart, a stale connection or a changed address does this too. */
export const REQUEST_FAILED = "The request did not get through. Reload the page and try again; if it keeps failing, restart the logbook.";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function send(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  } catch {
    throw new ApiError(REQUEST_FAILED, 0);
  }
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { status: response.status, data };
}

function messageOf(data: unknown, fallback: string): string {
  return typeof data === "object" && data !== null && "message" in data && typeof (data as { message: unknown }).message === "string"
    ? (data as { message: string }).message
    : fallback;
}

export async function get<T>(path: string): Promise<T> {
  const { status, data } = await send("GET", path);
  if (status >= 200 && status < 300) return data as T;
  throw new ApiError(messageOf(data, `The server answered ${status}.`), status);
}

/** What happened to a write: saved, held for confirmation because of warnings, or refused as invalid. */
export type WriteOutcome<T> =
  | { kind: "stored"; value: T; confirmedWarnings: Warning[] }
  | { kind: "needs_confirmation"; warnings: Warning[] }
  | { kind: "invalid"; message: string; issues: FieldIssue[] };

export async function write<T>(method: "POST" | "PATCH", path: string, body: unknown, confirm = false): Promise<WriteOutcome<T>> {
  const { status, data } = await send(method, confirm ? `${path}?confirm=true` : path, body);
  const record = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;

  if (status >= 200 && status < 300) {
    // Writes that can warn answer { status: "stored", value }; plain ones answer the value itself.
    if (record["status"] === "stored") {
      return { kind: "stored", value: record["value"] as T, confirmedWarnings: (record["confirmedWarnings"] as Warning[]) ?? [] };
    }
    return { kind: "stored", value: data as T, confirmedWarnings: [] };
  }
  if (status === 409 && record["status"] === "needs_confirmation") {
    return { kind: "needs_confirmation", warnings: record["warnings"] as Warning[] };
  }
  if (status === 422) {
    return { kind: "invalid", message: messageOf(data, "Some fields need attention."), issues: (record["issues"] as FieldIssue[]) ?? [] };
  }
  throw new ApiError(messageOf(data, `The server answered ${status}.`), status);
}
