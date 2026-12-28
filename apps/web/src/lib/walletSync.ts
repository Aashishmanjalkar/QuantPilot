import { simStateSchema } from "@quantpilot/shared";
import { ApiError, deleteWallet, getMyWallets, getWallet, putWallet } from "./api";
import { loadSim, localWalletKeys, saveSim } from "./simStore";
import type { Sim } from "./simulator";

const RETRY_MS = 5_000;

export interface WalletApi {
  get(key: string): Promise<{ data: Sim; revision: string }>;
  put(key: string, data: Sim, revision: string | null): Promise<string>;
  remove(key: string, revision: string): Promise<unknown>;
}

/** Text that is equal for equal wallets, whatever order their fields came in. */
const canonical = (sim: Sim) => JSON.stringify(simStateSchema.parse(sim));

const codeOf = (err: unknown) => (err instanceof ApiError ? err.body.code : null);
/** Failures that pass by themselves: the network, or a server error. */
const isTransient = (err: unknown) =>
  !(err instanceof ApiError) ||
  ["network_error", "http_error", "internal_error"].includes(err.body.code);

/**
 * One wallet of a signed-in user. Changes show at once and are saved in order in the
 * background; while a save is running, only the newest later state is kept. Every save
 * names the revision it builds on, so a wallet changed in another tab or device is loaded
 * again instead of being overwritten.
 */
export class AccountWallet {
  /** `undefined` until loaded; null when there is no such wallet. */
  sim: Sim | null | undefined = undefined;
  /** Something the user should know about loading or saving. */
  notice: string | null = null;

  private revision: string | null = null;
  private dirty = false;
  private saving = false;
  /** The last save failed for good; the next change or load tries again. */
  private stuck = false;
  private closed = false;
  /** A save that failed without an answer: the server may have stored it all the same. */
  private uncertain: Sim | null = null;
  private working: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly key: string,
    private readonly api: WalletApi,
    private readonly onChange: () => void = () => {},
    private readonly retryMs = RETRY_MS,
  ) {}

  get unsaved(): boolean {
    return this.dirty || this.saving;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Reads the stored wallet, unless this one has changes that still have to be saved. */
  load(): Promise<void> {
    return this.start(this.dirty ? () => this.save() : () => this.read());
  }

  set(next: Sim | null): void {
    this.sim = next;
    this.dirty = true;
    this.emit();
    void this.start(() => this.save());
  }

  /** Stops all work: a later retry could otherwise write into the next user's account. */
  close(): void {
    this.closed = true;
  }

  private start(work: () => Promise<void>): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (!this.working) {
      this.stuck = false;
      this.working = work().finally(() => {
        this.working = null;
        this.emit();
        // A change that arrived just as the work ended.
        if (this.dirty && !this.stuck) void this.start(() => this.save());
      });
    }
    return this.working;
  }

  private async read(): Promise<void> {
    while (!this.closed) {
      try {
        const stored = await this.api.get(this.key);
        this.accept(stored.data, stored.revision);
        return;
      } catch (err) {
        if (codeOf(err) === "not_found") return this.accept(null, null);
        this.fail(err, "Could not load your wallet");
        if (!isTransient(err)) return;
        await this.pause();
      }
    }
  }

  private accept(sim: Sim | null, revision: string | null) {
    this.revision = revision;
    this.notice = null;
    if (!this.dirty) this.sim = sim;
  }

  private async save(): Promise<void> {
    this.saving = true;
    try {
      while (this.dirty && !this.stuck && !this.closed) await this.saveOnce();
    } finally {
      this.saving = false;
    }
  }

  private async saveOnce(): Promise<void> {
    const sim = this.sim ?? null;
    this.dirty = false;
    try {
      if (sim) this.revision = await this.api.put(this.key, sim, this.revision);
      else if (this.revision !== null) {
        await this.api.remove(this.key, this.revision);
        this.revision = null;
      }
      this.uncertain = null;
      this.notice = null;
    } catch (err) {
      if (codeOf(err) === "wallet_changed") return this.resolveConflict(sim);
      this.dirty = true;
      this.fail(err, "Your last changes are not saved");
      if (isTransient(err)) {
        this.uncertain ??= sim;
        await this.pause();
      } else this.stuck = true;
    }
  }

  private async resolveConflict(sim: Sim | null): Promise<void> {
    const attempt = this.uncertain;
    this.uncertain = null;
    const latest = this.dirty ? (this.sim ?? null) : sim;
    this.dirty = false; // moves made on top of an outdated wallet are dropped...
    await this.read();
    if (attempt && this.sim && canonical(attempt) === canonical(this.sim)) {
      // ...but this is our own earlier save, whose answer was lost: carry on from it.
      this.sim = latest;
      this.dirty = true;
      return;
    }
    this.notice = "This wallet was changed in another tab or device. The latest version is shown.";
  }

  private fail(err: unknown, what: string) {
    this.notice =
      codeOf(err) === "signed_out"
        ? `${what}: your session has ended. Sign in again to continue.`
        : isTransient(err)
          ? `${what}. Trying again…`
          : `${what}: ${(err as ApiError).message}`;
    this.emit();
  }

  private pause = () => new Promise<void>((r) => setTimeout(r, this.retryMs));

  private emit() {
    for (const l of this.listeners) l();
    this.onChange();
  }
}

// Wallets stay in memory between pages, so leaving a page never loses an unfinished save.
const wallets = new Map<string, AccountWallet>();
const noticeListeners = new Set<() => void>();
const serverWallets: WalletApi = { get: getWallet, put: putWallet, remove: deleteWallet };

export function accountWallet(userId: string, key: string): AccountWallet {
  const id = `${userId}|${key}`;
  let wallet = wallets.get(id);
  if (!wallet) {
    wallet = new AccountWallet(key, serverWallets, () => noticeListeners.forEach((l) => l()));
    wallets.set(id, wallet);
  }
  return wallet;
}

/** After signing out: the next user of this page must not see these. */
export function forgetWallets(): void {
  for (const w of wallets.values()) w.close();
  wallets.clear();
  noticeListeners.forEach((l) => l());
}

export const hasUnsavedWallets = () => [...wallets.values()].some((w) => w.unsaved);
export const walletNotice = () =>
  [...wallets.values()].find((w) => w.notice !== null)?.notice ?? null;
export function dismissWalletNotices(): void {
  for (const w of wallets.values()) w.notice = null;
  noticeListeners.forEach((l) => l());
}
export function onWalletNotice(listener: () => void): () => void {
  noticeListeners.add(listener);
  return () => void noticeListeners.delete(listener);
}

/**
 * Moves wallets made before signing in from this browser into the account. One the account
 * already has stays in the browser, where it shows again after signing out.
 */
export async function importLocalWallets(): Promise<void> {
  const keys = localWalletKeys();
  if (keys.length === 0) return;
  const stored = new Set((await getMyWallets()).map((w) => w.key));
  for (const key of keys) {
    const sim = loadSim(key);
    if (!sim || stored.has(key)) continue;
    try {
      await putWallet(key, sim, null);
      saveSim(null, key);
    } catch {
      // Still in the browser; the next visit tries again.
    }
  }
}
