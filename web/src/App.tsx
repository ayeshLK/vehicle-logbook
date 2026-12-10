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

import { useCallback, useEffect, useState } from "react";
import { ChargeEditScreen } from "./ChargeEditScreen";
import { ChargeForm } from "./ChargeForm";
import { Charges } from "./Charges";
import { Agent } from "./Agent";
import { Dashboard } from "./Dashboard";
import { InsightsScreen } from "./Insights";
import { Data } from "./Data";
import { Home } from "./Home";
import { ServiceEditScreen } from "./ServiceEditScreen";
import { ServiceForm } from "./ServiceForm";
import { Settings } from "./Settings";
import { Trends } from "./Trends";
import { VehicleEdit } from "./VehicleEdit";
import { ServiceHistory } from "./ServiceHistory";
import { VehicleSetup } from "./VehicleSetup";
import { WeeklyCheck } from "./WeeklyCheck";
import { AutoThemeIcon, Mark, MoonIcon, SunIcon } from "./icons";
import { get } from "./api";
import type { Vehicle } from "./types";

type Route = "vehicles" | "home" | "weekly-check" | "charge" | "service" | "service-new" | "service-edit" | "charges" | "charge-edit" | "trends" | "insights" | "vehicle-edit" | "settings" | "agent" | "data" | "add-vehicle";

function routeFromHash(): Route {
  const parts = window.location.hash.replace(/^#\/?/, "").split("/");
  const name = parts[0] ?? "";
  if (name === "" || name === "vehicles") return "vehicles";
  if (name === "service" && parts[2] === "edit") return "service-edit";
  if (name === "charges" && parts[2] === "edit") return "charge-edit";
  return name === "weekly-check" || name === "charge" || name === "charges" || name === "service" || name === "service-new" || name === "settings" || name === "vehicle-edit" || name === "insights" || name === "agent" || name === "data" || name === "trends" || name === "add-vehicle" ? name : "home";
}

/** The part after the route name, e.g. the record id in #/service/<id>. */
function paramFromHash(): string | undefined {
  return window.location.hash.replace(/^#\/?/, "").split("/")[1] || undefined;
}

function useRoute(): [Route, (route: string) => void, string | undefined] {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [param, setParam] = useState<string | undefined>(paramFromHash);
  useEffect(() => {
    const onChange = () => {
      setRoute(routeFromHash());
      setParam(paramFromHash());
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return [route, (next) => { window.location.hash = next === "vehicles" ? "#/" : `#/${next}`; }, param];
}

/** Single-key shortcuts for the laptop: H home, W weekly check, C log a charge, S service. Ignored while typing. */
function useShortcuts() {
  useEffect(() => {
    const keys: Record<string, string> = { h: "#/home", w: "#/weekly-check", c: "#/charge", s: "#/service", t: "#/trends", i: "#/insights" };
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const hash = keys[e.key.toLowerCase()];
      if (hash) window.location.hash = hash;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

type Theme = "auto" | "light" | "dark";
const THEME_LABEL: Record<Theme, string> = { auto: "Auto", light: "Light", dark: "Dark" };
const NEXT_THEME: Record<Theme, Theme> = { auto: "light", light: "dark", dark: "auto" };

/** Auto follows the system setting; Light and Dark override it, and the choice is remembered. */
function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("theme");
    return saved === "light" || saved === "dark" ? saved : "auto";
  });
  useEffect(() => {
    if (theme === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("theme", theme);
  }, [theme]);
  return [theme, () => setTheme(NEXT_THEME[theme])];
}

export function App() {
  const [theme, cycleTheme] = useTheme();
  useShortcuts();
  const [route, navigate, routeParam] = useRoute();
  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(() => localStorage.getItem("vehicleId"));
  const [error, setError] = useState<string | null>(null);
  const [signInOn, setSignInOn] = useState(false);

  useEffect(() => {
    get<{ enabled: boolean }>("/auth/status").then((s) => setSignInOn(s.enabled)).catch(() => undefined);
  }, []);

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.assign("/login");
  }

  const load = useCallback(async () => {
    try {
      setVehicles(await get<Vehicle[]>("/vehicles"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load vehicles.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const active = vehicles?.filter((v) => v.status === "active") ?? [];
  const vehicle = vehicles?.find((v) => v.id === selectedId) ?? active[0] ?? null;

  function select(id: string) {
    setSelectedId(id);
    localStorage.setItem("vehicleId", id);
  }

  let content;
  if (error) {
    content = <div className="banner banner-error" role="alert">{error}</div>;
  } else if (vehicles === null) {
    content = <p className="muted" role="status">Loading…</p>;
  } else if (route === "data") {
    content = <Data />;
  } else if (route === "agent") {
    content = <Agent />;
  } else if (route === "settings") {
    content = <Settings />;
  } else if (!vehicle || route === "add-vehicle") {
    content = (
      <VehicleSetup
        first={!vehicle}
        onCreated={(created) => {
          select(created.id);
          void load().then(() => navigate("home"));
        }}
      />
    );
  } else if (route === "vehicles") {
    content = <Dashboard onOpen={select} onAdd={() => navigate("add-vehicle")} />;
  } else if (route === "weekly-check") {
    content = <WeeklyCheck key={vehicle.id} vehicle={vehicle} onDone={() => navigate("home")} />;
  } else if (route === "charge") {
    content = <ChargeForm key={vehicle.id} vehicle={vehicle} onDone={() => navigate("home")} />;
  } else if (route === "charges") {
    content = <Charges key={`${vehicle.id}:${routeParam ?? ""}`} vehicle={vehicle} focusId={routeParam} onNew={() => navigate("charge")} onEdit={(id) => navigate(`charges/${id}/edit`)} />;
  } else if (route === "charge-edit") {
    content = <ChargeEditScreen key={`${vehicle.id}:${routeParam ?? ""}`} vehicle={vehicle} sessionId={routeParam} onDone={() => navigate("home")} onHistory={() => navigate(routeParam ? `charges/${routeParam}` : "charges")} />;
  } else if (route === "service") {
    content = <ServiceHistory key={`${vehicle.id}:${routeParam ?? ""}`} vehicle={vehicle} focusId={routeParam} onNew={() => navigate("service-new")} onEdit={(id) => navigate(`service/${id}/edit`)} />;
  } else if (route === "vehicle-edit") {
    content = <VehicleEdit key={vehicle.id} vehicle={vehicle} onSaved={() => void load().then(() => navigate("home"))} />;
  } else if (route === "insights") {
    content = <InsightsScreen key={vehicle.id} vehicle={vehicle} />;
  } else if (route === "trends") {
    content = <Trends key={vehicle.id} vehicle={vehicle} />;
  } else if (route === "service-edit") {
    content = <ServiceEditScreen key={`${vehicle.id}:${routeParam ?? ""}`} vehicle={vehicle} recordId={routeParam} onDone={() => navigate("home")} onHistory={() => navigate(routeParam ? `service/${routeParam}` : "service")} />;
  } else if (route === "service-new") {
    content = <ServiceForm key={vehicle.id} vehicle={vehicle} onDone={() => navigate("home")} onHistory={() => navigate("service")} />;
  } else {
    content = <Home vehicle={vehicle} onNavigate={navigate} />;
  }

  const showNav = route !== "vehicles" && route !== "add-vehicle" && route !== "settings" && route !== "agent" && route !== "data";
  const links: Array<{ route: Route; label: string; key: string }> = [
    { route: "home", label: "Home", key: "H" },
    { route: "weekly-check", label: "Weekly check", key: "W" },
    { route: "charge", label: "Log a charge", key: "C" },
    { route: "service", label: "Service", key: "S" },
    { route: "trends", label: "Trends", key: "T" },
    { route: "insights", label: "Insights", key: "I" },
  ];

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/">
            <Mark />
            Vehicle logbook
          </a>
          {vehicle && showNav ? (
            <>
              <a className="vehicle-crumb" href="#/" aria-label="All vehicles">
                <span aria-hidden="true">‹</span> {vehicle.name}
              </a>
              <nav aria-label="Main">
              {links.map((l) => (
                <a key={l.route} href={`#/${l.route}`} aria-current={route === l.route || (l.route === "charge" && (route === "charges" || route === "charge-edit")) || (l.route === "service" && (route === "service-new" || route === "service-edit")) ? "page" : undefined}>
                  {l.label}
                  <kbd aria-hidden="true">{l.key}</kbd>
                </a>
              ))}
              </nav>
            </>
          ) : null}
          <div className="vehicle-picker">
            <button type="button" className="theme-toggle" onClick={cycleTheme} aria-label={`Colour theme: ${THEME_LABEL[theme]}. Press to change.`}>
              {theme === "light" ? <SunIcon size={15} /> : theme === "dark" ? <MoonIcon size={15} /> : <AutoThemeIcon size={15} />}
              {THEME_LABEL[theme]}
            </button>
          <a className="small" href="#/data">Data</a>
          <a className="small" href="#/agent">Agent</a>
          <a className="small" href="#/settings">Settings</a>
          {signInOn ? <button type="button" className="link small" onClick={() => void signOut()}>Sign out</button> : null}
          </div>
        </div>
      </header>
      <main>{content}</main>
    </>
  );
}
