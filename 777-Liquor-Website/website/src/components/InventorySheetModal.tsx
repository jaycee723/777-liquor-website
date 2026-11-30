import {
  AlertCircle,
  Barcode,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type RefObject } from "react";
import { useFirebaseAuth } from "../lib/firebase-auth-context";
import {
  compareInventoryCatalogs,
  computeCatalogFingerprint,
  exportInventoryToXlsxBlob,
  mergeUpcReferenceEntries,
  parseInventoryWorkbook,
  parseUpcReferenceWorkbook,
  type InventoryCatalog,
  type InventoryItem,
} from "../lib/inventory";
import { enrichItemsWithUpcSizes, type UpcEnrichmentProgress } from "../lib/upc-lookup";
import { syncInventoryToFirestore } from "../services/inventory.service";

export type InventorySheetModalProps = {
  open: boolean;
  onClose: () => void;
  originalItems: InventoryItem[];
  originalFileName: string;
  originalUpdatedAt: string | null;
  onApplyPreview: (items: InventoryItem[], fileName: string) => void;
  onSavedToDatabase: (items: InventoryItem[]) => void;
  openerRef?: RefObject<HTMLElement | null>;
};

type ReviewTab = "changes" | "cleaned";

export function InventorySheetModal({
  open,
  onClose,
  originalItems,
  originalFileName,
  originalUpdatedAt,
  onApplyPreview,
  onSavedToDatabase,
  openerRef,
}: InventorySheetModalProps) {
  const { user, isAdmin, signInWithGoogle } = useFirebaseAuth();

  const [parsedCatalog, setParsedCatalog] = useState<InventoryCatalog | null>(null);
  const [workingItems, setWorkingItems] = useState<InventoryItem[]>([]);
  const [upcFileName, setUpcFileName] = useState<string | null>(null);
  const [upcMatchedCount, setUpcMatchedCount] = useState(0);
  const [upcLookupBusy, setUpcLookupBusy] = useState(false);
  const [upcProgress, setUpcProgress] = useState<UpcEnrichmentProgress | null>(null);
  const [upcLookupDoneCount, setUpcLookupDoneCount] = useState<number | null>(null);
  const [reviewTab, setReviewTab] = useState<ReviewTab>("changes");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingDb, setSavingDb] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const mainFileInputRef = useRef<HTMLInputElement | null>(null);
  const upcFileInputRef = useRef<HTMLInputElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const originalFingerprint = useMemo(
    () => computeCatalogFingerprint(originalItems),
    [originalItems],
  );

  const updatedFingerprint = useMemo(
    () => (workingItems.length > 0 ? computeCatalogFingerprint(workingItems) : null),
    [workingItems],
  );

  const diff = useMemo(() => {
    if (!parsedCatalog) return null;
    return compareInventoryCatalogs(
      originalItems,
      workingItems,
      originalFingerprint,
      updatedFingerprint,
    );
  }, [parsedCatalog, originalItems, workingItems, originalFingerprint, updatedFingerprint]);

  const itemsWithUpcMissingSize = useMemo(
    () => workingItems.filter((item) => Boolean(item.upc) && !item.size.trim()).length,
    [workingItems],
  );

  const totalItemsWithUpc = useMemo(
    () => workingItems.filter((item) => Boolean(item.upc)).length,
    [workingItems],
  );

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    const opener = openerRef?.current ?? null;
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      abortControllerRef.current?.abort();
      opener?.focus();
    };
  }, [open, onClose, openerRef]);

  if (!open) return null;

  const handleMainFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setErrorMessage(null);
    setSaveSuccess(null);
    setUpcLookupDoneCount(null);
    setUpcFileName(null);
    setUpcMatchedCount(0);

    try {
      const buffer = await file.arrayBuffer();
      const catalog = parseInventoryWorkbook(buffer, file.name);
      if (catalog.items.length === 0) {
        setErrorMessage(
          "No items with valid prices were found in this file. Make sure it includes Product Name and Price columns.",
        );
        setParsedCatalog(null);
        setWorkingItems([]);
        return;
      }
      setParsedCatalog(catalog);
      setWorkingItems(catalog.items);
      setReviewTab("changes");
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Could not read that spreadsheet. Please upload an .xlsx, .xls, or .csv file.",
      );
    }
  };

  const handleUpcFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || workingItems.length === 0) return;

    setErrorMessage(null);
    setSaveSuccess(null);
    setUpcLookupDoneCount(null);

    try {
      const buffer = await file.arrayBuffer();
      const refs = parseUpcReferenceWorkbook(buffer);
      if (refs.length === 0) {
        setErrorMessage(
          "No valid UPC barcodes were found in that file. Look for a column labeled UPC, Barcode, GTIN, or Product Code.",
        );
        return;
      }
      const merged = mergeUpcReferenceEntries(workingItems, refs);
      setWorkingItems(merged.items);
      setUpcFileName(file.name);
      setUpcMatchedCount(merged.matchedCount);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not read the UPC file.");
    }
  };

  const handleLookupUpcSizes = async (onlyMissingSize: boolean) => {
    if (workingItems.length === 0 || upcLookupBusy) return;
    setErrorMessage(null);
    setSaveSuccess(null);
    setUpcLookupBusy(true);
    setUpcProgress(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await enrichItemsWithUpcSizes(workingItems, {
        onlyMissingSize,
        signal: controller.signal,
        onProgress: (progress) => setUpcProgress(progress),
      });
      setWorkingItems(result.items);
      setUpcLookupDoneCount(result.enrichedCount);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "UPC lookup did not finish.");
    } finally {
      setUpcLookupBusy(false);
      abortControllerRef.current = null;
    }
  };

  const handleDownloadCleanSheet = () => {
    if (!diff || diff.finalItems.length === 0) return;
    const blob = exportInventoryToXlsxBlob(diff.finalItems);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "cooler-door-inventory.xlsx";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveToDatabase = async () => {
    if (!diff || !user || !isAdmin || savingDb) return;
    setSavingDb(true);
    setErrorMessage(null);
    setSaveSuccess(null);
    try {
      const res = await syncInventoryToFirestore(diff.finalItems, user.uid, { replaceAll: true });
      setSaveSuccess(
        `Saved ${res.written} clean items to the live Cooler Door database${res.deleted > 0 ? ` and removed ${res.deleted} old items` : ""}.`,
      );
      onSavedToDatabase(diff.finalItems);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not save inventory to the database.",
      );
    } finally {
      setSavingDb(false);
    }
  };

  const cleanedCount = parsedCatalog
    ? parsedCatalog.report.removedNoPrice.length + parsedCatalog.report.duplicatesMerged.length
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#04080F]/80 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-sheet-modal-title"
        className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-[#0B1220] text-slate-100 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 bg-[#0D1624] px-6 py-4">
          <div>
            <p className="font-mono text-xs font-medium tracking-[0.12em] text-cyan-400 uppercase">
              Cooler Door Spreadsheet Manager
            </p>
            <h2
              id="inventory-sheet-modal-title"
              className="mt-1 font-display text-xl font-bold text-slate-100"
            >
              Upload &amp; Clean Updated Inventory (.xlsx)
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close inventory spreadsheet manager"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-700 bg-[#111B2B] text-slate-300 transition hover:border-cyan-400 hover:text-cyan-300"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Side-by-side Original vs Updated file comparison */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Original File Card */}
            <div className="rounded-xl border border-slate-800 bg-[#111B2B] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  1. Original Catalog
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  ID: {originalFingerprint.slice(0, 8)}
                </span>
              </div>
              <div className="mt-2.5 flex items-center gap-2.5">
                <FileSpreadsheet className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-100">
                    {originalFileName}
                  </p>
                  <p className="text-xs text-slate-400">
                    {originalItems.length} items
                    {originalUpdatedAt ? ` · ${originalUpdatedAt}` : ""}
                  </p>
                </div>
              </div>
            </div>

            {/* Updated File Card */}
            <div className="rounded-xl border border-cyan-500/40 bg-[#111B2B] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold tracking-wider text-cyan-400 uppercase">
                  2. Updated File
                </span>
                {updatedFingerprint && (
                  <span className="font-mono text-[11px] text-cyan-300/80">
                    ID: {updatedFingerprint.slice(0, 8)}
                  </span>
                )}
              </div>

              {parsedCatalog ? (
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FileSpreadsheet
                      className="h-5 w-5 shrink-0 text-cyan-400"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-100">
                        {parsedCatalog.sourceFile}
                      </p>
                      <p className="text-xs text-slate-400">
                        {workingItems.length} clean priced items
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => mainFileInputRef.current?.click()}
                    className="shrink-0 cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-300"
                  >
                    Replace
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => mainFileInputRef.current?.click()}
                  className="mt-2.5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-cyan-400/60 bg-[#0B1220] px-3 py-2.5 text-sm font-semibold text-cyan-300 transition hover:border-cyan-300 hover:bg-cyan-400/10"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Choose Updated .xlsx / .csv
                </button>
              )}

              <input
                ref={mainFileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => void handleMainFileChange(e)}
                className="hidden"
              />
            </div>
          </div>

          {!parsedCatalog && (
            <div className="rounded-xl border border-slate-800 bg-[#0D1624] p-4 text-sm text-slate-300">
              <p className="font-semibold text-slate-100">
                What happens automatically when you upload a new file:
              </p>
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-400">
                <li>
                  • Compares your new spreadsheet against the current Cooler Door catalog so you see
                  every added, updated, and removed item.
                </li>
                <li>
                  • Prevents duplicate or doubled-up items by matching UPC codes, brands, names, and
                  sizes.
                </li>
                <li>• Automatically removes any rows that have no price or a $0 price.</li>
                <li>
                  • Normalizes capitalization and units automatically (Title Case words,{" "}
                  <span className="font-mono text-slate-200">11oz</span>,{" "}
                  <span className="font-mono text-slate-200">12pk 12oz</span>,{" "}
                  <span className="font-mono text-slate-200">750ml</span>,{" "}
                  <span className="font-mono text-slate-200">1 L</span>).
                </li>
                <li>
                  • Uses UPC codes (in your sheet or from a separate UPC upload) to look up missing
                  container sizes.
                </li>
              </ul>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-900/70 bg-red-950/30 px-4 py-3 text-sm text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {saveSuccess && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-emerald-800/70 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-200"
            >
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                aria-hidden="true"
              />
              <span>{saveSuccess}</span>
            </div>
          )}

          {parsedCatalog && diff && (
            <>
              {/* Identical file vs updated file status banner */}
              {diff.isSameFile || diff.isNoEffectiveChanges ? (
                <div className="rounded-xl border border-amber-800/60 bg-amber-950/25 px-4 py-3 text-sm text-amber-200">
                  <strong>Same as Original:</strong> This file matches your current Cooler Door
                  inventory with no price, item, or size changes.
                </div>
              ) : (
                <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/20 px-4 py-3 text-sm text-cyan-100">
                  <strong>Updated File Detected:</strong> Ready to apply changes without doubling up
                  on any items.
                </div>
              )}

              {/* 4-column Diff & Cleanup Summary Bar */}
              <div className="grid grid-cols-2 divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-[#111B2B] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                <div className="px-4 py-3">
                  <p className="font-mono text-[11px] text-slate-400 uppercase">Added</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-400">
                    +{diff.added.length}
                  </p>
                </div>
                <div className="px-4 py-3">
                  <p className="font-mono text-[11px] text-slate-400 uppercase">Updated</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-cyan-300">
                    {diff.updated.length}
                  </p>
                </div>
                <div className="px-4 py-3">
                  <p className="font-mono text-[11px] text-slate-400 uppercase">Removed</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-rose-400">
                    -{diff.removed.length}
                  </p>
                </div>
                <div className="px-4 py-3">
                  <p className="font-mono text-[11px] text-slate-400 uppercase">Cleaned</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-300">
                    {cleanedCount}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {parsedCatalog.report.removedNoPrice.length} no price ·{" "}
                    {parsedCatalog.report.duplicatesMerged.length} dupes
                  </p>
                </div>
              </div>

              {/* UPC Upload & Size Lookup Bar */}
              <div className="rounded-xl border border-slate-800 bg-[#0D1624] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Barcode className="mt-0.5 h-5 w-5 shrink-0 text-cyan-400" aria-hidden="true" />
                    <div>
                      <p className="text-sm font-semibold text-slate-100">
                        UPC Size Lookup ({totalItemsWithUpc} items have UPC codes)
                      </p>
                      <p className="text-xs text-slate-400">
                        {upcFileName
                          ? `Merged ${upcMatchedCount} UPC codes from ${upcFileName}.`
                          : "Upload a separate UPC spreadsheet if your main file doesn't have a UPC column, then look up missing container sizes."}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => upcFileInputRef.current?.click()}
                      disabled={upcLookupBusy}
                      className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111B2B] px-3 text-xs font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-300 disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      {upcFileName ? "Change UPC File" : "Upload UPC File"}
                    </button>

                    {totalItemsWithUpc > 0 && (
                      <button
                        type="button"
                        disabled={upcLookupBusy}
                        onClick={() => void handleLookupUpcSizes(itemsWithUpcMissingSize > 0)}
                        className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-cyan-400 px-3 text-xs font-bold text-[#06131D] transition hover:bg-cyan-300 disabled:opacity-50"
                      >
                        {upcLookupBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {itemsWithUpcMissingSize > 0
                          ? `Look Up ${itemsWithUpcMissingSize} Missing Sizes`
                          : `Verify Sizes by UPC (${totalItemsWithUpc})`}
                      </button>
                    )}
                  </div>

                  <input
                    ref={upcFileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={(e) => void handleUpcFileChange(e)}
                    className="hidden"
                  />
                </div>

                {upcLookupBusy && upcProgress && (
                  <div className="mt-3 space-y-1.5">
                    <div className="flex justify-between font-mono text-xs text-slate-300">
                      <span>
                        Checking UPC {upcProgress.done} of {upcProgress.total}…
                      </span>
                      <span className="text-cyan-300">{upcProgress.enrichedCount} sizes found</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full bg-cyan-400 transition-all"
                        style={{
                          width: `${Math.round((upcProgress.done / Math.max(1, upcProgress.total)) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {!upcLookupBusy && upcLookupDoneCount !== null && (
                  <p className="mt-2.5 text-xs text-cyan-300">
                    UPC lookup finished: updated container sizes for {upcLookupDoneCount}{" "}
                    {upcLookupDoneCount === 1 ? "item" : "items"}.
                  </p>
                )}
              </div>

              {/* Review Tabs (Changes vs Cleaned/Skipped) */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0D1624]">
                <div className="flex border-b border-slate-800 bg-[#09101B] px-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setReviewTab("changes")}
                    className={`cursor-pointer border-b-2 px-3.5 py-2 text-xs font-semibold transition ${
                      reviewTab === "changes"
                        ? "border-cyan-400 text-cyan-300"
                        : "border-transparent text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Changes ({diff.added.length + diff.updated.length + diff.removed.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewTab("cleaned")}
                    className={`cursor-pointer border-b-2 px-3.5 py-2 text-xs font-semibold transition ${
                      reviewTab === "cleaned"
                        ? "border-cyan-400 text-cyan-300"
                        : "border-transparent text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Cleaned &amp; Skipped ({cleanedCount})
                  </button>
                </div>

                <div className="max-h-56 divide-y divide-slate-800/80 overflow-y-auto px-4 py-2 text-xs">
                  {reviewTab === "changes" ? (
                    diff.added.length === 0 &&
                    diff.updated.length === 0 &&
                    diff.removed.length === 0 ? (
                      <p className="py-4 text-center text-slate-400">
                        All {diff.unchangedCount} items match the original catalog.
                      </p>
                    ) : (
                      <>
                        {diff.added.slice(0, 30).map((item) => (
                          <div
                            key={`add-${item.id}`}
                            className="flex items-center justify-between gap-3 py-2"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-emerald-400">ADD </span>
                              <span className="font-medium text-slate-100">{item.name}</span>
                              {item.sizeSource === "upc" && (
                                <span className="ml-2 font-mono text-[10px] text-cyan-300">
                                  [Size via UPC]
                                </span>
                              )}
                            </div>
                            <span className="shrink-0 font-mono text-slate-300">
                              ${item.price.toFixed(2)}
                            </span>
                          </div>
                        ))}
                        {diff.updated.slice(0, 30).map((entry) => (
                          <div
                            key={`upd-${entry.after.id}`}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-cyan-300">UPD </span>
                              <span className="font-medium text-slate-100">{entry.after.name}</span>
                            </div>
                            <span className="font-mono text-slate-400">
                              {entry.changes.join(" · ")}
                            </span>
                          </div>
                        ))}
                        {diff.removed.slice(0, 30).map((item) => (
                          <div
                            key={`rem-${item.id}`}
                            className="flex items-center justify-between gap-3 py-2"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-rose-400">DEL </span>
                              <span className="text-slate-300 line-through">{item.name}</span>
                            </div>
                            <span className="shrink-0 font-mono text-slate-500">
                              ${item.price.toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </>
                    )
                  ) : cleanedCount === 0 ? (
                    <p className="py-4 text-center text-slate-400">
                      No missing-price rows or duplicate items were found in this file.
                    </p>
                  ) : (
                    <>
                      {parsedCatalog.report.removedNoPrice.map((row) => (
                        <div
                          key={`noprice-${row.rowNumber}`}
                          className="flex items-center justify-between gap-3 py-2"
                        >
                          <span className="text-slate-200">
                            <span className="font-mono font-bold text-amber-300">NO PRICE </span>
                            Row {row.rowNumber}: {row.name}
                          </span>
                          <span className="font-mono text-slate-500">
                            {row.rawPrice ? `(${row.rawPrice})` : "(blank)"}
                          </span>
                        </div>
                      ))}
                      {parsedCatalog.report.duplicatesMerged.map((dup) => (
                        <div
                          key={`dup-${dup.rowNumber}`}
                          className="flex items-center justify-between gap-3 py-2"
                        >
                          <span className="text-slate-200">
                            <span className="font-mono font-bold text-cyan-300">DEDUPED </span>
                            Row {dup.rowNumber}: {dup.duplicateName}
                          </span>
                          <span className="font-mono text-slate-500">
                            {dup.reason === "upc" ? "same UPC" : "same item"}
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-[#0D1624] px-6 py-4">
          <div className="flex flex-wrap items-center gap-2">
            {parsedCatalog && diff && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadCleanSheet}
                  className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-[#111B2B] px-4 text-sm font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-300"
                >
                  <Download className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                  Download Clean .xlsx
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onApplyPreview(diff.finalItems, parsedCatalog.sourceFile);
                    onClose();
                  }}
                  className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-cyan-500/50 bg-cyan-950/30 px-4 text-sm font-semibold text-cyan-200 transition hover:bg-cyan-400/20"
                >
                  Preview on Cooler Door
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {parsedCatalog && diff && !isAdmin && (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-[#111B2B] px-4 text-sm font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-300"
              >
                Admin Sign-In to Save Live
              </button>
            )}
            {parsedCatalog && diff && isAdmin && (
              <button
                type="button"
                disabled={savingDb || diff.finalItems.length === 0}
                onClick={() => void handleSaveToDatabase()}
                className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl bg-cyan-400 px-5 text-sm font-bold text-[#06131D] transition hover:bg-cyan-300 disabled:opacity-50"
              >
                {savingDb ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                )}
                Save to Live Cooler Door
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
