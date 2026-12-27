import Link from "next/link";
import { WalletView } from "./WalletView";
import { Icon } from "../../Icon";

export default function WalletPage() {
  return (
    <>
      <Link href="/simulator" className="back">
        <Icon name="back" size={14} />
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
