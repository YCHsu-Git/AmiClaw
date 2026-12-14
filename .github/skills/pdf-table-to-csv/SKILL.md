---
name: pdf-table-to-csv
description: 'Convert bordered tables in ASUS/ODM-style spec PDFs (or any PDF with a diagonal confidentiality watermark and section-numbered headings, e.g. "1.2.3 Title") into per-table CSV files grouped by chapter. USE FOR: "把這份 PDF 轉成 CSV", "PDF 表格擷取", extracting Revision History / GPNV / hotkey tables from BIOS spec PDFs, any request to turn a PDF'\''s tables into structured data. Handles rotated watermark text contamination and tables that split across a page break — a naive pdftotext/pdfplumber dump gets both wrong.'
---

# PDF Table → CSV (watermarked, section-numbered spec documents)

## When to Use

- User asks to convert a PDF's tables to CSV, especially ASUS/ODM/AMI-style BIOS
  spec documents (numbered headings like `4.16. Shipping Mode Function`, a
  diagonal "Confidentiality Notice" watermark on every page, tables with
  visible ruling lines).
- Symptoms of the naive approach that this skill fixes:
  - Watermark glyphs interleaved into cell text (garbled columns).
  - A table's last row(s) missing because they landed on the next page.
  - No way to tell which section/chapter a table belongs to.

## Procedure

1. Install the bundled dependency once per environment:
   ```
   pip install -r ./scripts/requirements-pdf.txt
   ```
2. Run the converter against the input PDF:
   ```
   python ./scripts/pdf_tables_to_csv.py "<input.pdf>" -o <output_dir> -v
   ```
3. Open `<output_dir>/manifest.csv` first — it lists every extracted table's
   file path, section number/title, page range, row/col counts, and a
   `confidence` flag (`high` = ruled-table detection, `low` = text-heuristic
   fallback, only produced with `--strategy text`/`auto`). Use it to spot
   missed or spurious tables before trusting the CSVs.
4. Each table's CSV lives at
   `<output_dir>/<chapter_num>_<chapter_slug>/<section_num>_<section_slug>.csv`.

## How Correctness Is Achieved

- **Watermark removal**: pdfplumber's built-in `upright` flag only catches
  180° flips, so a 45°-rotated watermark still reads as "upright" text and
  would otherwise merge into cell content. The script filters characters by
  the actual text-rendering matrix (`b`/`c` shear terms ≈ 0) instead of
  trusting `upright`.
- **Cross-page table merge**: a table is continued from the previous page
  when column counts match, the prior table's bottom sits within
  `PAGE_EDGE_MARGIN` of the previous page's bottom edge, the new one starts
  within that margin of the next page's top edge, and no new heading appears
  between them. A duplicated header row on the continuation page is dropped
  automatically.
- **Section tagging**: headings are detected as bold, `N[.N...] Title`-shaped
  lines (see `HEADING_RE` / `BOLD_RATIO_THRESHOLD` in the script); every table
  is tagged with the nearest preceding heading so output folders mirror the
  document's table of contents.
- **Ruled tables only by default**: `--strategy lines` (the default) only
  extracts tables with visible grid borders, which is the overwhelming
  majority in this document family and avoids false positives from body text
  columns. Pass `--strategy text` or `--strategy auto` to also attempt
  borderless tables (flagged `low` confidence in the manifest — review before
  trusting).

## Key CLI Options

| Flag | Default | Purpose |
|---|---|---|
| `-o/--output` | `pdf_tables_out` | Output directory |
| `--strategy` | `lines` | `lines` (ruled tables only) / `text` (borderless heuristic) / `auto` (try lines, fall back to text per page) |
| `--min-rows` | 2 | Drop tables with fewer data rows than this **after** page-break merging |
| `--min-cols` | 2 | Drop malformed rows with fewer columns than this |
| `-v/--verbose` | off | Print per-page table counts while scanning |

## Adjusting for a Different Document Family

If the target PDF doesn't use bold `N.N Title` headings, edit `HEADING_RE`
and `BOLD_RATIO_THRESHOLD` in
[pdf_tables_to_csv.py](./scripts/pdf_tables_to_csv.py). If tables have no
ruling lines at all, start with `--strategy text` rather than reworking the
line-detection settings.
