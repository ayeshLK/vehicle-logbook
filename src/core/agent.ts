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

// Agent access: the token an agent presents, the level of access it has, and the audit of what it changed.
// The token is shown once when issued; only its hash is stored (design: agent interface).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ValidationError } from "./errors.js";

export const ACCESS_LEVELS = ["read_only", "write", "full"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** What each level allows: reading; plus recording and correcting; plus deleting. */
export const ACCESS_LEVEL_LABEL: Record<AccessLevel, string> = {
  read_only: "Read only",
  write: "Write without delete",
  full: "Full",
};

const RANK: Record<AccessLevel, number> = { read_only: 0, write: 1, full: 2 };

export function levelAllows(level: AccessLevel, needed: AccessLevel): boolean {
  return RANK[level] >= RANK[needed];
}

export function isAccessLevel(value: unknown): value is AccessLevel {
  return typeof value === "string" && (ACCESS_LEVELS as readonly string[]).includes(value);
}

export interface AgentAccess {
  tokenHash: string;
  level: AccessLevel;
  createdAt: string;
}

export type AuditAction = "create" | "correct" | "delete" | "attach";

export interface AuditEntry {
  id: string;
  at: string;
  tool: string;
  action: AuditAction;
  entityType: string;
  entityId: string;
  vehicleId: string | null;
  /** What the record looked like before the change; null for a creation. */
  previous: unknown;
  /** What it looks like after; null for a deletion. */
  next: unknown;
}

export interface AuditPage {
  entries: AuditEntry[];
  /** Pass this to continue from where this page ended; absent on the last page. */
  nextCursor?: string;
}

/** Storage for the agent's access and audit trail. Implemented by the data layer. */
export interface AgentRepository {
  getAccess(): Promise<AgentAccess | null>;
  saveAccess(access: AgentAccess): Promise<void>;
  insertAudit(entry: AuditEntry): Promise<void>;
  /** Newest first. `cursor` is a previous page's nextCursor. */
  listAudit(limit: number, cursor?: string): Promise<AuditPage>;
}

export interface AgentStatus {
  hasToken: boolean;
  /** The level in force: read only until a token exists and the owner raises it. */
  level: AccessLevel;
  tokenCreatedAt: string | null;
}

export interface AgentServiceDeps {
  repository: AgentRepository;
  newId: () => string;
  now: () => string;
}

const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

export function createAgentService(deps: AgentServiceDeps) {
  return {
    async status(): Promise<AgentStatus> {
      const access = await deps.repository.getAccess();
      return { hasToken: access !== null, level: access?.level ?? "read_only", tokenCreatedAt: access?.createdAt ?? null };
    },

    /**
     * Creates a new token, replacing any earlier one (which stops working at once). The token is returned
     * here and nowhere else. The access level is kept, and starts as read only.
     */
    async issueToken(): Promise<{ token: string }> {
      const token = `evl_${randomBytes(32).toString("base64url")}`;
      const existing = await deps.repository.getAccess();
      await deps.repository.saveAccess({ tokenHash: hashToken(token), level: existing?.level ?? "read_only", createdAt: deps.now() });
      return { token };
    },

    async setLevel(level: unknown): Promise<AgentStatus> {
      if (!isAccessLevel(level)) {
        throw new ValidationError([{ field: "level", message: `level must be one of: ${ACCESS_LEVELS.join(", ")}` }]);
      }
      const existing = await deps.repository.getAccess();
      if (!existing) throw new ValidationError([{ field: "level", message: "create an agent token first" }]);
      await deps.repository.saveAccess({ ...existing, level });
      return this.status();
    },

    /** The access level for a presented token, or null when it is missing or wrong. */
    async authenticate(token: string | null | undefined): Promise<AccessLevel | null> {
      if (!token) return null;
      const access = await deps.repository.getAccess();
      if (!access) return null;
      const presented = Buffer.from(hashToken(token), "hex");
      const stored = Buffer.from(access.tokenHash, "hex");
      return presented.length === stored.length && timingSafeEqual(presented, stored) ? access.level : null;
    },

    audit: {
      async record(entry: Omit<AuditEntry, "id" | "at">): Promise<AuditEntry> {
        const full: AuditEntry = { ...entry, id: deps.newId(), at: deps.now() };
        await deps.repository.insertAudit(full);
        return full;
      },
      list(limit = 50, cursor?: string): Promise<AuditPage> {
        return deps.repository.listAudit(Math.min(Math.max(1, Math.trunc(limit)), 200), cursor);
      },
    },
  };
}

export type AgentService = ReturnType<typeof createAgentService>;
