import { Link } from "@tanstack/react-router";
import { Barcode, Boxes, FileSpreadsheet, Layers, ShieldCheck } from "lucide-react";
import { STORE } from "../lib/store-info";

const PLANNED_TOOLS = [
  {
    icon: FileSpreadsheet,
    title: "Spreadsheet Import & Diff",
    description:
      "Compare original vs. updated Clover or Excel files, preview price changes, and strip unpriced or duplicate rows automatically.",
  },
  {
    icon: Barcode,
    title: "UPC Barcode Size Lookup",
    description:
      "Match UPC codes from a separate reference sheet or barcode column to automatically resolve missing pack and bottle sizes.",
  },
  {
    icon: Layers,
    title: "Live Cooler Door Sync",
    description:
      "Push cleaned, normalized pricing and stock changes directly to the public Cooler Door tabs in one click.",
  },
  {
    icon: ShieldCheck,
    title: "Staff Access Controls",
    description:
      "Dedicated store owner sign-in isolated from the public storefront at inventory.777liquor.com.",
  },
] as const;

/**
 * Placeholder view for the dedicated `inventory.777liquor.com` store portal.
 * Rendered both at `/inventory-management` and at the root of `inventory.777liquor.com`.
 */
export function InventoryManagementView() {
  return (
    <div className="min-h-dvh bg-[#070D14] text-slate-100 flex flex-col">
      {/* Minimal Portal Top Bar */}
      <header className="border-b border-slate-800/90 bg-[#0B1220]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-400/10 text-cyan-300">
              <Boxes className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="font-display text-sm font-extrabold tracking-tight text-slate-100">
                777 Liquor · Inventory Management
              </p>
              <p className="font-mono text-xs text-cyan-400">inventory.777liquor.com</p>
            </div>
          </div>

          <a
            href={STORE.url}
            className="inline-flex min-h-9 items-center rounded-xl border border-slate-700 bg-[#111B2B] px-3.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-300"
          >
            ← Back to 777liquor.com
          </a>
        </div>
      </header>

      {/* Main Placeholder Workspace */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-5 py-12 sm:px-8 sm:py-16">
        <section className="max-w-3xl">
          <p className="font-mono text-xs font-semibold tracking-[0.14em] text-cyan-400 uppercase">
            Dedicated Store Portal · Coming Soon
          </p>
          <h1 className="mt-3 font-display text-4xl font-extrabold tracking-tight text-slate-100 text-balance sm:text-5xl">
            Inventory <span className="text-cyan-400">Management.</span>
          </h1>
          <p className="mt-4 text-base leading-relaxed text-slate-400 sm:text-lg">
            This dedicated portal at{" "}
            <span className="font-mono text-slate-200">inventory.777liquor.com</span> is being built
            for 777 Liquor staff to manage Cooler Door spreadsheets, UPC lookups, and live in-store
            pricing in one place.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              to="/cooler-door"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-cyan-400 px-5 text-sm font-bold text-[#06131D] transition hover:bg-cyan-300"
            >
              Open Cooler Door &amp; Sheet Updater →
            </Link>
            <Link
              to="/brands"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-700 bg-[#111B2B] px-5 text-sm font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-300"
            >
              View In-Stock Brands
            </Link>
          </div>
        </section>

        {/* Planned Portal Modules */}
        <section
          aria-label="Planned Inventory Management tools"
          className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2"
        >
          {PLANNED_TOOLS.map((tool) => {
            const Icon = tool.icon;
            return (
              <div
                key={tool.title}
                className="rounded-2xl border border-slate-800 bg-[#0D1624] p-6"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700/80 bg-[#111B2B] text-cyan-400">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="mt-4 font-display text-lg font-bold text-slate-100">{tool.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">{tool.description}</p>
              </div>
            );
          })}
        </section>
      </main>

      <footer className="border-t border-slate-800/80 bg-[#0B1220] px-5 py-5 text-center text-xs text-slate-500">
        {STORE.name} · Honolulu, HI · Portal URL:{" "}
        <span className="font-mono text-slate-400">https://inventory.777liquor.com</span>
      </footer>
    </div>
  );
}
