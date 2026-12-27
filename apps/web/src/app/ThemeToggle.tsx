"use client";

import { Icon } from "./Icon";

const STORAGE_KEY = "qp-theme";

/** Switches between light and dark. Light is the default; the inline script in the layout
 * applies a stored choice before first paint, and CSS shows the current theme's icon. */
export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage unavailable (private mode): the choice lasts for this page only.
    }
  }

  return (
    <button
      type="button"
      className="icon-btn theme-toggle"
      aria-label="Toggle theme"
      onClick={toggle}
    >
      <Icon name="sun" />
      <Icon name="moon" />
    </button>
  );
}
