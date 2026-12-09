import { link, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AttachmentStore } from "../core/ports.js";

/** Storage names are generated ids; anything else could point outside the attachment directory. */
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

function assertSafe(storageName: string): void {
  if (!SAFE_NAME.test(storageName) || storageName === "." || storageName === "..") {
    throw new Error(`Unsafe attachment storage name: ${storageName}`);
  }
}

/** Attachment files in one directory on disk. Files are stored unmodified. */
export function createFileAttachmentStore(directory: string): AttachmentStore {
  return {
    async write(storageName, bytes) {
      assertSafe(storageName);
      await mkdir(directory, { recursive: true });
      const target = join(directory, storageName);
      // Write to a temporary name first, so a half-written file never has its final name.
      const temp = `${target}.partial`;
      await writeFile(temp, bytes, { flag: "wx" });
      try {
        // A hard link fails if the target exists, so an existing attachment is never overwritten
        // (a rename would replace it silently).
        await link(temp, target);
      } finally {
        await rm(temp, { force: true });
      }
    },

    async read(storageName) {
      assertSafe(storageName);
      return new Uint8Array(await readFile(join(directory, storageName)));
    },

    async delete(storageName) {
      assertSafe(storageName);
      await rm(join(directory, storageName), { force: true });
    },

    async list() {
      try {
        return (await readdir(directory)).filter((name) => !name.endsWith(".partial"));
      } catch {
        return [];
      }
    },
  };
}

/** Attachment files held in memory. For tests only. */
export function createMemoryAttachmentStore(): AttachmentStore & { names(): string[] } {
  const files = new Map<string, Uint8Array>();
  return {
    async write(storageName, bytes) {
      assertSafe(storageName);
      if (files.has(storageName)) throw new Error(`Attachment file already exists: ${storageName}`);
      files.set(storageName, new Uint8Array(bytes));
    },
    async read(storageName) {
      assertSafe(storageName);
      const bytes = files.get(storageName);
      if (!bytes) throw new Error(`Attachment file not found: ${storageName}`);
      return new Uint8Array(bytes);
    },
    async delete(storageName) {
      assertSafe(storageName);
      files.delete(storageName);
    },
    async list() {
      return [...files.keys()];
    },
    names() {
      return [...files.keys()];
    },
  };
}
