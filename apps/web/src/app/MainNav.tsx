"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Markets" },
  { href: "/strategies", label: "Strategies" },
  { href: "/scanner", label: "Scanner" },
  { href: "/simulator", label: "Simulator" },
];

/** The nav entry a page belongs to; runs and replays sit under the tool that made them. */
function sectionOf(path: string): string {
  if (path.startsWith("/scanner/backtest") || path.startsWith("/simulator")) return "/simulator";
  if (path.startsWith("/scanner")) return "/scanner";
  if (path.startsWith("/strategies") || path.startsWith("/backtests")) return "/strategies";
  return "/";
}

export function MainNav() {
  const path = usePathname();
  const section = sectionOf(path);
  return (
    <nav className="topbar-nav" aria-label="Main">
      {LINKS.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          className={section === href ? "active" : undefined}
          aria-current={path === href ? "page" : section === href ? "true" : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
