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

// The screen at #/service/<id>/edit: loads the saved visit, then shows the service form in edit mode.
import { useEffect, useState } from "react";
import { ApiError, get } from "./api";
import { ServiceForm } from "./ServiceForm";
import type { ServiceRecord, Vehicle } from "./types";
import { Card } from "./ui";

export function ServiceEditScreen({ vehicle, recordId, onDone, onHistory }: { vehicle: Vehicle; recordId: string | undefined; onDone: () => void; onHistory: () => void }) {
  const [record, setRecord] = useState<ServiceRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRecord(null);
    setError(null);
    if (!recordId) {
      setError("No service visit was chosen.");
      return;
    }
    get<ServiceRecord>(`/service-records/${recordId}`)
      .then(setRecord)
      .catch((e: unknown) =>
        setError(e instanceof ApiError && e.status === 404 ? "That service visit no longer exists." : e instanceof Error ? e.message : "Could not load the service visit."),
      );
  }, [recordId]);

  const problem = error ?? (record && record.vehicleId !== vehicle.id ? "That visit belongs to a different vehicle. Choose that vehicle first." : null);
  if (problem) {
    return (
      <Card title="Edit service visit">
        <div className="banner banner-error" role="alert">{problem}</div>
        <div className="actions">
          <button type="button" className="secondary" onClick={onHistory}>Back to service history</button>
        </div>
      </Card>
    );
  }
  if (!record) {
    return (
      <Card title="Edit service visit">
        <p className="muted" role="status">Loading…</p>
      </Card>
    );
  }
  return <ServiceForm vehicle={vehicle} existing={record} onDone={onDone} onHistory={onHistory} />;
}
