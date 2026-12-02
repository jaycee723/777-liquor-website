#!/usr/bin/env python3
"""Cooler Door inventory connector.

Translates the inventory spreadsheet filed in this repository (a Clover
inventory export, .xlsx or .csv) into the JSON catalog the Cooler Door page
renders:

  * distinguishes the original vs updated spreadsheet via SHA-256 hash and
    writes a full Added / Updated / Removed diff report,
  * deduplicates by UPC + canonical (brand, core name, sorted size tokens) so
    items never double up,
  * strictly removes any items without a valid positive price,
  * keeps only alcoholic beverages and liquor (Beer, RTD, Spirits, Wine),
  * normalizes text, brands, and sizes (Title Case, 11oz, 12pk 12oz, 750ml, 1 L),
  * merges an optional UPC reference sheet (cooler-door-upc.xlsx / .csv or
    --upc-file) and looks up missing container sizes by UPC via Open Food Facts,
  * resolves a brand logo for every item from the local brand logo index
    (public/images/brands/brands.json + src/lib/brand-logos.ts),
  * writes website/src/data/cooler-door-items.json.

Usage:
  python scripts/sync_cooler_door.py [--input PATH] [--upc-file PATH]
                                     [--output PATH] [--fetch-missing]
                                     [--lookup-upc] [--report-dir DIR]
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import subprocess
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
WEBSITE = REPO_ROOT / "777-Liquor-Website" / "website"
INVENTORY_DIR = WEBSITE / "public" / "inventory"
DEFAULT_INPUT = INVENTORY_DIR / "cooler-door-inventory.xlsx"
DEFAULT_OUTPUT = WEBSITE / "src" / "data" / "cooler-door-items.json"
BRANDS_JSON = WEBSITE / "public" / "images" / "brands" / "brands.json"
BRANDS_DIR = WEBSITE / "public" / "images" / "brands"
BRAND_LOGOS_TS = WEBSITE / "src" / "lib" / "brand-logos.ts"
BRAND_LIST_CSV = REPO_ROOT / "scripts" / "brand_list.csv"
DEFAULT_REPORT_DIR = REPO_ROOT / "reports" / "cooler-door"

ALCOHOL_CATEGORIES = ["Beer", "RTD", "Spirits", "Wine"]
NA_NAME_MARKERS = (
    "non-alcoholic",
    "non alcoholic",
    "alcohol free",
    "alcohol-free",
    "0.0%",
    "zero alcohol",
)
NA_BRANDS = {"athletic brewing"}

PRESERVE_UPPERCASE = {
    "IPA", "DIPA", "IIPA", "APA", "RTD", "ABV", "ULTRA", "PBR", "VMC",
    "XXL", "MD", "VS", "VSOP", "XO", "USA", "HI", "OG", "BBL", "UPC",
}
BRAND_CASING_OVERRIDES = {
    "michelob ultra": "Michelob ULTRA",
    "kirin ichiban": "Kirin Ichiban",
    "pabst blue ribbon": "Pabst Blue Ribbon",
    "titos": "Tito's",
    "tito's": "Tito's",
    "titos handmade vodka": "Tito's Handmade Vodka",
    "tito's handmade vodka": "Tito's Handmade Vodka",
    "patron": "Patrón",
    "patrón": "Patrón",
    "suntory -196": "Suntory -196",
    "196 suntory": "Suntory -196",
    "mickeys": "Mickey's",
    "mickey's": "Mickey's",
    "makers mark": "Maker's Mark",
    "maker's mark": "Maker's Mark",
    "jack daniels": "Jack Daniel's",
    "jack daniel's": "Jack Daniel's",
    "aloha beer co.": "Aloha Beer Co.",
    "aloha beer co": "Aloha Beer Co.",
    "dos equis": "Dos Equis",
    "vmc": "VMC",
    "xxl": "XXL",
    "md 20/20": "MD 20/20",
    "don julio": "Don Julio",
    "crown royal": "Crown Royal",
    "kona brewing": "Kona Brewing",
    "maui brewing": "Maui Brewing",
}

NAME_FIELDS = ["product name", "item name", "name", "product", "item", "title"]
BRAND_FIELDS = ["brand", "vendor", "manufacturer", "maker"]
CATEGORY_FIELDS = ["category", "department", "type", "section", "group"]
SIZE_FIELDS = ["size", "pack", "unit", "volume", "package"]
PRICE_FIELDS = ["price", "retail price", "retail", "unit price", "amount", "cost"]
UPC_FIELDS = ["upc", "barcode", "gtin", "ean", "product code", "item code", "sku"]
DESCRIPTION_FIELDS = ["tasting notes", "product description", "notes", "details", "description"]
ABV_FIELDS = ["abv", "alcohol %", "alc %", "alcohol", "proof"]
ORIGIN_FIELDS = ["origin", "country", "region"]

OPEN_FOOD_FACTS_API = "https://world.openfoodfacts.org/api/v2/product"
USER_AGENT = "777LiquorInventorySync/2.0 (https://github.com/jaycee723/777_liquor_website)"


# --------------------------------------------------------------------------
# Normalization (Python mirror of src/lib/inventory.ts)
# --------------------------------------------------------------------------

def _pack_shorthand_repl(match: re.Match) -> str:
    pack = match.group(1)
    qty = match.group(2)
    unit = match.group(3).lower()
    if unit.startswith("l"):
        return f"{pack}pk {qty} L"
    if unit == "ml":
        ml_val = float(qty)
        if abs(ml_val - 355) <= 2:
            return f"{pack}pk 12oz"
        if abs(ml_val - 473) <= 2:
            return f"{pack}pk 16oz"
        if abs(ml_val - 330) <= 2:
            return f"{pack}pk 11.2oz"
        return f"{pack}pk {qty}ml"
    return f"{pack}pk {qty}oz"


def standardize_units(text: str) -> str:
    s = str(text)
    s = re.sub(
        r"\b(\d{1,2})\s*(?:pk|pack|packs)?\s*[/x×]\s*(\d+(?:\.\d+)?)\s*(?:fl\.?\s*)?(oz|ml|l|liters?|litres?)\.?\b",
        _pack_shorthand_repl,
        s,
        flags=re.I,
    )
    s = re.sub(r"(\d+(?:\.\d+)?)\s*(?:fl\.?\s*)?oz\.?\b", r"\1oz", s, flags=re.I)
    s = re.sub(r"\b1000\s*ml\.?\b", "1 L", s, flags=re.I)
    s = re.sub(r"\b1750\s*ml\.?\b", "1.75 L", s, flags=re.I)
    s = re.sub(r"\b1500\s*ml\.?\b", "1.5 L", s, flags=re.I)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*(?:liters?|litres?|ltrs?|l)\b", r"\1 L", s, flags=re.I)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*ml\.?\b", r"\1ml", s, flags=re.I)
    s = re.sub(r"(\d+)\s*(?:-?\s*packs?|-?\s*pk\.?)\b", r"\1pk", s, flags=re.I)
    return re.sub(r"\s+", " ", s).strip()


def _capitalize_word(word: str) -> str:
    if not word:
        return word
    if re.fullmatch(r"\d+(?:\.\d+)?(?:oz|ml|pk)", word) or word == "L":
        return word
    bare = re.sub(r"[^a-zA-Z0-9]", "", word).upper()
    if bare in PRESERVE_UPPERCASE:
        return word.upper()
    out = []
    found = False
    for ch in word:
        if re.match(r"[a-zA-ZÀ-ÿ]", ch):
            out.append(ch.upper() if not found else ch.lower())
            found = True
        else:
            out.append(ch)
    return "".join(out)


def normalize_text(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", str(raw)).strip()
    if not cleaned:
        return ""
    override = BRAND_CASING_OVERRIDES.get(cleaned.lower())
    if override:
        return override
    normalized = standardize_units(cleaned)
    words = []
    for word in normalized.split(" "):
        if not word:
            continue
        if (
            re.fullmatch(r"\d+(?:\.\d+)?(?:oz|ml|pk)", word)
            or word == "L"
            or re.fullmatch(r"-?\d+(?:\.\d+)?", word)
        ):
            words.append(word)
            continue
        bare = re.sub(r"[^a-zA-Z0-9]", "", word).upper()
        if bare in PRESERVE_UPPERCASE:
            words.append(re.sub(r"[a-zA-Z]+", lambda m: m.group(0).upper(), word))
            continue
        if "-" in word and not word.startswith("-"):
            words.append("-".join(_capitalize_word(p) for p in word.split("-")))
            continue
        if "/" in word:
            words.append("/".join(_capitalize_word(p) for p in word.split("/")))
            continue
        words.append(_capitalize_word(word))
    return " ".join(words)


def extract_size_from_text(raw: str) -> str:
    if not raw or not str(raw).strip():
        return ""
    normalized = standardize_units(str(raw))
    pack_m = re.search(r"\b(\d{1,2}pk)\b", normalized, flags=re.I)
    liter_m = re.search(r"\b(\d+(?:\.\d+)?\s+L)\b", normalized)
    oz_m = re.search(r"\b(\d+(?:\.\d+)?oz)\b", normalized, flags=re.I)
    ml_m = re.search(r"\b(\d+(?:\.\d+)?ml)\b", normalized, flags=re.I)

    parts: list[str] = []
    if pack_m:
        parts.append(pack_m.group(1).lower())
    if oz_m:
        parts.append(oz_m.group(1).lower())
    elif liter_m:
        parts.append(re.sub(r"\s+", " ", liter_m.group(1)))
    elif ml_m:
        parts.append(ml_m.group(1).lower())
    return " ".join(parts).strip()


def size_token_signature(text: str) -> list[str]:
    norm = standardize_units(text).lower()
    matches = re.findall(r"\b\d+(?:\.\d+)?(?:oz|ml|pk)\b|\b\d+(?:\.\d+)?\s+l\b", norm)
    return sorted({re.sub(r"\s+", " ", m).strip() for m in matches})


def name_already_has_size(name: str, size: str) -> bool:
    if not size:
        return True
    if size.lower() in name.lower():
        return True
    size_tokens = size_token_signature(size)
    if not size_tokens:
        return False
    name_tokens = set(size_token_signature(name))
    return all(t in name_tokens for t in size_tokens)


def normalize_upc(raw) -> str | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        if raw <= 0:
            return None
        s = str(int(round(raw)))
    else:
        s = str(raw).strip()
        if not s:
            return None
        if re.fullmatch(r"\d+(?:\.\d+)?e[+-]?\d+", s, flags=re.I):
            try:
                val = float(s)
                if val > 0:
                    s = str(int(round(val)))
            except ValueError:
                return None
        else:
            s = re.sub(r"\.0+$", "", s)
    digits = re.sub(r"\D", "", s)
    return digits if 8 <= len(digits) <= 14 else None


def canonical_upc_key(upc: str | None) -> str | None:
    if not upc:
        return None
    trimmed = upc.lstrip("0")
    return trimmed if len(trimmed) >= 6 else None


def canonical_item_key(brand: str, name: str, size: str) -> str:
    def ascii_lower(val: str) -> str:
        nfd = unicodedata.normalize("NFD", val.lower())
        stripped = "".join(ch for ch in nfd if not unicodedata.combining(ch))
        return re.sub(r"[^a-z0-9]+", " ", stripped).strip()

    norm_brand = ascii_lower(normalize_text(brand))
    tokens = size_token_signature(f"{name} {size}")
    core = standardize_units(name).lower()
    core = re.sub(r"\b\d+(?:\.\d+)?(?:oz|ml|pk)\b", " ", core)
    core = re.sub(r"\b\d+(?:\.\d+)?\s+l\b", " ", core)
    core = ascii_lower(core)
    if norm_brand and core.startswith(norm_brand + " "):
        core = core[len(norm_brand):].strip()
    parts = [p for p in (norm_brand, core, " ".join(tokens)) if p]
    return "|".join(parts)


def normalize_category(raw: str, context_hint: str = "") -> str:
    def classify(text: str) -> str | None:
        if not text:
            return None
        if (
            text == "rtd"
            or any(
                k in text
                for k in (
                    "ready", "seltzer", "cocktail", "twisted tea", "white claw",
                    "high noon", "buzzballz", "truly", "cutwater", "sun cruiser",
                    "nutrl", "-196",
                )
            )
        ):
            return "RTD"
        if any(k in text for k in ("beer", "lager", "ale", "ipa", "pilsner", "stout", "hefeweizen", "cider", "draft")):
            return "Beer"
        if any(
            k in text
            for k in (
                "spirit", "liquor", "vodka", "tequila", "mezcal", "whisk",
                "bourbon", "scotch", "rum", "gin", "cognac", "brandy", "liqueur", "soju",
            )
        ):
            return "Spirits"
        if any(
            k in text
            for k in (
                "wine", "champagne", "prosecco", "sake", "cabernet",
                "chardonnay", "pinot", "sauvignon", "moscato", "merlot", "rosé",
            )
        ):
            return "Wine"
        if any(k in text for k in ("beverage", "mixer", "soda", "water", "non-alc")):
            return "Beverages"
        return None

    cleaned = str(raw).strip().lower()
    res = classify(cleaned)
    if res:
        return res
    hint_res = classify(str(context_hint).strip().lower())
    if hint_res:
        return hint_res
    return normalize_text(raw) if cleaned else "Beverages"


def parse_price(raw) -> float | None:
    if isinstance(raw, (int, float)):
        value = float(raw)
        return round(value, 2) if value > 0 else None
    if isinstance(raw, str):
        trimmed = raw.strip()
        if not trimmed or re.fullmatch(r"(?:n/?a|tbd|none|null|-+|market)", trimmed, flags=re.I):
            return None
        cleaned = re.sub(r"[$,\s]", "", trimmed)
        if not re.fullmatch(r"\d+(?:\.\d{1,4})?", cleaned):
            return None
        try:
            value = float(cleaned)
        except ValueError:
            return None
        return round(value, 2) if value > 0 else None
    return None


def pick_field(row: dict, candidates: list[str]):
    items = [(str(k).strip().lower(), v) for k, v in row.items()]
    for cand in candidates:
        for key, value in items:
            if key == cand and value is not None and str(value).strip() != "":
                return value
    for cand in candidates:
        for key, value in items:
            if cand in key and value is not None and str(value).strip() != "":
                return value
    return None


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


# --------------------------------------------------------------------------
# UPC Sizing Lookup (Open Food Facts + local JSON cache)
# --------------------------------------------------------------------------

def load_upc_cache(cache_path: Path) -> dict[str, dict]:
    if cache_path.exists():
        try:
            data = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def save_upc_cache(cache_path: Path, cache: dict[str, dict]) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(cache, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def lookup_size_by_upc(upc: str, cache: dict[str, dict]) -> str:
    if upc in cache:
        return cache[upc].get("size", "")

    candidates = [upc]
    if len(upc) == 12:
        candidates.append("0" + upc)
    elif len(upc) == 13 and upc.startswith("0"):
        candidates.append(upc[1:])

    for code in candidates:
        url = (
            f"{OPEN_FOOD_FACTS_API}/{urllib.parse.quote(code)}.json"
            "?fields=product_name,brands,quantity,packaging,product_quantity,product_quantity_unit"
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            if payload.get("status") == 1 and isinstance(payload.get("product"), dict):
                prod = payload["product"]
                size = extract_size_from_text(str(prod.get("quantity") or ""))
                if not size and prod.get("product_quantity") and prod.get("product_quantity_unit"):
                    size = extract_size_from_text(f"{prod['product_quantity']} {prod['product_quantity_unit']}")
                if not size:
                    size = extract_size_from_text(f"{prod.get('product_name') or ''} {prod.get('packaging') or ''}")
                norm_size = normalize_text(size) if size else ""
                cache[upc] = {
                    "found": bool(norm_size),
                    "size": norm_size,
                    "productName": normalize_text(str(prod.get("product_name") or "")),
                }
                time.sleep(0.15)
                return norm_size
        except Exception:
            continue

    cache[upc] = {"found": False, "size": ""}
    time.sleep(0.1)
    return ""


# --------------------------------------------------------------------------
# Brand slugs and logo resolution (mirrors src/lib/brand-logos.ts)
# --------------------------------------------------------------------------

def brand_slug(name: str, aliases: dict[str, str]) -> str:
    slug = unicodedata.normalize("NFD", name.lower())
    slug = "".join(ch for ch in slug if not unicodedata.combining(ch))
    slug = slug.replace("’", "").replace("'", "")
    slug = slug.replace("&", " and ")
    slug = re.sub(r"[^a-z0-9]+", " ", slug).strip()
    slug = re.sub(r"\s+", "-", slug)
    return aliases.get(slug, slug)


def _parse_ts_record(text: str, record_name: str) -> dict[str, str]:
    match = re.search(record_name + r"[^=]*=\s*\{(.*?)\n\};", text, flags=re.S)
    if not match:
        return {}
    pairs = re.findall(
        r'(?:"([^"]+)"|([a-zA-Z0-9_-]+)):\s*(?:`[^`]*?/([^/`]+)`|"([^"]+)")',
        match.group(1),
    )
    out = {}
    for quoted_key, bare_key, file_from_template, plain in pairs:
        out[quoted_key or bare_key] = file_from_template or plain
    return out


def load_logo_resolver():
    ts_text = BRAND_LOGOS_TS.read_text(encoding="utf-8")
    aliases = _parse_ts_record(ts_text, "BRAND_SLUG_ALIASES")
    overrides = _parse_ts_record(ts_text, "LOCAL_LOGO_OVERRIDES")
    index = json.loads(BRANDS_JSON.read_text(encoding="utf-8"))
    by_slug: dict[str, str] = {}
    by_brand: dict[str, str] = {}
    for entry in index.get("brands", []):
        if entry.get("logo"):
            by_slug[entry["slug"]] = entry["logo"]
            by_brand[entry["brand"].lower()] = entry["logo"]
    return aliases, overrides, by_slug, by_brand


def resolve_logo(brand: str, aliases, overrides, by_slug, by_brand) -> str | None:
    slug = brand_slug(brand, aliases)
    raw_slug = brand_slug(brand, {})
    candidates = []
    if slug in overrides:
        candidates.append(overrides[slug])
    if raw_slug in overrides:
        candidates.append(overrides[raw_slug])
    if slug in by_slug:
        candidates.append(by_slug[slug])
    if raw_slug in by_slug:
        candidates.append(by_slug[raw_slug])
    if brand.lower() in by_brand:
        candidates.append(by_brand[brand.lower()])
    for entry_slug, logo in by_slug.items():
        if (
            raw_slug.startswith(entry_slug + "-")
            or slug.startswith(entry_slug + "-")
            or entry_slug.startswith(slug + "-")
        ):
            candidates.append(logo)
    squashed = slug.replace("-", "")
    for entry_slug, logo in by_slug.items():
        if entry_slug.replace("-", "") == squashed:
            candidates.append(logo)
    for cand in candidates:
        filename = cand.split("/")[-1]
        if (BRANDS_DIR / filename).exists():
            return f"/images/brands/{filename}"
    return None


# --------------------------------------------------------------------------
# Spreadsheet reading (xlsx via openpyxl, or csv — e.g. a Clover export)
# --------------------------------------------------------------------------

def _read_xlsx_stdlib(path: Path) -> list[dict]:
    """Pure-stdlib .xlsx reader fallback when openpyxl is not installed."""
    import xml.etree.ElementTree as ET
    import zipfile

    ns = {"main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path) as zf:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall("main:si", ns):
                shared.append("".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")))

        sheet_files = sorted(
            n for n in zf.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)
        )
        for sf in sheet_files:
            sroot = ET.fromstring(zf.read(sf))
            rows_raw: list[list] = []
            for row_el in sroot.findall(".//main:sheetData/main:row", ns):
                vals: dict[int, object] = {}
                max_col = -1
                for cell in row_el.findall("main:c", ns):
                    ref = cell.attrib.get("r", "")
                    col_letters = re.match(r"([A-Z]+)", ref)
                    if col_letters:
                        col_idx = 0
                        for ch in col_letters.group(1):
                            col_idx = col_idx * 26 + (ord(ch) - ord("A") + 1)
                        col_idx -= 1
                    else:
                        col_idx = max_col + 1
                    max_col = max(max_col, col_idx)
                    ctype = cell.attrib.get("t", "")
                    if ctype == "s":
                        v_el = cell.find("main:v", ns)
                        val = shared[int(v_el.text)] if (v_el is not None and v_el.text) else ""
                    elif ctype == "inlineStr":
                        val = "".join(t.text or "" for t in cell.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"))
                    else:
                        v_el = cell.find("main:v", ns)
                        if v_el is None or v_el.text is None:
                            val = None
                        else:
                            txt = v_el.text
                            try:
                                val = float(txt) if "." in txt else int(txt)
                            except ValueError:
                                val = txt
                    vals[col_idx] = val
                if max_col >= 0:
                    rows_raw.append([vals.get(i) for i in range(max_col + 1)])
            if not rows_raw:
                continue
            headers = [str(h).strip() if h is not None else "" for h in rows_raw[0]]
            out = []
            for raw in rows_raw[1:]:
                if not raw or all(v is None or str(v).strip() == "" for v in raw):
                    continue
                out.append({headers[i]: raw[i] for i in range(min(len(headers), len(raw)))})
            if out:
                return out
    return []


def read_rows(path: Path) -> list[dict]:
    if path.suffix.lower() == ".csv":
        with path.open(newline="", encoding="utf-8-sig") as fh:
            return [dict(row) for row in csv.DictReader(fh)]
    try:
        import openpyxl
    except ImportError:
        return _read_xlsx_stdlib(path)
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    for ws in wb.worksheets:
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            continue
        headers = [str(h).strip() if h is not None else "" for h in rows[0]]
        out = []
        for raw in rows[1:]:
            if raw is None or all(v is None or str(v).strip() == "" for v in raw):
                continue
            out.append({headers[i]: raw[i] for i in range(min(len(headers), len(raw)))})
        if out:
            return out
    return []


def load_upc_reference_map(upc_path: Path | None) -> tuple[dict[str, tuple[str, str]], dict[str, tuple[str, str]]]:
    by_canon: dict[str, tuple[str, str]] = {}
    by_simple: dict[str, tuple[str, str]] = {}
    if not upc_path or not upc_path.exists():
        return by_canon, by_simple
    for row in read_rows(upc_path):
        upc = normalize_upc(pick_field(row, UPC_FIELDS))
        raw_name = str(pick_field(row, NAME_FIELDS) or pick_field(row, ["description"]) or "").strip()
        if not upc or not raw_name:
            continue
        raw_brand = str(pick_field(row, BRAND_FIELDS) or "").strip()
        raw_size = str(pick_field(row, SIZE_FIELDS) or "").strip()
        norm_name = normalize_text(raw_name)
        norm_brand = normalize_text(raw_brand) if raw_brand else " ".join(norm_name.split(" ")[:2])
        norm_size = normalize_text(raw_size) if raw_size else normalize_text(extract_size_from_text(raw_name))
        key = canonical_item_key(norm_brand, norm_name, norm_size)
        simple = re.sub(r"[^a-z0-9]+", " ", norm_name.lower()).strip()
        by_canon[key] = (upc, norm_size)
        by_simple[simple] = (upc, norm_size)
    return by_canon, by_simple


def load_known_brands() -> list[str]:
    names: set[str] = set()
    if BRAND_LIST_CSV.exists():
        with BRAND_LIST_CSV.open(newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                if row.get("brand"):
                    names.add(row["brand"].strip())
                for alias in (row.get("aliases") or "").split(";"):
                    if alias.strip():
                        names.add(alias.strip())
    if BRANDS_JSON.exists():
        index = json.loads(BRANDS_JSON.read_text(encoding="utf-8"))
        for entry in index.get("brands", []):
            if entry.get("brand"):
                names.add(entry["brand"])
    return sorted(names, key=len, reverse=True)


def derive_brand(name: str, known_brands: list[str]) -> str:
    lowered = name.lower()
    for brand in known_brands:
        if lowered.startswith(brand.lower() + " ") or lowered == brand.lower():
            return normalize_text(brand)
    return " ".join(name.split(" ")[:2])


# --------------------------------------------------------------------------
# Logo fetching for new brands (reuses the existing fetch_logos pipeline)
# --------------------------------------------------------------------------

def fetch_missing_logos(missing: dict[str, str]) -> None:
    """Append missing brands to scripts/brand_list.csv and run run_fetch.py."""
    existing = set()
    if BRAND_LIST_CSV.exists():
        with BRAND_LIST_CSV.open(newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                existing.add((row.get("brand") or "").strip().lower())
    appended = []
    with BRAND_LIST_CSV.open("a", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        for brand, category in sorted(missing.items()):
            if brand.lower() in existing:
                continue
            slug = re.sub(r"[^a-z0-9]+", "-", brand.lower()).strip("-")
            writer.writerow([category, brand, "", f"{slug}.png", "0"])
            appended.append(brand)
    if appended:
        print(f"Added to brand_list.csv for logo fetch: {', '.join(appended)}")
    print("Running logo fetch pipeline (scripts/run_fetch.py)…")
    result = subprocess.run(
        [
            sys.executable,
            str(REPO_ROOT / "scripts" / "run_fetch.py"),
            str(BRAND_LIST_CSV),
            "--category",
            "all",
            "--limit",
            "0",
        ],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        timeout=3300,
    )
    tail = "\n".join((result.stdout or "").splitlines()[-15:])
    print(tail)
    if result.returncode != 0:
        print(result.stderr[-2000:], file=sys.stderr)
        print("WARNING: logo fetch pipeline exited non-zero; continuing.", file=sys.stderr)


# --------------------------------------------------------------------------
# Main translation
# --------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument(
        "--upc-file",
        type=Path,
        default=None,
        help="Optional supplemental spreadsheet (.xlsx/.csv) containing UPC codes.",
    )
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--report-dir", type=Path, default=DEFAULT_REPORT_DIR)
    parser.add_argument(
        "--fetch-missing",
        action="store_true",
        help="Search online for logos for brands that have none yet.",
    )
    parser.add_argument(
        "--lookup-upc",
        action="store_true",
        help="Look up missing container sizes by UPC via Open Food Facts.",
    )
    args = parser.parse_args()

    input_path = args.input if args.input.is_absolute() else REPO_ROOT / args.input
    if not input_path.exists():
        sys.exit(f"Inventory spreadsheet not found: {input_path}")

    # Auto-detect optional supplemental UPC file in public/inventory/
    upc_path: Path | None = None
    if args.upc_file:
        upc_path = args.upc_file if args.upc_file.is_absolute() else REPO_ROOT / args.upc_file
    else:
        for cand in (INVENTORY_DIR / "cooler-door-upc.xlsx", INVENTORY_DIR / "cooler-door-upc.csv"):
            if cand.exists():
                upc_path = cand
                break

    source_hash = file_sha256(input_path)
    upc_hash = file_sha256(upc_path) if upc_path and upc_path.exists() else None

    rows = read_rows(input_path)
    upc_by_canon, upc_by_simple = load_upc_reference_map(upc_path)
    aliases, overrides, by_slug, by_brand = load_logo_resolver()
    known_brands = load_known_brands()

    prev_source_hash: str | None = None
    prev_items: list[dict] = []
    existing_by_id: dict[str, dict] = {}
    existing_by_canon: dict[str, dict] = {}
    existing_by_upc: dict[str, dict] = {}
    if args.output.exists():
        try:
            prev_catalog = json.loads(args.output.read_text(encoding="utf-8"))
            prev_source_hash = prev_catalog.get("sourceHash")
            prev_items = prev_catalog.get("items", [])
            for prev_item in prev_items:
                if isinstance(prev_item, dict) and prev_item.get("id"):
                    existing_by_id[prev_item["id"]] = prev_item
                    ck = canonical_item_key(
                        prev_item.get("brand", ""),
                        prev_item.get("name", ""),
                        prev_item.get("size", ""),
                    )
                    existing_by_canon[ck] = prev_item
                    uk = canonical_upc_key(prev_item.get("upc"))
                    if uk:
                        existing_by_upc[uk] = prev_item
        except Exception:
            pass

    upc_cache_path = args.report_dir / "upc-cache.json"
    upc_cache = load_upc_cache(upc_cache_path) if args.lookup_upc else {}
    upc_sizes_resolved = 0

    items: list[dict] = []
    idx_by_upc: dict[str, int] = {}
    idx_by_canon: dict[str, int] = {}
    idx_by_id: dict[str, int] = {}

    dropped = {"no-name-or-price": 0, "non-alcohol": 0, "duplicate": 0}
    dropped_no_price_list: list[dict] = []
    deduplicated_list: list[dict] = []

    for row_num, row in enumerate(rows, start=2):
        raw_name = str(pick_field(row, NAME_FIELDS) or pick_field(row, ["description"]) or "").strip()
        raw_price_val = pick_field(row, PRICE_FIELDS)
        price = parse_price(raw_price_val)
        if not raw_name or price is None:
            dropped["no-name-or-price"] += 1
            if raw_name:
                dropped_no_price_list.append({
                    "row": row_num,
                    "name": normalize_text(raw_name),
                    "rawPrice": "" if raw_price_val is None else str(raw_price_val).strip(),
                })
            continue

        raw_brand = str(pick_field(row, BRAND_FIELDS) or "").strip()
        raw_category = str(pick_field(row, CATEGORY_FIELDS) or "").strip()
        raw_size = str(pick_field(row, SIZE_FIELDS) or "").strip()
        raw_upc = pick_field(row, UPC_FIELDS)
        raw_description = str(pick_field(row, DESCRIPTION_FIELDS) or "").strip()
        raw_abv = str(pick_field(row, ABV_FIELDS) or "").strip()
        raw_origin = str(pick_field(row, ORIGIN_FIELDS) or "").strip()

        upc = normalize_upc(raw_upc)
        size = normalize_text(raw_size) if raw_size else ""
        if not size:
            extracted = extract_size_from_text(raw_name)
            if extracted:
                size = normalize_text(extracted)

        name = normalize_text(raw_name)
        brand = normalize_text(raw_brand) if raw_brand else derive_brand(name, known_brands)

        # Merge supplemental UPC sheet if present
        if not upc and (upc_by_canon or upc_by_simple):
            ck_probe = canonical_item_key(brand, name, size)
            simple_probe = re.sub(r"[^a-z0-9]+", " ", name.lower()).strip()
            ref_match = upc_by_canon.get(ck_probe) or upc_by_simple.get(simple_probe)
            if ref_match:
                upc = ref_match[0]
                if not size and ref_match[1]:
                    size = ref_match[1]

        # Look up missing size via UPC if enabled
        if upc and not size and args.lookup_upc:
            found_size = lookup_size_by_upc(upc, upc_cache)
            if found_size:
                size = found_size
                upc_sizes_resolved += 1

        if size and not name_already_has_size(name, size):
            name = f"{name} {size}"

        category = normalize_category(raw_category, f"{name} {brand}")

        haystack = f"{name} {brand}".lower()
        is_na = any(marker in haystack for marker in NA_NAME_MARKERS) or brand.lower() in NA_BRANDS
        if is_na or category not in ALCOHOL_CATEGORIES:
            known = brand.lower() in {b.lower() for b in known_brands}
            if is_na or not known or category == "Beverages":
                dropped["non-alcohol"] += 1
                continue
            category = "Beer" if category not in ALCOHOL_CATEGORIES else category

        item_id = re.sub(r"[^a-z0-9]+", "-", f"{brand}-{name}".lower()).strip("-")
        uk = canonical_upc_key(upc)
        ck = canonical_item_key(brand, name, size)

        # Multi-key deduplication (prevent doubling up)
        existing_idx = None
        dup_reason = None
        if uk and uk in idx_by_upc:
            existing_idx = idx_by_upc[uk]
            dup_reason = "upc"
        elif ck in idx_by_canon:
            existing_idx = idx_by_canon[ck]
            dup_reason = "item-match"
        elif item_id in idx_by_id:
            existing_idx = idx_by_id[item_id]
            dup_reason = "id"

        prev = (
            (existing_by_upc.get(uk) if uk else None)
            or existing_by_canon.get(ck)
            or existing_by_id.get(item_id)
            or {}
        )
        description = (
            raw_description
            if raw_description and raw_description.lower() != raw_name.lower()
            else prev.get("description")
        )
        abv = raw_abv or prev.get("abv")
        origin = normalize_text(raw_origin) if raw_origin else prev.get("origin")

        item_entry: dict = {
            "id": prev.get("id") or item_id,
            "name": name,
            "brand": brand,
            "category": category,
            "size": size,
            "price": price,
            "logo": resolve_logo(brand, aliases, overrides, by_slug, by_brand),
        }
        if upc or prev.get("upc"):
            item_entry["upc"] = upc or prev.get("upc")
        if abv:
            item_entry["abv"] = abv
        if origin:
            item_entry["origin"] = origin
        if description:
            item_entry["description"] = description

        if existing_idx is not None:
            dropped["duplicate"] += 1
            kept = items[existing_idx]
            deduplicated_list.append({
                "row": row_num,
                "kept": kept["name"],
                "duplicate": item_entry["name"],
                "reason": dup_reason,
            })
            # Merge richer fields & latest valid price without creating a duplicate
            merged = dict(kept)
            merged["price"] = item_entry["price"]
            for field in ("size", "upc", "abv", "origin", "description", "logo"):
                if not merged.get(field) and item_entry.get(field):
                    merged[field] = item_entry[field]
            items[existing_idx] = merged
            m_uk = canonical_upc_key(merged.get("upc"))
            if m_uk:
                idx_by_upc[m_uk] = existing_idx
            idx_by_canon[canonical_item_key(merged["brand"], merged["name"], merged.get("size", ""))] = existing_idx
            idx_by_id[merged["id"]] = existing_idx
            continue

        next_idx = len(items)
        items.append(item_entry)
        if uk:
            idx_by_upc[uk] = next_idx
        idx_by_canon[ck] = next_idx
        idx_by_id[item_entry["id"]] = next_idx

    if args.lookup_upc and upc_cache:
        save_upc_cache(upc_cache_path, upc_cache)

    missing: dict[str, str] = {}
    for item in items:
        if item["logo"] is None:
            missing[item["brand"]] = item["category"]

    if missing and args.fetch_missing:
        fetch_missing_logos(missing)
        aliases, overrides, by_slug, by_brand = load_logo_resolver()
        for item in items:
            if item["logo"] is None:
                item["logo"] = resolve_logo(item["brand"], aliases, overrides, by_slug, by_brand)
        missing = {i["brand"]: i["category"] for i in items if i["logo"] is None}

    order = {cat: idx for idx, cat in enumerate(ALCOHOL_CATEGORIES)}
    items.sort(key=lambda i: (order.get(i["category"], 99), i["name"].lower()))

    # Compute Original vs Updated diff report
    prev_by_id = {p["id"]: p for p in prev_items if isinstance(p, dict) and p.get("id")}
    next_by_id = {i["id"]: i for i in items}
    added_items = [i["name"] for i in items if i["id"] not in prev_by_id]
    removed_items = [p["name"] for p in prev_items if isinstance(p, dict) and p.get("id") and p["id"] not in next_by_id]
    updated_items = []
    for item in items:
        old = prev_by_id.get(item["id"])
        if not old:
            continue
        diffs = []
        if abs(float(old.get("price", 0)) - float(item["price"])) >= 0.005:
            diffs.append(f"price ${float(old.get('price', 0)):.2f} -> ${item['price']:.2f}")
        if (old.get("size") or "") != (item.get("size") or ""):
            diffs.append(f"size '{old.get('size', '')}' -> '{item.get('size', '')}'")
        if (old.get("name") or "") != (item.get("name") or ""):
            diffs.append(f"name '{old.get('name', '')}' -> '{item.get('name', '')}'")
        if diffs:
            updated_items.append({"name": item["name"], "changes": diffs})

    same_file = bool(prev_source_hash and prev_source_hash == source_hash and not added_items and not updated_items and not removed_items)

    catalog = {
        "sourceFile": input_path.name,
        "sourceHash": source_hash,
        **({"upcFile": upc_path.name, "upcHash": upc_hash} if upc_path and upc_hash else {}),
        "generatedAt": date.today().strftime("%B %d, %Y"),
        "itemCount": len(items),
        "items": items,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    args.report_dir.mkdir(parents=True, exist_ok=True)
    with (args.report_dir / "missing-logos.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["brand", "category"])
        for brand, category in sorted(missing.items()):
            writer.writerow([brand, category])

    diff_report = {
        "sourceFile": input_path.name,
        "sourceHash": source_hash,
        "previousSourceHash": prev_source_hash,
        "sameAsOriginal": same_file,
        "upcFile": upc_path.name if upc_path else None,
        "upcSizesResolved": upc_sizes_resolved,
        "addedCount": len(added_items),
        "updatedCount": len(updated_items),
        "removedCount": len(removed_items),
        "droppedNoPriceCount": len(dropped_no_price_list),
        "duplicatesMergedCount": len(deduplicated_list),
        "added": added_items,
        "updated": updated_items,
        "removed": removed_items,
        "droppedNoPrice": dropped_no_price_list,
        "duplicatesMerged": deduplicated_list,
    }
    (args.report_dir / "diff-report.json").write_text(
        json.dumps(diff_report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    resolved = sum(1 for i in items if i["logo"])
    counts = {c: sum(1 for i in items if i["category"] == c) for c in ALCOHOL_CATEGORIES}
    print(f"Read {len(rows)} rows from {input_path.name} (hash={source_hash})")
    print(
        f"File comparison: {'SAME AS ORIGINAL' if same_file else 'UPDATED'} "
        f"(+{len(added_items)} added, {len(updated_items)} updated, -{len(removed_items)} removed)"
    )
    print(
        f"Kept {len(items)} alcoholic beverage / liquor items "
        f"({', '.join(f'{c}: {n}' for c, n in counts.items())})"
    )
    print(f"Dropped: {dropped} | UPC sizes resolved: {upc_sizes_resolved}")
    print(f"Logos resolved: {resolved}/{len(items)}; missing: {sorted(missing) or 'none'}")
    print(f"Wrote {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
