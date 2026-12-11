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

// The screen at #/charges/<id>/edit: loads the saved charge, then shows the charge form in edit mode.
import { useEffect, useState } from "react";
import { ApiError, get } from "./api";
import { ChargeForm } from "./ChargeForm";
import type { ChargingSession, Vehicle } from "./types";
import { Card } from "./ui";

export function ChargeEditScreen({ vehicle, sessionId, onDone, onHistory }: { vehicle: Vehicle; sessionId: string | undefined; onDone: () => void; onHistory: () => void }) {
  const [session, setSession] = useState<ChargingSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSession(null);
    setError(null);
    if (!sessionId) {
      setError("No charge was chosen.");
      return;
    }
    get<ChargingSession>(`/charging-sessions/${sessionId}`)
      .then(setSession)
      .catch((e: unknown) =>
        setError(e instanceof ApiError && e.status === 404 ? "That charge no longer exists." : e instanceof Error ? e.message : "Could not load the charge."),
      );
  }, [sessionId]);

  const problem = error ?? (session && session.vehicleId !== vehicle.id ? "That charge belongs to a different vehicle. Choose that vehicle first." : null);
  if (problem) {
    return (
      <Card title="Edit charge">
        <div className="banner banner-error" role="alert">{problem}</div>
        <div className="actions">
          <button type="button" className="secondary" onClick={onHistory}>Back to the charges</button>
        </div>
      </Card>
    );
  }
  if (!session) {
    return (
      <Card title="Edit charge">
        <p className="muted" role="status">Loading…</p>
      </Card>
    );
  }
  return <ChargeForm vehicle={vehicle} existing={session} onDone={onDone} onHistory={onHistory} />;
}
