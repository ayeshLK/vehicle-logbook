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

import { createHash } from "node:crypto";
import { ValidationError } from "./errors.js";

/** Largest attachment accepted (spec: service-records, "Attach documents"). */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export type AttachmentKind = "pdf" | "jpeg" | "png" | "heic";

const MEDIA_TYPES: Record<AttachmentKind, readonly string[]> = {
  pdf: ["application/pdf"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
  heic: ["image/heic", "image/heif"],
};

const SUPPORTED = "PDF, JPEG, PNG or HEIC";

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.slice(start, end));
}

/** What the file's own bytes say it is, regardless of what it is called or declared to be. */
export function sniffAttachmentKind(bytes: Uint8Array): AttachmentKind | null {
  if (bytes.length >= 5 && ascii(bytes, 0, 5) === "%PDF-") return "pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)
  ) {
    return "png";
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp" && HEIC_BRANDS.has(ascii(bytes, 8, 12))) return "heic";
  return null;
}

export interface AttachmentUpload {
  fileName: string;
  /** The media type the uploader declared, for example "application/pdf". */
  mediaType: string;
  bytes: Uint8Array;
}

export interface ValidatedAttachment {
  fileName: string;
  mediaType: string;
  sizeBytes: number;
  checksumSha256: string;
}

/** The file name without any directory part, so a name can never point somewhere else. */
export function safeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  return base.trim().slice(0, 255);
}

/**
 * Accepts PDF, JPEG, PNG and HEIC files up to the size limit. The declared media type must
 * agree with the file's bytes, so a renamed file of another kind is refused with a reason.
 */
export function validateAttachment(upload: AttachmentUpload): ValidatedAttachment {
  const fileName = safeFileName(upload.fileName ?? "");
  if (fileName === "") throw new ValidationError([{ field: "fileName", message: "file name is required" }]);

  const size = upload.bytes.length;
  if (size === 0) throw new ValidationError([{ field: "file", message: "the file is empty" }]);
  if (size > MAX_ATTACHMENT_BYTES) {
    throw new ValidationError([
      { field: "file", message: `the file is larger than the ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB limit` },
    ]);
  }

  const declared = (upload.mediaType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const kind = sniffAttachmentKind(upload.bytes);
  if (kind === null) {
    throw new ValidationError([{ field: "file", message: `unsupported file type; use ${SUPPORTED}` }]);
  }
  if (!MEDIA_TYPES[kind].includes(declared)) {
    throw new ValidationError([
      { field: "mediaType", message: `the file is a ${kind.toUpperCase()} but was declared as "${declared || "nothing"}"` },
    ]);
  }

  return {
    fileName,
    mediaType: declared,
    sizeBytes: size,
    checksumSha256: createHash("sha256").update(upload.bytes).digest("hex"),
  };
}
