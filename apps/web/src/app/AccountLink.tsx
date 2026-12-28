"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { Icon } from "./Icon";

/** Top-bar entry to the profile page, where signing in happens too. */
export function AccountLink() {
  const { user } = useAuth();
  const active = usePathname() === "/profile";
  return (
    <Link
      href="/profile"
      className={`account-link${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
    >
      <Icon name="user" />
      {user === null ? "Sign in" : "Profile"}
    </Link>
  );
}
