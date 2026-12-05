import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Upload,
  X,
} from 'lucide-react';
import { CanonicalItem, InventoryImportPreviewRow } from '../types/inventory';
import { inventoryApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  autoDetectInventoryColumnMap,
  buildInventoryImportPreview,
  parseDelimitedText,
} from '../utils/importEngine';

interface InventorySpreadsheetModalProps {
  open: boolean;
  onClose: () => void;
  onApplied: () => Promise<void> | void;
  onDownloadSheet: () => Promise<void> | void;
  downloadingSheet: boolean;
  onToast: (tone: 'success' | 'error', text: string) => void;
}

export function InventorySpreadsheetModal({
  open,
  onClose,
  onApplied,
  onDownloadSheet,
  downloadingSheet,
  onToast,
}: InventorySpreadsheetModalProps) {
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const [existingItems, setExistingItems] = useState<CanonicalItem[]>([]);
  const [filename, setFilename] = useState('');
  const [previewRows, setPreviewRows] = useState<InventoryImportPreviewRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [updateMatchedDuplicates, setUpdateMatchedDuplicates] = useState(true);

  useEffect(() => {
    if (!open || !user) return;
    let cancelled = false;
    void inventoryApi
      .getAllItemsForMatching()
      .then((list) => {
        if (!cancelled) setExistingItems(list);
      })
      .catch(() => {});

    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, user, applying, onClose]);

  const resetFileState = () => {
    setFilename('');
    setPreviewRows([]);
    setParseError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const stats = useMemo(() => {
    let newCount = 0;
    let updateCount = 0;
    let skipCount = 0;
    let missingCostCount = 0;
    for (const row of previewRows) {
      if (row.status === 'dirty' || row.status === 'duplicate_in_file') {
        skipCount += 1;
      } else if (row.status === 'update_existing') {
        if (updateMatchedDuplicates && row.matchedCloverId) {
          updateCount += 1;
        } else {
          skipCount += 1;
        }
      } else {
        newCount += 1;
      }
      if (row.item.cost === null) missingCostCount += 1;
    }
    return {
      total: previewRows.length,
      newCount,
      updateCount,
      skipCount,
      missingCostCount,
    };
  }, [previewRows, updateMatchedDuplicates]);

  if (!open || !user) return null;

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setParseError(null);
    setParsing(true);

    try {
      const lowerName = file.name.toLowerCase();
      let headers: string[] = [];
      let rawRows: Record<string, string>[] = [];

      if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) {
          throw new Error('The Excel workbook contains no readable worksheets.');
        }
        const sheet = workbook.Sheets[firstSheetName];
        const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          defval: '',
          raw: false,
        });
        const nonEmpty = matrix.filter(
          (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== '')
        );
        if (nonEmpty.length < 2) {
          throw new Error('The spreadsheet must include a header row and at least one item row.');
        }
        headers = (nonEmpty[0] as unknown[]).map((h, idx) =>
          String(h ?? '').trim() || `Column ${idx + 1}`
        );
        rawRows = nonEmpty.slice(1).map((cols) => {
          const rec: Record<string, string> = {};
          headers.forEach((header, idx) => {
            rec[header] = String((cols as unknown[])[idx] ?? '').trim();
          });
          return rec;
        });
      } else {
        const text = await file.text();
        const parsed = parseDelimitedText(text);
        headers = parsed.headers;
        rawRows = parsed.rows;
      }

      if (headers.length === 0 || rawRows.length === 0) {
        throw new Error('No product rows were found in that file.');
      }

      const colMap = autoDetectInventoryColumnMap(headers);
      if (!Object.values(colMap).includes('name')) {
        throw new Error(
          'Could not detect a Product Name / Item Name column. Verify the spreadsheet header row.'
        );
      }

      const catalogForMatching =
        existingItems.length > 0 ? existingItems : await inventoryApi.getAllItemsForMatching();
      setExistingItems(catalogForMatching);

      const preview = buildInventoryImportPreview(rawRows, colMap, catalogForMatching, file.name);
      if (preview.length === 0) {
        throw new Error('No valid inventory rows with product names were found in this file.');
      }

      setFilename(file.name);
      setPreviewRows(preview);
    } catch (err) {
      setFilename('');
      setPreviewRows([]);
      setParseError(
        err instanceof Error
          ? err.message
          : 'Unable to parse spreadsheet. Please upload a valid .xlsx, .xls, or .csv file.'
      );
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyUpdate = async () => {
    if (previewRows.length === 0 || applying) return;
    setApplying(true);
    setParseError(null);
    try {
      const response = await inventoryApi.importData({
        kind: 'inventory',
        filename: filename || 'cooler-door-inventory.xlsx',
        sourceLabel: 'Inventory Spreadsheet Manager',
        inventoryRows: previewRows.map((row) => ({
          decision:
            row.status === 'dirty' || row.status === 'duplicate_in_file'
              ? 'skip'
              : row.status === 'update_existing'
                ? updateMatchedDuplicates && row.matchedCloverId
                  ? 'update'
                  : 'skip'
                : 'import',
          matchedCloverId: row.matchedCloverId,
          item: row.item,
        })),
      });

      await onApplied();
      onToast(
        'success',
        `Spreadsheet applied (${response.importedCount} added, ${response.updatedCount} updated, ${response.duplicatesSkipped} skipped).`
      );
      resetFileState();
      onClose();
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Failed to apply spreadsheet update to catalog.'
      );
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !applying) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-sheet-manager-title"
        data-testid="inventory-spreadsheet-modal"
        className="w-full max-w-3xl max-h-[90dvh] flex flex-col rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <Lock className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              <span>Authenticated Staff Tool · Signed in as {user.email}</span>
            </div>
            <h2
              id="inventory-sheet-manager-title"
              className="text-base font-display font-bold text-slate-900 dark:text-slate-100"
            >
              Update &amp; Download Inventory Spreadsheet (.xlsx)
            </h2>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            disabled={applying}
            onClick={onClose}
            aria-label="Close spreadsheet manager"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {/* Current Catalog Download Card */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <FileSpreadsheet className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                <span>Export Current Cooler Door Workbook</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Downloads <span className="font-mono">cooler-door-inventory.xlsx</span> with normalized alcohol names, sizes, prices, and UPCs.
              </p>
            </div>
            <button
              type="button"
              disabled={downloadingSheet}
              onClick={() => void onDownloadSheet()}
              data-testid="spreadsheet-modal-download-btn"
              className="h-9 px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              <span>{downloadingSheet ? 'Generating…' : 'Download cooler-door-inventory.xlsx'}</span>
            </button>
          </div>

          {/* Upload Updated Sheet Dropzone */}
          <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/40 p-5 text-center space-y-2.5">
            <input
              ref={fileInputRef}
              id="inventory-sheet-file-input"
              type="file"
              accept=".xlsx,.xls,.csv,.tsv"
              aria-label="Upload inventory spreadsheet (.xlsx, .xls, or .csv)"
              onChange={(e) => void handleFileSelected(e.target.files?.[0])}
              className="sr-only"
            />
            <div className="mx-auto w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-700 dark:text-blue-400">
              <Upload className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {filename ? `Loaded: ${filename}` : 'Upload Updated Spreadsheet (.xlsx, .xls, or .csv)'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Automatically detects Product Name, Brand, Category, Size, Price, Cost, and UPC columns and applies 777 store Title Case &amp; HI-5 rules.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                disabled={parsing || applying}
                onClick={() => fileInputRef.current?.click()}
                data-testid="spreadsheet-choose-file-btn"
                className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{parsing ? 'Parsing file…' : filename ? 'Choose Different File' : 'Select Spreadsheet File'}</span>
              </button>
              {filename && (
                <button
                  type="button"
                  disabled={applying}
                  onClick={resetFileState}
                  className="h-9 px-3 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Clear File
                </button>
              )}
            </div>
          </div>

          {parseError && (
            <div
              role="alert"
              className="px-4 py-3 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-800 dark:text-red-300 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Parsed Diff Preview */}
          {previewRows.length > 0 && (
            <div className="space-y-3" data-testid="spreadsheet-preview-section">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-md border border-slate-200 dark:border-slate-800 px-3 py-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Parsed Rows</div>
                  <div className="mt-0.5 text-base font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                    {stats.total}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 dark:border-slate-800 px-3 py-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">New SKUs</div>
                  <div className="mt-0.5 text-base font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                    +{stats.newCount}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 dark:border-slate-800 px-3 py-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Matched Updates</div>
                  <div className="mt-0.5 text-base font-mono tabular-nums font-bold text-blue-700 dark:text-blue-400">
                    {stats.updateCount}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 dark:border-slate-800 px-3 py-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Skipped / No Cost</div>
                  <div className="mt-0.5 text-base font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                    {stats.skipCount} / {stats.missingCostCount}
                  </div>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={updateMatchedDuplicates}
                  onChange={(e) => setUpdateMatchedDuplicates(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600"
                />
                <span>Update existing catalog items matched by Clover ID, UPC, or normalized name</span>
              </label>

              <div className="rounded-md border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2 px-3 font-semibold">Normalized Name</th>
                        <th className="py-2 px-3 font-semibold">Category</th>
                        <th className="py-2 px-3 font-semibold text-right">Price</th>
                        <th className="py-2 px-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {previewRows.slice(0, 25).map((row) => {
                        const actionLabel =
                          row.status === 'dirty' || row.status === 'duplicate_in_file'
                            ? 'Skip'
                            : row.status === 'update_existing'
                              ? updateMatchedDuplicates && row.matchedCloverId
                                ? 'Update'
                                : 'Skip'
                              : 'Add New';
                        return (
                          <tr key={row.rowIndex}>
                            <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                              {row.item.normalized_name}
                            </td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                              {row.item.category}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              ${row.item.price.toFixed(2)}
                            </td>
                            <td className="py-2 px-3 text-right font-medium">
                              <span
                                className={
                                  actionLabel === 'Add New'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : actionLabel === 'Update'
                                      ? 'text-blue-700 dark:text-blue-400'
                                      : 'text-slate-400 dark:text-slate-500'
                                }
                              >
                                {actionLabel}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {previewRows.length > 25 && (
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                    Showing first 25 of {previewRows.length} parsed rows.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Missing wholesale costs remain blank (never fabricated).
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="h-9 px-3.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={previewRows.length === 0 || applying || stats.newCount + stats.updateCount === 0}
              onClick={() => void handleApplyUpdate()}
              data-testid="spreadsheet-modal-apply-btn"
              className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {applying
                  ? 'Applying…'
                  : `Apply Spreadsheet Update (${stats.newCount + stats.updateCount})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
