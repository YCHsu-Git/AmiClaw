#!/usr/bin/env python3
"""
Extract every bordered table from an ASUS-style ODM spec PDF (or similar
multi-column PDFs with a diagonal confidentiality watermark) into per-table
CSV files, grouped by the document's numbered section headings.

Why not a plain `pdftotext` / naive pdfplumber dump?
  - These PDFs stamp a large rotated "Confidentiality Notice..." watermark on
    every page. A naive extract_text() call interleaves the rotated watermark
    glyphs with real cell text, corrupting columns.
  - Tables wrap across page breaks; a per-page dump splits one logical table
    into several disconnected CSVs.
  - There is no outline/bookmark for sub-sections, so tables can't be grouped
    by chapter without re-deriving the "1.2.3 Some Title" headings from text.

This script fixes all three: it drops non-upright (rotated/watermark) glyphs
before reading cell text, merges tables that continue onto the next page, and
tags every table with the nearest preceding numbered heading so the CSVs land
in a folder structure that mirrors the document's table of contents.

Usage:
    pip install -r requirements-pdf.txt
    python pdf_tables_to_csv.py input.pdf -o out_dir

Limitations (heuristic, review the manifest.csv before trusting blindly):
  - Heading detection assumes section titles are rendered in a bold font and
    match "N[.N[.N...]] Title" — true for the ASUS ODM BIOS spec family this
    was built for, but adjust HEADING_RE / BOLD_RATIO_THRESHOLD for others.
  - Only tables with visible ruling lines are extracted by default (the vast
    majority in this document family). Pass --strategy text to also attempt
    borderless tables; those are flagged low-confidence in the manifest.
"""

from __future__ import annotations

import argparse
import csv
import os
import re
import sys
from dataclasses import dataclass, field
from typing import Optional

try:
    import pdfplumber
except ImportError:
    sys.exit(
        "pdfplumber is required. Install it with:\n"
        "  pip install -r requirements-pdf.txt"
    )

HEADING_RE = re.compile(r"^(\d{1,2}(?:\.\d{1,2}){0,4})\.?\s+(.{2,90})$")
BOILERPLATE_RE = re.compile(
    r"^(ASUS Consumer ODM BIOS Specification|Confidential|"
    r"Inspiring Innovation.*Persistent Perfection)\s*\d*$",
    re.IGNORECASE,
)
BOLD_RATIO_THRESHOLD = 0.6
LINE_TOP_TOLERANCE = 2.5
PAGE_EDGE_MARGIN = 40  # pt; used to decide if a table touches top/bottom of page
CELL_BBOX_PAD = 1.0  # pt; guard against text sitting exactly on a ruling line


@dataclass
class Heading:
    page_index: int
    top: float
    number: str
    title: str

    @property
    def level(self) -> int:
        return self.number.count(".") + 1

    @property
    def chapter(self) -> str:
        return self.number.split(".")[0]


@dataclass
class ExtractedTable:
    page_start: int
    page_end: int
    top: float
    bottom: float
    rows: list[list[str]] = field(default_factory=list)
    section_number: str = "0"
    section_title: str = "Front Matter"
    confidence: str = "high"


def slugify(text: str, max_len: int = 48) -> str:
    text = re.sub(r"[^\w\s-]", "", text, flags=re.UNICODE).strip()
    text = re.sub(r"[\s_-]+", "_", text)
    return text[:max_len].strip("_") or "untitled"


def is_upright_char(obj: dict) -> bool:
    """Keep only normally-oriented text; drop diagonal watermark glyphs.

    pdfplumber's own `upright` flag only catches 180-degree flips (it checks
    matrix[0]>0 and matrix[3]>0), so a 45-degree rotated watermark still
    reports upright=True. Check the shear/rotation terms of the actual text
    matrix instead: for normal horizontal text b == c == 0.
    """
    if obj.get("object_type") != "char":
        return True
    if not obj.get("upright", True):
        return False
    matrix = obj.get("matrix")
    if not matrix:
        return True
    _, b, c, _, _, _ = matrix
    return abs(b) < 0.01 and abs(c) < 0.01


def normalize_cell_text(text: str) -> str:
    lines = [ln.strip() for ln in text.splitlines()]
    lines = [ln for ln in lines if ln]
    return "\n".join(lines)


def expand_bbox(bbox: tuple[float, float, float, float], page) -> tuple[float, float, float, float]:
    x0, top, x1, bottom = bbox
    return (
        max(0, x0 - CELL_BBOX_PAD),
        max(0, top - CELL_BBOX_PAD),
        min(page.width, x1 + CELL_BBOX_PAD),
        min(page.height, bottom + CELL_BBOX_PAD),
    )


def extract_headings(pdf: "pdfplumber.PDF") -> list[Heading]:
    headings: list[Heading] = []
    for page_index, page in enumerate(pdf.pages):
        # Filter rotated watermark glyphs first, otherwise stray words can
        # merge into a heading line and throw off the bold-ratio check.
        filtered = page.filter(is_upright_char)
        words = filtered.extract_words(extra_attrs=["fontname"], keep_blank_chars=False)
        lines: dict[float, list[dict]] = {}
        for w in words:
            key = round(w["top"] / LINE_TOP_TOLERANCE) * LINE_TOP_TOLERANCE
            lines.setdefault(key, []).append(w)

        for top, ws in sorted(lines.items()):
            ws.sort(key=lambda w: w["x0"])
            text = " ".join(w["text"] for w in ws).strip()
            if not text or BOILERPLATE_RE.match(text):
                continue
            bold_count = sum(1 for w in ws if "bold" in w.get("fontname", "").lower())
            bold_ratio = bold_count / len(ws)
            if bold_ratio < BOLD_RATIO_THRESHOLD:
                continue
            m = HEADING_RE.match(text)
            if not m:
                continue
            headings.append(Heading(page_index, ws[0]["top"], m.group(1), m.group(2).strip()))
    return headings


def build_chapter_titles(headings: list[Heading]) -> dict[str, str]:
    return {h.number: h.title for h in headings if "." not in h.number}


def section_for(page_index: int, top: float, headings: list[Heading]) -> Heading:
    best: Optional[Heading] = None
    for h in headings:
        if (h.page_index, h.top) <= (page_index, top):
            best = h
        else:
            break
    return best or Heading(0, 0, "0", "Front Matter")


def heading_between(a: Heading, b_page: int, b_top: float, headings: list[Heading]) -> bool:
    """True if any heading falls strictly between heading `a` and (b_page, b_top)."""
    for h in headings:
        if (a.page_index, a.top) < (h.page_index, h.top) < (b_page, b_top):
            return True
    return False


def table_settings_for(strategy: str) -> dict:
    if strategy == "text":
        return {"vertical_strategy": "text", "horizontal_strategy": "text"}
    return {
        "vertical_strategy": "lines",
        "horizontal_strategy": "lines",
        "snap_tolerance": 3,
        "join_tolerance": 3,
    }


def extract_tables_from_page(
    page, filtered_page, strategy: str, min_cols: int
) -> list[ExtractedTable]:
    # NOTE: row-count pruning happens after merge_continuations(), not here.
    # A table's final page can legitimately contribute just one row, and
    # filtering it out at this stage would make it impossible to merge.
    settings = table_settings_for(strategy)
    found = page.find_tables(table_settings=settings)
    results: list[ExtractedTable] = []

    for t in found:
        rows: list[list[str]] = []
        for row in t.rows:
            cells = row.cells
            if len(cells) < min_cols:
                continue
            row_text: list[str] = []
            for cell in cells:
                if cell is None:
                    row_text.append("")
                    continue
                bbox = expand_bbox(cell, page)
                cropped = filtered_page.within_bbox(bbox, relative=False)
                raw = cropped.extract_text() or ""
                row_text.append(normalize_cell_text(raw))
            if any(c for c in row_text):
                rows.append(row_text)

        if not rows:
            continue

        results.append(
            ExtractedTable(
                page_start=page.page_number - 1,
                page_end=page.page_number - 1,
                top=t.bbox[1],
                bottom=t.bbox[3],
                rows=rows,
                confidence="high" if strategy == "lines" else "low",
            )
        )
    return results


def merge_continuations(
    tables: list[ExtractedTable], page_heights: dict[int, float], headings: list[Heading]
) -> list[ExtractedTable]:
    merged: list[ExtractedTable] = []
    for t in tables:
        if merged:
            prev = merged[-1]
            same_flow = prev.page_end == t.page_start - 1
            prev_at_bottom = page_heights[prev.page_end] - prev.bottom < PAGE_EDGE_MARGIN
            cur_at_top = t.top < PAGE_EDGE_MARGIN
            same_cols = prev.rows and t.rows and len(prev.rows[0]) == len(t.rows[0])
            prev_section = section_for(prev.page_end, prev.bottom, headings)
            no_heading_between = not heading_between(prev_section, t.page_start, t.top, headings)

            if same_flow and prev_at_bottom and cur_at_top and same_cols and no_heading_between:
                new_rows = t.rows[1:] if t.rows[0] == prev.rows[0] else t.rows
                prev.rows.extend(new_rows)
                prev.page_end = t.page_end
                continue
        merged.append(t)
    return merged


def assign_sections(tables: list[ExtractedTable], headings: list[Heading]) -> None:
    for t in tables:
        h = section_for(t.page_start, t.top, headings)
        t.section_number = h.number
        t.section_title = h.title


def write_outputs(tables: list[ExtractedTable], chapter_titles: dict[str, str], out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    manifest_path = os.path.join(out_dir, "manifest.csv")
    seq_by_section: dict[str, int] = {}

    with open(manifest_path, "w", newline="", encoding="utf-8-sig") as mf:
        writer = csv.writer(mf)
        writer.writerow(
            ["file", "section", "section_title", "page_start", "page_end", "rows", "cols", "confidence"]
        )

        for t in tables:
            seq_by_section[t.section_number] = seq_by_section.get(t.section_number, 0) + 1
            seq = seq_by_section[t.section_number]

            chapter = t.section_number.split(".")[0]
            chapter_title = chapter_titles.get(chapter, "")
            chapter_folder = f"{chapter}_{slugify(chapter_title)}" if chapter_title else f"chapter_{chapter}"

            base_name = f"{t.section_number}_{slugify(t.section_title)}"
            if seq > 1:
                base_name += f"_{seq}"
            rel_path = os.path.join(chapter_folder, f"{base_name}.csv")
            full_path = os.path.join(out_dir, rel_path)
            os.makedirs(os.path.dirname(full_path), exist_ok=True)

            n_cols = max((len(r) for r in t.rows), default=0)
            with open(full_path, "w", newline="", encoding="utf-8-sig") as cf:
                csv.writer(cf).writerows(t.rows)

            writer.writerow(
                [
                    rel_path.replace(os.sep, "/"),
                    t.section_number,
                    t.section_title,
                    t.page_start + 1,
                    t.page_end + 1,
                    len(t.rows),
                    n_cols,
                    t.confidence,
                ]
            )

    print(f"Wrote {len(tables)} table(s) under: {out_dir}")
    print(f"Manifest: {manifest_path}")


def run(pdf_path: str, out_dir: str, strategy: str, min_rows: int, min_cols: int, verbose: bool) -> None:
    with pdfplumber.open(pdf_path) as pdf:
        if verbose:
            print(f"Scanning {len(pdf.pages)} pages for headings...")
        headings = extract_headings(pdf)
        chapter_titles = build_chapter_titles(headings)

        strategies = ["lines"] if strategy == "lines" else ["lines", "text"] if strategy == "auto" else [strategy]
        all_tables: list[ExtractedTable] = []
        page_heights: dict[int, float] = {}

        for page in pdf.pages:
            page_heights[page.page_number - 1] = page.height
            filtered_page = page.filter(is_upright_char)
            page_tables: list[ExtractedTable] = []
            for strat in strategies:
                page_tables = extract_tables_from_page(page, filtered_page, strat, min_cols)
                if page_tables:
                    break
            if verbose and page_tables:
                print(f"  page {page.page_number}: {len(page_tables)} table(s)")
            all_tables.extend(page_tables)

        merged = merge_continuations(all_tables, page_heights, headings)
        merged = [t for t in merged if len(t.rows) >= min_rows]
        assign_sections(merged, headings)
        write_outputs(merged, chapter_titles, out_dir)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pdf", help="Path to the input PDF")
    parser.add_argument("-o", "--output", default="pdf_tables_out", help="Output directory")
    parser.add_argument(
        "--strategy",
        choices=["lines", "text", "auto"],
        default="lines",
        help="Table detection strategy. 'auto' falls back to text-based detection per page if no ruled table is found.",
    )
    parser.add_argument("--min-rows", type=int, default=2)
    parser.add_argument("--min-cols", type=int, default=2)
    parser.add_argument("-v", "--verbose", action="store_true")
    args = parser.parse_args()

    run(args.pdf, args.output, args.strategy, args.min_rows, args.min_cols, args.verbose)


if __name__ == "__main__":
    main()
