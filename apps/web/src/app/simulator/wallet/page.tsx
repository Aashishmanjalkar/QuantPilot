import Link from "next/link";
import { WalletView } from "./WalletView";

export default function WalletPage() {
  return (
    <>
      <Link href="/simulator" className="back">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
        Simulator
      </Link>
      <header className="page-head">
        <h1>Wallet</h1>
        <p className="lede">
          Your virtual wallet so far: what you booked, what is still open, and how every trading day
          went.
        </p>
      </header>
      <WalletView />
    </>
  );
}
