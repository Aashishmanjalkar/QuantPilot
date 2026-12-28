"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getSession, signOut as endSession, type User } from "@/lib/api";
import { forgetWallets, hasUnsavedWallets, importLocalWallets } from "@/lib/walletSync";

interface Auth {
  /** `undefined` until known; null when signed out. */
  user: User | null | undefined;
  /** Whether the server offers Google sign-in. */
  google: boolean;
  /** Call after a sign-in succeeded. */
  welcome(user: User): Promise<void>;
  signOut(): Promise<void>;
  /** Call when the server says the session has ended. Unsaved wallets are kept. */
  expired(): void;
}

const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth needs an AuthProvider");
  return auth;
}

/**
 * The signed-in user's ID in this browser. It tells "signed out" from "API unreachable",
 * and tells other tabs that the account changed.
 */
const HINT_KEY = "qp-signed-in";
const RETRY_MS = 5_000;

function setHint(userId: string | null) {
  try {
    if (userId) localStorage.setItem(HINT_KEY, userId);
    else localStorage.removeItem(HINT_KEY);
  } catch {
    // Storage unavailable: only the hint is lost.
  }
}
function hasHint(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) !== null;
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [google, setGoogle] = useState(false);
  const lastUser = useRef<string | null>(null);

  // Import before publishing the user, so the pages load wallets that are complete.
  const welcome = useCallback(async (next: User) => {
    if (lastUser.current && lastUser.current !== next.id) forgetWallets();
    lastUser.current = next.id;
    setHint(next.id);
    await importLocalWallets().catch(() => {});
    setUser(next);
  }, []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      try {
        const session = await getSession();
        if (!active) return;
        setGoogle(session.google);
        if (session.user) await welcome(session.user);
        else {
          setHint(null);
          setUser(null);
        }
      } catch {
        if (!active) return;
        // Someone signed in must not be handed an empty guest wallet while the API is down.
        if (hasHint()) timer = setTimeout(check, RETRY_MS);
        else setUser(null);
      }
    }
    void check();
    const warn = (e: BeforeUnloadEvent) => {
      if (hasUnsavedWallets()) e.preventDefault();
    };
    // Signed in, out or over in another tab: this page's data belongs to the old state.
    const onStorage = (e: StorageEvent) => {
      if (e.key === HINT_KEY && e.oldValue !== e.newValue) {
        forgetWallets();
        window.location.reload();
      }
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("storage", onStorage);
    };
  }, [welcome]);

  const signOut = useCallback(async () => {
    if (hasUnsavedWallets() && !window.confirm("Your last changes are not saved. Sign out anyway?"))
      return;
    await endSession();
    setHint(null);
    forgetWallets();
    setUser(null);
  }, []);
  const expired = useCallback(() => {
    setHint(null);
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, google, welcome, signOut, expired }),
    [user, google, welcome, signOut, expired],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
