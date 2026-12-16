// Small inline SVG icons, drawn for this app. Colours come from CSS through
// currentColor or class names; the only literal fills are the token and
// account marks, set as SVG presentation attributes (not style attributes,
// which the CSP blocks). Decorative icons are aria-hidden; a control that
// shows only an icon carries its own aria-label.

import type { SwapAsset } from '../core/swap/preflight.ts';

type P = { className?: string };

/** The Polkapool mark: a round pool with two turning arrows (a swap). */
export function BrandMark({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="9" className="mark-bg" />
      <path d="M9.5 13.5a7 7 0 0 1 12.2-3.2" fill="none" className="mark-fg" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M22.9 7.6l-0.9 3.6-3.6-0.9" fill="none" className="mark-fg" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M22.5 18.5a7 7 0 0 1-12.2 3.2" fill="none" className="mark-fg" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M9.1 24.4l0.9-3.6 3.6 0.9" fill="none" className="mark-fg" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Token marks: initials drawn as paths, so no text lives in a component. Neutral, never a third party's logo. */
export function TokenIcon({ asset, size = 28, className }: P & { asset: SwapAsset; size?: number }) {
  if (asset === 'PDEX') {
    return (
      <svg className={className} viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
        <circle cx="16" cy="16" r="16" fill="#E6007A" />
        <path d="M12 23V9h5.2a4.4 4.4 0 0 1 0 8.8H12" fill="none" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  // A plain "T" on a neutral disc: drawn here, and deliberately not a copy or
  // an approximation of the issuer's logo.
  return (
    <svg className={className} viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
      <circle cx="16" cy="16" r="16" fill="#2F3340" />
      <path d="M10 10h12M16 10v13" fill="none" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  );
}

/** A small mark derived from the address, so a different account looks different at a glance. */
export function AccountDot({ address, size = 20, className }: P & { address: string; size?: number }) {
  let h = 2166136261;
  for (let i = 0; i < address.length; i++) h = Math.imul(h ^ address.charCodeAt(i), 16777619) >>> 0;
  const hueA = h % 360;
  const hueB = (hueA + 40 + ((h >>> 9) % 120)) % 360;
  const angle = (h >>> 17) % 180;
  return (
    <svg className={className} viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="10" fill={`hsl(${hueA} 70% 52%)`} />
      <path d="M10 0a10 10 0 0 1 0 20z" fill={`hsl(${hueB} 75% 60%)`} transform={`rotate(${angle} 10 10)`} />
    </svg>
  );
}

export function GearIcon({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
        d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.5 7.5 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 2.6-1.5l2.4 1 2-3.4z" />
    </svg>
  );
}

export function FlipIcon({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M8 4v15M4 15l4 4 4-4M16 20V5M12 9l4-4 4 4" />
    </svg>
  );
}

export function ArrowDownIcon({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M6 13l6 6 6-6" />
    </svg>
  );
}

export function ChevronIcon({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function CloseIcon({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function InfoIcon({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="M12 11v5M12 7.6v.1" />
    </svg>
  );
}

export function CheckIcon({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function WalletIcon({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5v10A2.5 2.5 0 0 0 6.5 20H20V8H6.5A2.5 2.5 0 0 1 4 7.5z" />
      <circle cx="16" cy="14" r="1.4" fill="currentColor" />
    </svg>
  );
}

/** Larger outline icons for empty states. */
export function EmptyIcon({ kind, className }: P & { kind: 'pool' | 'activity' | 'help' | 'status' | 'wallet' }) {
  const d: Record<typeof kind, string> = {
    pool: 'M6 30c4 0 4-3 8-3s4 3 8 3 4-3 8-3 4 3 6 3M6 37c4 0 4-3 8-3s4 3 8 3 4-3 8-3 4 3 6 3M14 22V11a4 4 0 0 1 8 0M26 22V11a4 4 0 0 1 8 0M14 16h20',
    activity: 'M8 12h32M8 24h20M8 36h26M36 30l4 4-4 4',
    help: 'M24 42a18 18 0 1 0 0-36 18 18 0 0 0 0 36zM18.5 18.5a5.5 5.5 0 1 1 7.7 5c-1.4.7-2.2 1.9-2.2 3.4v1.6M24 34v.2',
    status: 'M6 26h8l4-12 8 22 5-14h11',
    wallet: 'M8 14a4 4 0 0 1 4-4h22v6M8 14v20a4 4 0 0 0 4 4h28V18H12a4 4 0 0 1-4-4zM33 28h.2',
  };
  return (
    <svg className={className} viewBox="0 0 48 48" width="48" height="48" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" d={d[kind]} />
    </svg>
  );
}
