import { createFileRoute, Link } from "@tanstack/react-router";
import { RotateCcw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BrandLogo } from "../components/brand-logo";
import { KegModal } from "../components/KegModal";
import { SiteFooter } from "../components/SiteFooter";
import { SiteHeader } from "../components/SiteHeader";
import catalogData from "../data/cooler-door-items.json";
import { normalizeCategory, normalizeInventoryText, type InventoryItem } from "../lib/inventory";
import { STORE } from "../lib/store-info";
import { fetchFirestoreInventory } from "../services/inventory.service";
import "../home-refresh.css";

type InventoryBrandSummary = {
  brand: string;
  category: string;
  itemCount: number;
};

const INITIAL_ITEMS: InventoryItem[] = (catalogData.items as InventoryItem[]).map((item) => ({
  id: item.id,
  name: item.name,
  brand: item.brand,
  category: normalizeCategory(item.category),
  size: item.size,
  price: item.price,
}));

export const Route = createFileRoute("/brands")({
  head: () => ({
    meta: [
      { title: "In-Stock Brand Logos — 777 Liquor · Honolulu" },
      {
        name: "description",
        content:
          "Browse alcohol brands currently stocked in 777 Liquor's Cooler Door inventory across beer, spirits, ready-to-drink, and wine.",
      },
    ],
    links: [{ rel: "canonical", href: `${STORE.url}/brands` }],
  }),
  component: BrandsDirectoryPage,
});

function BrandsDirectoryPage() {
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>(INITIAL_ITEMS);
  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [showKeg, setShowKeg] = useState(false);
  const openerRef = useRef<HTMLElement | null>(null);

  // Sync with live Firestore inventory if an admin has updated the catalog
  useEffect(() => {
    if (typeof window === "undefined") return;
    let active = true;
    fetchFirestoreInventory()
      .then((liveItems) => {
        if (active && liveItems.length > 0) {
          setInventoryItems(liveItems);
        }
      })
      .catch(() => {
        // Keep bundled inventory list on fallback
      });
    return () => {
      active = false;
    };
  }, []);

  // Only include brands present in the active inventory list (zero unstocked brands)
  const inventoryBrands = useMemo<InventoryBrandSummary[]>(() => {
    const map = new Map<string, InventoryBrandSummary>();
    for (const item of inventoryItems) {
      const displayBrand = normalizeInventoryText(item.brand);
      if (!displayBrand) continue;
      const key = displayBrand.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.itemCount += 1;
      } else {
        map.set(key, {
          brand: displayBrand,
          category: normalizeCategory(item.category),
          itemCount: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.brand.localeCompare(b.brand));
  }, [inventoryItems]);

  const categories = useMemo(() => {
    const order = ["Beer", "RTD", "Spirits", "Wine"];
    const unique = Array.from(new Set(inventoryBrands.map((entry) => entry.category))).sort(
      (a, b) => {
        const idxA = order.indexOf(a);
        const idxB = order.indexOf(b);
        return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB) || a.localeCompare(b);
      },
    );
    return ["All", ...unique];
  }, [inventoryBrands]);

  const filteredBrands = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inventoryBrands.filter((entry) => {
      if (selectedCategory !== "All" && entry.category !== selectedCategory) return false;
      if (q) {
        const hay = `${entry.brand} ${entry.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inventoryBrands, selectedCategory, query]);

  const hasFilters = query.trim() !== "" || selectedCategory !== "All";

  const resetFilters = () => {
    setQuery("");
    setSelectedCategory("All");
  };

  return (
    <div className="min-h-dvh bg-[#070D14] text-slate-100 flex flex-col">
      <SiteHeader
        onOpenKegModal={(opener) => {
          openerRef.current = opener;
          setShowKeg(true);
        }}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-5 py-10 sm:px-8 sm:py-12">
        {/* Page Heading */}
        <section className="flex flex-col justify-between gap-6 border-b border-slate-800/90 pb-8 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <p className="font-mono text-xs font-medium tracking-[0.14em] text-cyan-400 uppercase">
              In-Stock Cooler Door Brands
            </p>
            <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-slate-100 sm:text-5xl">
              Brands in our <span className="text-cyan-400">inventory.</span>
            </h1>
            <p className="mt-3 text-base leading-relaxed text-slate-400">
              Showing only brands currently listed in our Cooler Door inventory. Select any brand to
              view its products and current prices.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/cooler-door"
              className="inline-flex min-h-10 items-center justify-center rounded-xl bg-cyan-400 px-5 text-sm font-bold text-[#06131D] transition hover:bg-cyan-300"
            >
              Open Cooler Door →
            </Link>
          </div>
        </section>

        {/* Filter Bar */}
        <section
          aria-label="Filter in-stock alcohol brands"
          className="mt-6 rounded-2xl border border-slate-800 bg-[#0D1624] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-slate-800/80">
            {categories.map((category) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  aria-pressed={active}
                  className={`min-h-10 cursor-pointer rounded-xl px-4 text-sm font-semibold transition ${
                    active
                      ? "bg-cyan-400 text-[#06131D]"
                      : "border border-slate-800 bg-[#111B2B] text-slate-300 hover:border-slate-600 hover:text-slate-100"
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full max-w-md">
              <label htmlFor="brand-search" className="sr-only">
                Search in-stock brands
              </label>
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="brand-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search in-stock brands (e.g. Heineken, Bud Light, Tito's)…"
                className="min-h-11 w-full rounded-xl border border-slate-700/90 bg-[#070D14] pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-4 text-xs text-slate-400">
              <span className="font-mono tabular-nums">
                {filteredBrands.length} of {inventoryBrands.length} inventory brands
              </span>
              {hasFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-cyan-300 hover:text-cyan-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Brand Logo Grid (Clear Transparent Background — No White Boxes) */}
        <section aria-live="polite" className="mt-7">
          {filteredBrands.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-[#111B2B] p-10 text-center">
              <h2 className="font-display text-xl font-bold text-slate-100">
                No matching inventory brands
              </h2>
              <p className="mt-2 text-sm text-slate-400">
                Try a different brand name or reset filters to view all stocked brands.
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-5 inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-cyan-400 px-5 text-sm font-bold text-[#06131D] transition hover:bg-cyan-300"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {filteredBrands.map((entry) => (
                <Link
                  key={entry.brand}
                  to="/cooler-door"
                  search={{ category: entry.category, brand: entry.brand }}
                  className="group flex flex-col items-center rounded-2xl border border-slate-800 bg-[#111B2B] p-5 text-center transition-colors hover:border-cyan-400/60 hover:bg-[#162235]"
                >
                  <div className="flex h-20 w-full items-center justify-center bg-transparent">
                    <BrandLogo brand={entry.brand} size={76} showFallbackBadge />
                  </div>
                  <h2 className="mt-3 font-display text-sm font-bold text-slate-100 group-hover:text-cyan-300">
                    {entry.brand}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {entry.category} · {entry.itemCount} {entry.itemCount === 1 ? "item" : "items"}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>

      <KegModal open={showKeg} onClose={() => setShowKeg(false)} openerRef={openerRef} />
      <SiteFooter />
    </div>
  );
}
