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

import type { ZodError } from "zod";

export interface FieldIssue {
  field: string;
  message: string;
}

/** Input failed validation. `issues` names each offending field so callers can report it. */
export class ValidationError extends Error {
  constructor(public readonly issues: FieldIssue[]) {
    super(issues.map((i) => `${i.field}: ${i.message}`).join("; "));
    this.name = "ValidationError";
  }
}

export class NotFoundError extends Error {
  constructor(what: string, id: string) {
    super(`${what} not found: ${id}`);
    this.name = "NotFoundError";
  }
}

/** The request is valid but conflicts with the current state of the data. */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

/** The vehicle is sold or retired and takes no new records after its closing date. */
export class RecordsClosedError extends ConflictError {
  constructor(message: string) {
    super(message);
    this.name = "RecordsClosedError";
  }
}

/** The record is owned by another record and can only be changed through it. */
export class OriginOwnedError extends ConflictError {
  constructor(
    public readonly origin: string,
    message: string,
  ) {
    super(message);
    this.name = "OriginOwnedError";
  }
}

/** A stored file no longer matches the checksum recorded when it was saved. */
export class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrityError";
  }
}

export function validationErrorFrom(error: ZodError): ValidationError {
  return new ValidationError(
    error.issues.map((issue) => ({
      field: issue.path.length > 0 ? issue.path.join(".") : "input",
      message: issue.message,
    })),
  );
}

/** An import, backup or restore could not be carried out. The message says why and what was left untouched. */
export class PackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageError";
  }
}
