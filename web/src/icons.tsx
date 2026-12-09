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

import type { ReactNode } from "react";

/** A small set of line icons, drawn on a 24px grid. Decorative: they never carry meaning alone. */
function Icon({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const BoltIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
  </Icon>
);

export const WrenchIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M14.7 6.3a4 4 0 0 0-5.4 5.1L3 17.7V21h3.3l6.3-6.3a4 4 0 0 0 5.1-5.4l-2.6 2.6-2.4-.6-.6-2.4 2.6-2.6Z" />
  </Icon>
);

export const GaugeIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M4 18a9 9 0 1 1 16 0" />
    <path d="m12 14 4-5" />
  </Icon>
);

export const BatteryIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <rect x="3" y="7" width="16" height="10" rx="2" />
    <path d="M22 11v2" />
    <path d="M7 10v4" />
  </Icon>
);

export const ClockIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Icon>
);

export const PlugIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M9 2v6M15 2v6" />
    <path d="M6 8h12v3a6 6 0 0 1-12 0V8Z" />
    <path d="M12 17v5" />
  </Icon>
);

export const AlertIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M12 3 2 20h20L12 3Z" />
    <path d="M12 10v4M12 17h.01" />
  </Icon>
);

export const SunIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Icon>
);

export const MoonIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
  </Icon>
);

export const AutoThemeIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 3a9 9 0 0 0 0 18V3Z" fill="currentColor" />
  </Icon>
);

export const CheckIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="m5 12 5 5 9-10" />
  </Icon>
);

/** The mark shown beside the name in the header. */
export function Mark() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" focusable="false">
      <rect width="26" height="26" rx="7" fill="var(--accent)" />
      <path d="M14.5 5 8 14.2h4.6L11.5 21 18 11.8h-4.6L14.5 5Z" fill="var(--on-accent)" />
    </svg>
  );
}

/** The battery's last known level, drawn as a gauge that changes colour as it runs low. */
export function BatteryGauge({ percent }: { percent: number }) {
  const level = Math.max(0, Math.min(100, percent));
  const tone = level <= 20 ? "var(--danger)" : level <= 40 ? "var(--warn)" : "var(--accent)";
  return (
    <svg width="72" height="30" viewBox="0 0 72 30" role="img" aria-label={`Battery ${level}%`}>
      <rect x="1" y="3" width="64" height="24" rx="6" fill="none" stroke="var(--line-strong)" strokeWidth="2" />
      <rect x="66" y="10" width="4" height="10" rx="2" fill="var(--line-strong)" />
      <rect x="5" y="7" width={Math.max(2, (56 * level) / 100)} height="16" rx="3" fill={tone} />
    </svg>
  );
}

/** A ring showing a share of a whole, such as capacity as a share of the rated capacity. */
export function ShareRing({ percent, label }: { percent: number; label: string }) {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const shown = Math.max(0, Math.min(100, percent));
  return (
    <svg width="68" height="68" viewBox="0 0 68 68" role="img" aria-label={label}>
      <circle cx="34" cy="34" r={radius} fill="none" stroke="var(--line)" strokeWidth="7" />
      <circle
        cx="34"
        cy="34"
        r={radius}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={`${(circumference * shown) / 100} ${circumference}`}
        transform="rotate(-90 34 34)"
      />
    </svg>
  );
}
