// Reading and writing an export or backup package: a folder of files, or the same files in a zip.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import { unzipSync, zipSync } from "fflate";
import { PackageError } from "../../core/errors.js";

export { PackageError };

export const sha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");

export interface PackageReader {
  /** Every file path in the package, with forward slashes. */
  list(): string[];
  has(path: string): boolean;
  read(path: string): Promise<Uint8Array>;
}

/** A path may only name a file inside the package: no absolute paths, no "..". */
export function isSafePackagePath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
  return !path.split("/").some((part) => part === ".." || part === "." || part === "");
}

export function readerFromZip(bytes: Uint8Array): PackageReader {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new PackageError("The file is not a readable zip package.");
  }
  const names = Object.keys(files).filter((n) => !n.endsWith("/") && isSafePackagePath(n));
  // A single top-level folder inside the zip is allowed (zipped from a folder): look through it.
  const roots = new Set(names.map((n) => n.split("/")[0]));
  const prefix = roots.size === 1 && !names.some((n) => !n.includes("/")) ? `${[...roots][0]}/` : "";
  const map = new Map(names.map((n) => [prefix ? n.slice(prefix.length) : n, files[n]!]));
  return {
    list: () => [...map.keys()],
    has: (path) => map.has(path),
    read: async (path) => {
      const bytes = map.get(path);
      if (!bytes) throw new PackageError(`The package has no file ${path}.`);
      return bytes;
    },
  };
}

export async function readerFromDirectory(directory: string): Promise<PackageReader> {
  const names: string[] = [];
  const walk = async (relative: string) => {
    for (const entry of await readdir(join(directory, relative), { withFileTypes: true })) {
      const next = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(next);
      else if (entry.isFile()) names.push(next);
    }
  };
  await walk("");
  const set = new Set(names);
  return {
    list: () => names,
    has: (path) => set.has(path),
    read: async (path) => {
      if (!isSafePackagePath(path) || !set.has(path)) throw new PackageError(`The package has no file ${path}.`);
      return new Uint8Array(await readFile(join(directory, ...path.split("/"))));
    },
  };
}

/** Where package files go: a folder on disk, or collected for zipping. */
export interface PackageWriter {
  write(path: string, bytes: Uint8Array | string): Promise<void>;
}

export function directoryWriter(directory: string): PackageWriter {
  return {
    async write(path, bytes) {
      if (!isSafePackagePath(path)) throw new PackageError(`Unsafe path in package: ${path}`);
      const target = normalize(join(directory, ...path.split("/")));
      if (!target.startsWith(normalize(directory) + sep)) throw new PackageError(`Unsafe path in package: ${path}`);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    },
  };
}

export function zipWriter(): PackageWriter & { finish(): Uint8Array } {
  const files: Record<string, Uint8Array> = {};
  const encoder = new TextEncoder();
  return {
    async write(path, bytes) {
      if (!isSafePackagePath(path)) throw new PackageError(`Unsafe path in package: ${path}`);
      files[path] = typeof bytes === "string" ? encoder.encode(bytes) : bytes;
    },
    // Attachments are already compressed (PDF, JPEG); a light level keeps zipping fast.
    finish: () => zipSync(files, { level: 1 }),
  };
}


export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
