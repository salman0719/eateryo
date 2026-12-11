import type { NextConfig } from "next";

/**
 * Security headers. Deliberately narrow:
 *
 * - No `script-src` policy here. A correct script CSP for Next needs a
 *   per-request nonce (and a nonce forces dynamic rendering), which is a
 *   bigger change than this launch needs. `frame-ancestors`/`base-uri`/
 *   `object-src`/`form-action` are the parts that cannot break the app, and
 *   they close the clickjacking and injected-base-tag holes.
 * - HSTS only in production: sending it from localhost would pin `http://`
 *   for every other dev server on the machine.
 * - `X-Frame-Options` stays alongside `frame-ancestors` for older browsers.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  },
];

if (process.env.NODE_ENV === "production") {
  securityHeaders.push({
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  });
}

const nextConfig: NextConfig = {
  // LAN two-device pass: the phone loads dev chunks from this host, which
  // Next treats as cross-origin without an entry here (dev only).
  allowedDevOrigins: ["192.168.1.107"],
  cacheComponents: true,
  partialPrefetching: true,
  // `next upgrade --agent=security` records its intent here so a later run can
  // see this app asks for security-only patch upgrades.
  experimental: {
    agentUpgrade: "security",
  },
  // Do not advertise the framework on every response.
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  /**
   * Tables moved into Settings, so the old address is a permanent signpost to
   * the QR tab. It lives here rather than in a page: a config redirect is a
   * real HTTP redirect on first load, and in-app navigation already maps the
   * path in `parseAppRoute`.
   */
  async redirects() {
    return [{ source: "/tables", destination: "/settings#tables-qr", permanent: false }];
  },
  // Every screen URL is a real route (src/app/menus, …) that server-renders
  // the right shell — rewrites to "/" made hard loads flash the capture
  // screen first, since "/" is prerendered as one static page.
};

export default nextConfig;
