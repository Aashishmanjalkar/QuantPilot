import type { ReactNode } from "react";

const PATHS = {
  trend: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </>
  ),
  moon: (
    <path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" />
  ),
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  forward: <path d="M5 12h14M13 6l6 6-6 6" />,
  history: <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" />,
  radar: (
    <>
      <path d="M19 5a10 10 0 1 0 2.5 4" />
      <path d="M16 8a5.5 5.5 0 1 0 1.4 4" />
      <path d="M12 12l7-7" />
    </>
  ),
  candles: <path d="M8 3v4M8 15v5M5 7h6v8H5zM17 5v4M17 15v4M14 9h6v6h-6z" />,
  sparkle: (
    <path d="M10 5l1.8 5.2L17 12l-5.2 1.8L10 19l-1.8-5.2L3 12l5.2-1.8zM18 3v4M16 5h4M19 17v4M17 19h4" />
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  play: <path d="M7 4.5v15l12-7.5z" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  restart: <path d="M5 13a7 7 0 1 0 7-7H8M11 3L8 6l3 3" />,
} satisfies Record<string, ReactNode>;

/** Decorative line icon in the current text color. */
export function Icon({ name, size = 16 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg
      className={`icon icon-${name}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
