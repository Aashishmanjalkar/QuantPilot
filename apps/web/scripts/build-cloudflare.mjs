// `next build` with an empty API address: on Cloudflare the API shares the site's origin.
// A script because setting a variable inline differs between Windows and Linux shells.
import { spawnSync } from "node:child_process";

const { status } = spawnSync("next build", {
  shell: true,
  stdio: "inherit",
  env: { ...process.env, NEXT_PUBLIC_API_URL: "" },
});
process.exit(status ?? 1);
