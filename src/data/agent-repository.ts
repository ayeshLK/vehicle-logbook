import type { Kysely } from "kysely";
import type { AgentRepository, AuditEntry } from "../core/agent.js";
import type { Database } from "./schema.js";

const parse = (text: string | null): unknown => (text === null ? null : JSON.parse(text));

export function createAgentRepository(db: Kysely<Database>): AgentRepository {
  return {
    async getAccess() {
      const row = await db.selectFrom("agent_access").selectAll().where("id", "=", "agent").executeTakeFirst();
      return row ? { tokenHash: row.token_hash, level: row.access_level, createdAt: row.created_at } : null;
    },

    async saveAccess(access) {
      await db
        .insertInto("agent_access")
        .values({ id: "agent", token_hash: access.tokenHash, access_level: access.level, created_at: access.createdAt })
        .onConflict((oc) => oc.column("id").doUpdateSet({ token_hash: access.tokenHash, access_level: access.level, created_at: access.createdAt }))
        .execute();
    },

    async insertAudit(entry: AuditEntry) {
      await db
        .insertInto("agent_audit")
        .values({
          id: entry.id,
          at: entry.at,
          tool: entry.tool,
          action: entry.action,
          entity_type: entry.entityType,
          entity_id: entry.entityId,
          vehicle_id: entry.vehicleId,
          previous_json: entry.previous === null || entry.previous === undefined ? null : JSON.stringify(entry.previous),
          new_json: entry.next === null || entry.next === undefined ? null : JSON.stringify(entry.next),
        })
        .execute();
    },

    async listAudit(limit, cursor) {
      let query = db.selectFrom("agent_audit").selectAll().orderBy("at", "desc").orderBy("id", "desc").limit(limit + 1);
      if (cursor) {
        const [at, id] = cursor.split("|");
        if (at && id) query = query.where((eb) => eb.or([eb("at", "<", at), eb.and([eb("at", "=", at), eb("id", "<", id)])]));
      }
      const rows = await query.execute();
      const page = rows.slice(0, limit);
      const entries = page.map((r) => ({
        id: r.id,
        at: r.at,
        tool: r.tool,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        vehicleId: r.vehicle_id,
        previous: parse(r.previous_json),
        next: parse(r.new_json),
      }));
      const last = page[page.length - 1];
      return rows.length > limit && last ? { entries, nextCursor: `${last.at}|${last.id}` } : { entries };
    },
  };
}
