"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { initials } from "@/lib/format";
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
      {user ? (
        <span className="avatar avatar-sm" aria-hidden="true">
          {initials(user)}
        </span>
      ) : (
        <Icon name="user" />
      )}
      {user === null ? "Sign in" : "Profile"}
    </Link>
  );
}
