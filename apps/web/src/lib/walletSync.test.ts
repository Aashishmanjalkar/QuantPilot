import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { createSim, type Sim } from "./simulator";
import { AccountWallet, type WalletApi } from "./walletSync";

const sim = (cash: number): Sim => ({
  ...createSim({ startDate: "2021-01-01", capital: 100, costPct: 0 }),
  cash,
});
const fail = (code: string) => new ApiError({ code, message: code });

/** A server with one wallet, applying the revision rule. */
function server(initial: Sim | null = null) {
  const state = { sim: initial, revision: initial ? "r0" : null, saves: 0 };
  const check = (revision: string | null) => {
    if (revision !== state.revision) throw fail("wallet_changed");
  };
  const api = {
    get: vi.fn<WalletApi["get"]>(async () => {
      if (!state.sim) throw fail("not_found");
      return { data: state.sim, revision: state.revision! };
    }),
    put: vi.fn<WalletApi["put"]>(async (_key, data, revision) => {
      check(revision);
      state.sim = data;
      return (state.revision = `r${++state.saves}`);
    }),
    remove: vi.fn<WalletApi["remove"]>(async (_key, revision) => {
      check(revision);
      state.sim = state.revision = null;
    }),
  };
  const notices = new Set<string | null>();
  const wallet: AccountWallet = new AccountWallet(
    "qp-sim-v1",
    api,
    () => notices.add(wallet.notice),
    1,
  );
  return { state, api, wallet, notices };
}
const settled = (w: AccountWallet) => vi.waitFor(() => expect(w.unsaved).toBe(false));

describe("AccountWallet", () => {
  it("loads the stored wallet, or null when there is none", async () => {
    const some = server(sim(5));
    expect(some.wallet.sim).toBeUndefined();
    await some.wallet.load();
    expect(some.wallet.sim?.cash).toBe(5);
    const none = server();
    await none.wallet.load();
    expect(none.wallet.sim).toBeNull();
  });

  it("shows changes at once and saves the newest one last", async () => {
    const { wallet, state, api } = server();
    await wallet.load();
    for (const cash of [1, 2, 3, 4]) wallet.set(sim(cash));
    expect(wallet.sim?.cash).toBe(4);
    expect(wallet.unsaved).toBe(true);
    await settled(wallet);
    expect(state.sim?.cash).toBe(4);
    expect(api.put.mock.calls.length).toBeLessThan(4);
  });

  it("deletes a reset wallet and can start a new one", async () => {
    const { wallet, state } = server(sim(5));
    await wallet.load();
    wallet.set(null);
    await settled(wallet);
    expect(state.sim).toBeNull();
    wallet.set(sim(7));
    await settled(wallet);
    expect(state.sim?.cash).toBe(7);
  });

  it("retries after a network failure without losing the change", async () => {
    const { wallet, state, api, notices } = server();
    await wallet.load();
    api.put.mockRejectedValueOnce(fail("network_error"));
    wallet.set(sim(8));
    await settled(wallet);
    expect([...notices].join()).toContain("Trying again");
    expect(state.sim?.cash).toBe(8);
    expect(wallet.notice).toBeNull();
  });

  it("shows the other tab's version instead of overwriting it", async () => {
    const { wallet, state } = server(sim(5));
    await wallet.load();
    state.sim = sim(50);
    state.revision = "other-tab";
    wallet.set(sim(6));
    await settled(wallet);
    expect(state.sim.cash).toBe(50);
    expect(wallet.sim?.cash).toBe(50);
    expect(wallet.notice).toContain("another tab or device");
    // The reloaded wallet can be changed again.
    wallet.set(sim(51));
    await settled(wallet);
    expect(state.sim.cash).toBe(51);
  });

  it("carries on when a save went through but its answer was lost", async () => {
    const { wallet, state, api } = server(sim(5));
    await wallet.load();
    api.put.mockImplementationOnce(async (_key, data) => {
      state.sim = data;
      state.revision = "stored";
      wallet.set(sim(7)); // the user moves on meanwhile
      throw fail("network_error");
    });
    wallet.set(sim(6));
    await settled(wallet);
    expect(state.sim?.cash).toBe(7);
    expect(wallet.sim?.cash).toBe(7);
    expect(wallet.notice).toBeNull();
  });

  it("writes nothing after it is closed", async () => {
    const { wallet, state, api } = server();
    await wallet.load();
    api.put.mockImplementationOnce(async () => {
      wallet.close();
      throw fail("network_error");
    });
    wallet.set(sim(6));
    await new Promise((r) => setTimeout(r, 30));
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(state.sim).toBeNull();
  });

  it("keeps the change after the session ends and saves it on the next load", async () => {
    const { wallet, state, api } = server(sim(5));
    await wallet.load();
    api.put.mockRejectedValueOnce(fail("signed_out"));
    wallet.set(sim(6));
    await vi.waitFor(() => expect(wallet.notice).toContain("Sign in again"));
    expect(wallet.unsaved).toBe(true);
    await wallet.load();
    expect(state.sim?.cash).toBe(6);
    expect(wallet.notice).toBeNull();
  });
});
