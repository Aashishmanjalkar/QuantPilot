"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ApiError,
  getMyBacktests,
  getMyWallets,
  type RunSummary,
  type User,
  type WalletSummary,
} from "@/lib/api";
import { dayLabel, inr, pct } from "@/lib/format";
import { SIM_STORAGE_KEY, parseBacktestKey } from "@/lib/simStore";
import { useAuth } from "../AuthProvider";
import { AuthForm } from "./AuthForm";

const tone = (v: number) => (v > 0 ? "pos" : v < 0 ? "neg" : "");
const gain = (w: WalletSummary) => (w.equity / w.capital - 1) * 100;

export function ProfileView({ googleFailed }: { googleFailed: boolean }) {
  const { user } = useAuth();
  if (user === undefined) return <p className="muted">Loading your profile…</p>;
  if (user) return <Profile user={user} />;
  return (
    <div className="auth-page">
      <header className="page-head">
        <h1>Profile</h1>
        <p className="lede">
          Sign in to keep your simulator wallet, stock replays and backtests in your account and
          open them on any device. Without an account they stay in this browser; when you sign in,
          they move to your account.
        </p>
      </header>
      <AuthForm googleFailed={googleFailed} />
    </div>
  );
}

function Profile({ user }: { user: User }) {
  const { signOut, expired } = useAuth();
  const [data, setData] = useState<{ wallets: WalletSummary[]; runs: RunSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([getMyWallets(), getMyBacktests()])
      .then(([wallets, runs]) => active && setData({ wallets, runs }))
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.body.code === "signed_out") return expired();
        setError(err instanceof ApiError ? err.message : "Could not load your data");
      });
    return () => {
      active = false;
    };
  }, [expired]);

  const simulator = data?.wallets.find((w) => w.key === SIM_STORAGE_KEY);
  const replays = (data?.wallets ?? []).flatMap((w) => {
    const of = parseBacktestKey(w.key);
    return of ? [{ ...w, ...of, reached: w.date }] : [];
  });

  return (
    <>
      <header className="profile-head">
        <span className="avatar avatar-lg" aria-hidden="true">
          {(user.name ?? user.email).slice(0, 2).toUpperCase()}
        </span>
        <div>
          <h1>{user.name ?? "Profile"}</h1>
          <p className="muted">{user.email}</p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() =>
            signOut().catch(() => setError("Could not sign you out. Check your connection."))
          }
        >
          Sign out
        </button>
      </header>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {!data && !error && <p className="muted">Loading your trading data…</p>}
      {data && (
        <>
          <section className="card" data-testid="profile-simulator">
            <div className="card-head">
              <h2>Simulator wallet</h2>
              {simulator && <Link href="/simulator/wallet">Trades and daily results</Link>}
            </div>
            {simulator ? (
              <dl className="stats num">
                <Stat label="Wallet value" value={inr(simulator.equity)} />
                <Stat
                  label="Return"
                  value={pct(gain(simulator))}
                  className={tone(gain(simulator))}
                />
                <Stat label="Trades" value={String(simulator.trades)} />
                <Stat label="Played up to" value={dayLabel(simulator.date)} />
              </dl>
            ) : (
              <p className="muted">
                No simulation yet. <Link href="/simulator">Start one</Link>.
              </p>
            )}
          </section>

          <section className="card" data-testid="profile-replays">
            <div className="card-head">
              <h2>Stock replays</h2>
            </div>
            {replays.length === 0 ? (
              <p className="muted">
                None yet. <Link href="/scanner">Scan a past day</Link> and open a stock&apos;s chart
                to trade it forward.
              </p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th className="left">Stock</th>
                      <th className="left">Scan day</th>
                      <th className="left">Played up to</th>
                      <th>Trades</th>
                      <th>Wallet value</th>
                      <th>Return</th>
                    </tr>
                  </thead>
                  <tbody className="num">
                    {replays.map((r) => (
                      <tr key={r.key}>
                        <td className="left">
                          <Link
                            className="table-link"
                            href={`/scanner/backtest?${new URLSearchParams({ ticker: r.ticker, date: r.startDate })}`}
                          >
                            {r.ticker.replace(/\.NS$/, "")}
                          </Link>
                        </td>
                        <td className="left muted-cell">{r.startDate}</td>
                        <td className="left muted-cell">{r.reached}</td>
                        <td>{r.trades}</td>
                        <td>{inr(r.equity)}</td>
                        <td className={tone(gain(r))}>{pct(gain(r))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card" data-testid="profile-backtests">
            <div className="card-head">
              <h2>Strategy backtests</h2>
              {data.runs.length === 50 && <span className="muted-sm">Latest 50</span>}
            </div>
            {data.runs.length === 0 ? (
              <p className="muted">
                None yet. <Link href="/strategies">Pick a strategy</Link> to test. Backtests you run
                while signed in are listed here.
              </p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th className="left">Strategy</th>
                      <th className="left">Ticker</th>
                      <th className="left">Period</th>
                      <th className="left">Run on</th>
                      <th>Return</th>
                    </tr>
                  </thead>
                  <tbody className="num">
                    {data.runs.map((r) => (
                      <tr key={r.id}>
                        <td className="left">
                          <Link className="table-link" href={`/backtests/${r.id}`}>
                            {r.name}
                          </Link>
                        </td>
                        <td className="left">{r.ticker}</td>
                        <td className="left muted-cell">
                          {r.startDate} → {r.endDate}
                        </td>
                        <td className="left muted-cell">{r.createdAt.slice(0, 10)}</td>
                        <td className={tone(r.totalReturnPct ?? 0)}>
                          {r.status === "completed"
                            ? pct(r.totalReturnPct)
                            : r.status === "failed"
                              ? "Failed"
                              : "Running"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd className={className}>{value}</dd>
    </div>
  );
}
