import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFileAttachmentStore, createMemoryAttachmentStore } from "../../src/data/index.js";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "vlm-attachments-"));
  dirs.push(dir);
  return dir;
}

describe.each([
  ["file store", () => createFileAttachmentStore(join(tempDir(), "nested", "attachments"))],
  ["memory store", () => createMemoryAttachmentStore()],
])("%s", (_name, create) => {
  it("returns exactly the bytes that were written", async () => {
    const store = create();
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 128]);
    await store.write("file-1", bytes);
    expect(Buffer.from(await store.read("file-1")).equals(Buffer.from(bytes))).toBe(true);
  });

  it("refuses to overwrite an existing file", async () => {
    const store = create();
    await store.write("file-1", new Uint8Array([1]));
    await expect(store.write("file-1", new Uint8Array([2]))).rejects.toThrow();
    expect(Array.from(await store.read("file-1"))).toEqual([1]);
  });

  it("deletes a file and does not mind deleting one that is gone", async () => {
    const store = create();
    await store.write("file-1", new Uint8Array([1]));
    await store.delete("file-1");
    await expect(store.read("file-1")).rejects.toThrow();
    await expect(store.delete("file-1")).resolves.toBeUndefined();
  });

  it("refuses names that could point outside the store", async () => {
    const store = create();
    for (const name of ["../escape", "a/b", "..", ".", "", "a b"]) {
      await expect(store.write(name, new Uint8Array([1]))).rejects.toThrow(/Unsafe/);
      await expect(store.read(name)).rejects.toThrow(/Unsafe/);
      await expect(store.delete(name)).rejects.toThrow(/Unsafe/);
    }
  });
});

describe("file store on disk", () => {
  it("leaves no partial file behind after a successful write", async () => {
    const dir = tempDir();
    const store = createFileAttachmentStore(dir);
    await store.write("file-1", new Uint8Array([1, 2, 3]));
    expect(readdirSync(dir)).toEqual(["file-1"]);
  });
});
