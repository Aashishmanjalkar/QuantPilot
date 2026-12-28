import type { Metadata } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import type { ReactNode } from "react";
import { AccountLink } from "./AccountLink";
import { AccountNotice } from "./AccountNotice";
import { AuthProvider } from "./AuthProvider";
import { Icon } from "./Icon";
import { MainNav } from "./MainNav";
import { SymbolSearch } from "./SymbolSearch";
import { ThemeToggle } from "./ThemeToggle";
import "./globals.css";

// Latin subsets of the variable fonts, kept in the repo so builds need no font server.
const headline = localFont({
  src: "./fonts/mulish.woff2",
  weight: "600 700",
  variable: "--font-mulish",
});
const body = localFont({
  src: "./fonts/radio-canada-big.woff2",
  weight: "400 600",
  variable: "--font-radio-canada",
});
const mono = localFont({
  src: "./fonts/red-hat-mono.woff2",
  weight: "500 600",
  variable: "--font-red-hat-mono",
  // The ₹ sign comes from a fallback font; a size-adjusted one would draw it too large.
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: "QuantPilot",
  description: "Backtest trading strategies on historical data.",
};

// Runs before first paint so a stored dark choice applies without a flash. Light is the
// default; the system color scheme is not followed.
const themeScript = `(function(){try{document.documentElement.dataset.theme=localStorage.getItem("qp-theme")==="dark"?"dark":"light"}catch(e){}})()`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${headline.variable} ${body.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <AuthProvider>
          <header className="topbar">
            <div className="container topbar-inner">
              <Link href="/" className="brand">
                <span className="brand-mark" aria-hidden="true">
                  <Icon name="trend" size={18} />
                </span>
                QuantPilot
              </Link>
              <SymbolSearch />
              <MainNav />
              <AccountLink />
              <ThemeToggle />
            </div>
          </header>
          <main className="container page">
            <AccountNotice />
            {children}
          </main>
          <footer className="footer">
            <div className="container footer-inner">
              <p data-testid="disclaimer">
                QuantPilot is for educational purposes only. Results are historical simulations, not
                investment advice. Past performance does not predict future returns. Data excludes
                delisted tickers (survivorship bias).
              </p>
              <p>© 2026 QuantPilot</p>
            </div>
          </footer>
        </AuthProvider>
      </body>
    </html>
  );
}
