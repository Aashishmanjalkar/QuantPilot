import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// The Worker serves the API on its own origin (worker.ts), so the API address is empty.
export default {
  ...defineCloudflareConfig(),
  buildCommand: "pnpm build:next-cloudflare",
};
