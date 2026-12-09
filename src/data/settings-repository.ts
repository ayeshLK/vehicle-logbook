import type { Kysely } from "kysely";
import type { SettingKey, SettingsRepository } from "../core/settings.js";
import { nowUtc } from "./conventions.js";
import type { Database } from "./schema.js";

export function createSettingsRepository(db: Kysely<Database>): SettingsRepository {
  return {
    async getOverrides() {
      const rows = await db.selectFrom("settings").select(["key", "value"]).execute();
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },

    async setOverride(key: SettingKey, value: string) {
      const updated_at = nowUtc();
      await db
        .insertInto("settings")
        .values({ key, value, updated_at })
        .onConflict((oc) => oc.column("key").doUpdateSet({ value, updated_at }))
        .execute();
    },

    async deleteOverride(key: SettingKey) {
      await db.deleteFrom("settings").where("key", "=", key).execute();
    },
  };
}
