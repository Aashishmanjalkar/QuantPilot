import type { Metadata } from "next";
import { JetBrains_Mono, Manrope } from "next/font/google";
import Link from "next/link";
import type { ReactNode } from "react";
import { SymbolSearch } from "./SymbolSearch";
import { ThemeToggle } from "./ThemeToggle";
import "./globals.css";

const sans = Manrope({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "QuantPilot",
  description: "Backtest trading strategies on historical data.",
};

// Runs before first paint so a stored dark choice applies without a flash. Light is the
// default; the system color scheme is not followed.
const themeScript = `(function(){try{document.documentElement.dataset.theme=localStorage.getItem("qp-theme")==="dark"?"dark":"light"}catch(e){}})()`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <header className="topbar">
          <div className="container topbar-inner">
            <Link href="/" className="brand">
              <span className="brand-mark" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="16" height="16">
                  <polyline
                    points="3,16 9,10 13,14 21,6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              QuantPilot
            </Link>
            <SymbolSearch />
            <nav className="topbar-nav" aria-label="Main">
              <Link href="/">Markets</Link>
              <Link href="/strategies">Strategies</Link>
              <Link href="/scanner">Scanner</Link>
            </nav>
            <ThemeToggle />
          </div>
        </header>
        <main className="container page">{children}</main>
        <footer className="footer">
          <div className="container" data-testid="disclaimer">
            Results are historical simulations, not investment advice. Past performance does not
            predict future returns. Data excludes delisted tickers (survivorship bias).
          </div>
        </footer>
      </body>
    </html>
  );
}
