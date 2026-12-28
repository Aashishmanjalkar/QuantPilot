"use client";

import { useSyncExternalStore } from "react";
import { dismissWalletNotices, onWalletNotice, walletNotice } from "@/lib/walletSync";

/** Tells a signed-in user when a wallet could not be saved, or changed elsewhere. */
export function AccountNotice() {
  const notice = useSyncExternalStore(onWalletNotice, walletNotice, () => null);
  if (!notice) return null;
  return (
    <div className="account-notice" role="status">
      <span>{notice}</span>
      <button type="button" className="btn-quiet" onClick={dismissWalletNotices}>
        Dismiss
      </button>
    </div>
  );
}
