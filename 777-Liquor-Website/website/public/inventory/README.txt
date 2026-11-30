777 LIQUOR — COOLER DOOR EXCEL INVENTORY FOLDER
================================================

How To Update Cooler Door Products & Prices (3 Simple Steps):

1. Open "cooler-door-inventory.xlsx" in Microsoft Excel, Apple Numbers, or Google Sheets
   (or upload your updated spreadsheet directly using the "Update Sheet (.xlsx)" button
   on the Cooler Door page).

2. Supported Columns:
   - Product Name   (Example: Bud Light 12pk 12oz Cans)
   - Brand          (Example: Bud Light)
   - Category       (Beer, RTD, Spirits, Wine)
   - Size           (Optional: 11oz, 12oz, 16oz, 6pk, 12pk, 750ml, 1 L, 1.75 L)
   - Price          (Required: Example 16.99 — rows with no price or $0 are removed)
   - UPC            (Optional: 12- or 13-digit barcode used to prevent duplicates & look up missing sizes)
   - ABV            (Optional: Example 5.0% ABV)
   - Origin         (Optional: Example Honolulu, HI)
   - Description    (Optional: Tasting notes or details)

3. Optional Separate UPC File:
   - You can also save a separate file named "cooler-door-upc.xlsx" (or .csv) in this folder,
     or upload it in the "Update Sheet (.xlsx)" tool on the website. Matching UPCs will be
     attached to your products and looked up automatically to fill in missing container sizes.

Automatic Safeguards:
- Distinguishes the original file from the updated file (showing Added, Updated, and Removed items).
- Prevents doubled-up items by matching UPC codes, brands, product names, and container sizes.
- Automatically removes any items without a valid price.
- Normalizes capitalization and units automatically (Title Case words, attached lowercase "11oz",
  spaced uppercase "1 L", "750ml", "12pk 12oz").
- Links brand logos automatically from public/images/brands using the Brand column.
