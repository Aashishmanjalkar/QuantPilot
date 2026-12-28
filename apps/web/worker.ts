/**
 * Cloudflare entry point: the Next.js app, with /api passed on to the API Worker. One
 * origin for both keeps the session cookie first-party (docs/deployment.md).
 */
import { default as site } from "./.open-next/worker.js"; // from `opennextjs-cloudflare build`

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    return pathname.startsWith("/api/") ? env.API.fetch(request) : site.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<{ API: Fetcher }>;
