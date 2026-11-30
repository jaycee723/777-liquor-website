import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// The SSR bundle runs in a Cloudflare Worker, but Vite's SSR resolution
// picks @firebase/firestore's *Node* build (dist/index.node.mjs), which
// loads its RPC definitions through @grpc/proto-loader -> protobufjs code
// generation (`new Function`). Workers forbid code generation, so every
// SSR page crashed with HTTP 500 (EvalError). Force the browser build
// (WebChannel transport, no proto-loader) in the server bundle instead.
const FIRESTORE_BROWSER_BUILD = join(
  dirname(createRequire(import.meta.url).resolve("@firebase/firestore/package.json")),
  "dist/index.esm.js",
);

// The vendored @higgsfield/quanta components import their glyphs from the private
// Nexus-only `@higgsfield-ai/icons`. Generated sites build on the PUBLIC npm
// registry, so we redirect every `@higgsfield-ai/icons/*` import to a Material
// Symbols shim instead (see src/lib/quanta-material-icons.ts). tsconfig.json has
// the matching `paths` entry so type-checking resolves it too.
const QUANTA_ICONS_SHIM = fileURLToPath(
  new URL("./src/lib/quanta-material-icons.ts", import.meta.url),
);

export default defineConfig(({ mode }) => {
  return {
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
    },
    resolve: {
      alias: [
        { find: /^@higgsfield-ai\/icons(\/.*)?$/, replacement: QUANTA_ICONS_SHIM },
        // See FIRESTORE_BROWSER_BUILD above: keep the Node (grpc/proto-loader)
        // build of Firestore out of every bundle; the browser build is what
        // the client uses anyway.
        { find: /^@firebase\/firestore$/, replacement: FIRESTORE_BROWSER_BUILD },
        { find: /^firebase\/firestore$/, replacement: FIRESTORE_BROWSER_BUILD },
      ],
    },
    // The server bundle runs as a Cloudflare Worker — there is no node_modules
    // at runtime. Vite's default SSR build leaves npm deps as bare external
    // imports (h3, react, @tanstack/*, seroval, …), which resolve on a Node
    // server but throw "No such module" in a Worker. Bundle them all in.
    // (node: builtins stay external — nodejs_compat provides them.)
    ssr: {
      ...(mode === "production" ? { noExternal: true } : {}),
      // `cloudflare:workers` is a workerd runtime built-in that exposes the Worker
      // env / bindings (D1 `DB`, R2 `STORAGE`). Like node: builtins it must NOT be
      // bundled; the runtime provides it. (`ssr.external` is typed string[].)
      external: ["cloudflare:workers"],
    },
    // Pre-bundle all client dependencies upfront on dev server startup.
    // Without this, route-level imports (firebase/*, lucide-react, xlsx, etc.)
    // are discovered lazily on first load, triggering a mid-load dep re-bundle
    // that returns HTTP 504 (Outdated Optimize Dep) and causes
    // `TypeError: Importing a module script failed` in iframe previews where
    // HMR full-reload is disabled.
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/react-router > @tanstack/react-store",
        "firebase/app",
        "firebase/auth",
        "firebase/firestore",
        "lucide-react",
        "xlsx",
      ],
    },
    environments: {
      client: {
        build: {
          rollupOptions: {
            input: {
              index: "virtual:tanstack-start-client-entry",
            },
          },
        },
      },
      ssr: {
        build: {
          rollupOptions: {
            input: {
              server: "virtual:tanstack-start-server-entry",
            },
          },
        },
      },
    },
    build: {
      // Keep `cloudflare:*` external in the SSR rollup pass too — `noExternal`
      // above would otherwise try to resolve+bundle it and fail.
      rollupOptions: { external: [/^cloudflare:/] },
    },
    plugins: [
      // Material Symbols SVGs (the app icon set) import as React components via
      // `?react`. `icon: true` sizes them 1em; fill is forced to currentColor so
      // they color like text (the raw SVGs have no fill attribute). Keep the
      // viewBox so CSS sizing scales the glyph.
      svgr({
        svgrOptions: {
          icon: true,
          svgProps: { fill: "currentColor" },
          svgoConfig: {
            plugins: [{ name: "preset-default", params: { overrides: { removeViewBox: false } } }],
          },
        },
      }),
      // TanStack Start plugin must run before React's plugin.
      //
      // SSR build: `vite build` emits a Workers-shaped server bundle
      // (dist/server/server.js — `export default { fetch }`) plus dist/client
      // (hashed static assets). The platform publishes that as a per-tenant
      // Worker on Workers for Platforms, served at <sub>.higgsfield.app/ (host
      // root, so Vite's default base "/" — no base-path juggling).
      //
      // Rendering happens on the server per request, so site code must be
      // SSR-safe: never touch browser-only globals (window, document,
      // localStorage, navigator) during render or at module top level — only
      // inside effects/handlers, or guarded with `typeof window !== "undefined"`.
      tanstackStart({
        server: { entry: "server" },
      }),
      react(),
      tailwindcss(),
      tsconfigPaths(),
    ],
  };
});
