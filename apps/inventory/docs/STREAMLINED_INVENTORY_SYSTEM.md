# Streamlined Inventory Management System

The single process for how 777 LIQUOR inventory data flows from Clover to the
website and into Toast — repair, maintenance, auto-matching, showcasing, and
clean-data export. This document is the source of truth for the process; the
Inventory Project Workbench (space) implements it, and this repo
(`apps/inventory/`, deployed to inventory.777liquor.com) carries it.

## The flow

```
Clover → Ingest → Repair → Auto-match → Publish gate → Website (Cooler Door)
                                                    ↘ Toast Retail export
        ↑________ continuous maintenance loop ________|
```

Every item in the Workbench shows its stage, what is blocking it, and what
happens next. The owner only handles exceptions in the Review Queue — nothing
else needs manual work.

### 1. Ingest
- Clover API pull (read-only; token stays in the Secure Vault) or Clover
  export upload (CSV/XLSX, flexible headers).
- Source rows are stored immutably. Originals are never edited in place.
- Daily Clover refresh re-pulls the catalog so new/changed items land as a
  fresh batch.

### 2. Repair
- Canonical name format: **Brand + Product + Size + Pack**. Capitalization and
  size are normalized; spelling is verified, not guessed.
- UPC is the primary key: check digit is validated on every import, and
  UPC/size mismatches are flagged for a shelf re-scan instead of being
  silently fixed (example: a UPC recorded as 750ml that actually belongs to
  the 1L bottle).
- Duplicates are detected on UPC **and** fuzzy name+size, then merged or
  archived — never left as two live records for one product.
- Missing fields (cost, size, pack, image, supplier) are marked missing and
  routed to auto-matching. Unverified fields stay blank and flagged; no data
  is invented.

### 3. Auto-matching (enrichment cascade)
Runs **continuously, not nightly**: an hourly scheduled run processes the
next batch of 25 items with missing data, around the clock, until the queue
is clear.

For each missing field separately:
1. **Vendor sites first** — Southern Glazer's Proof, Johnson Brothers Hub,
   SipMarket, DSDLink (Odom). A vendor hit also records the Toast Retail
   `Supplier` and `Supplier_Item_ID`.
2. **Google/web as backup** for that field only.

Rules:
- A fix auto-applies only when a source verifies it above the confidence
  gate; the rule/source is logged for every change.
- Anything below the gate goes to the **Review Queue** as a proposal, with a
  per-item auto-fix button. Duplicate pairs and bad UPCs always need an
  individual decision.
- Login-only data (case costs, supplier item IDs, some images) completes in
  an asynchronous vendor-portal pass and can land shortly after a batch run
  reports finished.
- Known source limits: DSDLink search does not accept UPCs (its finds are
  name+size, Medium confidence, and it exposes no image URLs — images for
  those items come from the Google backup, never guessed).

### 4. Maintenance
- Full change log per item and per rule, so any fix can be traced to its
  source.
- A publish snapshot is taken before every publish; any publish can be
  rolled back to its snapshot.
- Re-runs are idempotent: re-processing an item never duplicates it or
  re-applies a logged fix.
- Pricing guardrails (never bypassed by any stage):
  - Current prices are **never overwritten**. Suggested prices stay separate
    and apply only after the owner previews them.
  - Johnson Brothers items are priced from the Honolulu market (List)
    anchor, never from the store's discounted paid cost, with a hard floor
    of >30% profit over actual cost.
  - All other vendors: unit cost × 1.30 + $0.06/container HI-5, rounded up
    to the next dollar.

### 5. Publish gate + preview diff
An item may publish only if it has: price, size, category, and a product
image, and its cost is below its price. Blocked items stay in the queue with
the blocking reason shown.

Before anything publishes, the owner sees a preview diff — added / changed /
removed counts with the items listed — and confirms. The pre-publish
snapshot makes the publish reversible.

### 6. Showcase on the website
- Only clean, gate-passing items feed the website catalog (the Cooler Door
  page on 777liquor.com, which mirrors the inventory spreadsheet — the sheet
  remains the single source of truth for that page).
- Card standard (visual cleanup, in progress): same-size product image on a
  white background, brand logo small in a corner (logos are never the main
  image), item name capped at two lines, size/pack shown as a pill, one
  consistent price style.
- Navigation: search first, then category filters (Beer / Wine / Spirits /
  RTD / Seltzer); $0-price and out-of-stock items hidden by default; images
  lazy-loaded as compressed thumbnails so the full catalog stays fast; an
  "Updated <date>" freshness note is shown.

### 7. Clean data into Toast
- Toast receives the clean, gated data as a **validated Toast Retail import
  file** (CSV) generated from the Workbench: name, UPC, price, cost,
  category, quantity, and the exact Toast columns `Supplier` and
  `Supplier_Item_ID`.
- There is **no direct Toast API push**: Toast authenticates with a client
  ID + client secret pair and the store's Toast API access page currently
  returns 403 (an administrator must unlock it). Until that changes, the
  import file is the route — it is labeled that way everywhere, never
  described as an API sync.
- Clover remains the live sales POS; Toast is inventory/Retail-side.

## Status (2026-12-01)

| Piece | State |
|---|---|
| Workbench pipeline, Review Queue, publish + rollback | Live |
| Vendor auto-fix (4 portals + Google backup) | Live |
| Continuous hourly auto-batch (25 items/run) | Live — scheduled |
| Missing-cost items | 1,374 remaining (from 1,423; 49 priced via portals) |
| Suggested prices | 2,513, held separate from current prices |
| Cooler Door catalog | 1,079 items live |
| Publish gate + preview diff | In build in the Workbench |
| Cooler Door card cleanup | Queued after the publish gate |
| Toast Retail export | Live (import file; no direct API) |
