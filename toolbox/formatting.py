"""Pure formatting and source-detection logic for Excel clipboard data.

This module intentionally has no Win32 dependency so it can be unit tested
without touching the real clipboard.
"""

from __future__ import annotations

from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Iterable, Sequence

# Formats that are written by Excel (and WPS Spreadsheets) themselves.  Their
# presence is a much stronger signal than "the clipboard contains HTML".
EXCEL_NATIVE_FORMATS = frozenset(
    {
        "Biff2",
        "Biff3",
        "Biff4",
        "Biff5",
        "Biff8",
        "Biff12",
        "XML Spreadsheet",
        "Microsoft Excel Worksheet",
    }
)
_NATIVE_FORMATS_CASEFOLD = {name.casefold(): name for name in EXCEL_NATIVE_FORMATS}

_HTML_EXCEL_MARKERS = (
    "excel.sheet",
    "urn:schemas-microsoft-com:office:excel",
    "<x:excelworkbook",
)

_DELIMITERS = {
    "tab": "\t",
    "comma": ",",
    "space": "  ",
}

DELIMITER_LABELS = {
    "tab": "制表符",
    "comma": "逗号",
    "space": "空格",
}


@dataclass(frozen=True)
class ClipboardPayload:
    """The subset of clipboard data needed to detect and format Excel data."""

    text: str = ""
    html: str = ""
    format_names: tuple[str, ...] = ()
    has_image: bool = False

    @property
    def names(self) -> set[str]:
        return {name.casefold() for name in self.format_names}


@dataclass(frozen=True)
class FormatResult:
    text: str
    rows: int
    columns: int
    values: tuple[tuple[str, ...], ...]
    delimiter: str = "tab"

    @property
    def cell_count(self) -> int:
        return sum(len(row) for row in self.values)

    @property
    def size_label(self) -> str:
        return f"{self.rows} 行 × {self.columns} 列"


class NoConvertibleTextError(ValueError):
    """Raised when an Excel copy contains no readable cell text."""


def detect_excel_source(payload: ClipboardPayload) -> str | None:
    """Return a short reason when the payload looks like an Excel copy."""

    native = sorted(
        _NATIVE_FORMATS_CASEFOLD[name.casefold()]
        for name in payload.format_names
        if name.casefold() in _NATIVE_FORMATS_CASEFOLD
    )
    if native:
        return f"Excel 专用剪贴板格式（{native[0]}）"

    lowered_html = payload.html.casefold()
    if lowered_html and any(marker in lowered_html for marker in _HTML_EXCEL_MARKERS):
        return "Excel 生成的 HTML 表格"

    return None


def detect_feishu_bitable_source(payload: ClipboardPayload) -> str | None:
    """Detect a Feishu/Lark Bitable copy by its dedicated HTML marker."""

    lowered_html = payload.html.casefold()
    if lowered_html and (
        "byte-bitable" in lowered_html or "data-byte-bitable" in lowered_html
    ):
        return "飞书多维表"
    return None


def is_excel_payload(payload: ClipboardPayload) -> bool:
    return detect_excel_source(payload) is not None


def normalize_newlines(value: str) -> str:
    return value.replace("\r\n", "\n").replace("\r", "\n")


def parse_table_text(text: str) -> list[list[str]]:
    """Parse the tab-separated text Excel places on the clipboard.

    Excel does not use RFC CSV quoting.  It only wraps a cell in quotes when
    that cell contains a tab or a line break, and it leaves a value such as
    ``"hello"`` untouched.  Feeding its text to ``csv.reader`` would therefore
    silently remove legitimate leading/trailing quote characters.  This small
    parser unwraps only a quoted section that actually contains a tab or line
    break, which matches Excel's behaviour and keeps literal quotes intact.
    """

    normalized = normalize_newlines(text).lstrip("\ufeff")
    if not normalized:
        return []

    rows: list[list[str]] = []
    row: list[str] = []
    index = 0
    length = len(normalized)

    while index <= length:
        if index == length:
            if row:
                rows.append(row)
            break

        value, next_index = _read_tsv_field(normalized, index)
        row.append(value)
        index = next_index

        if index < length and normalized[index] == "\t":
            index += 1
            continue
        if index < length and normalized[index] == "\n":
            rows.append(row)
            row = []
            index += 1
            continue
        if index >= length:
            rows.append(row)
            break

        # Defensive fallback for malformed clipboard data: treat the current
        # character as a literal and keep moving instead of losing the rest.
        row[-1] += normalized[index]
        index += 1

    while rows and all(cell == "" for cell in rows[-1]):
        rows.pop()
    return rows


def _read_tsv_field(text: str, start: int) -> tuple[str, int]:
    length = len(text)
    if text[start] == '"':
        end = _find_wrapped_field_end(text, start)
        if end is not None:
            content_end, after_end = end
            return text[start + 1 : content_end], after_end

    index = start
    while index < length and text[index] not in "\t\n":
        index += 1
    return text[start:index], index


def _find_wrapped_field_end(text: str, start: int) -> tuple[int, int] | None:
    """Return (closing-quote index, index after it) for an Excel wrapper.

    A closing quote only counts when followed by a tab, a newline, or the end
    of the text.  The wrapped content must contain a tab or line break;
    otherwise a literal value such as ``"hello"`` would be mistaken for a
    quoted field.
    """

    length = len(text)
    index = start + 1
    while index < length:
        if text[index] == '"':
            next_index = index + 1
            if next_index < length and text[next_index] in "\t\n":
                candidate = text[start + 1 : index]
                if "\t" in candidate or "\n" in candidate:
                    return index, next_index
            elif next_index == length:
                candidate = text[start + 1 : index]
                if "\t" in candidate or "\n" in candidate:
                    return index, next_index
        index += 1
    return None


def _render_rows(rows: Sequence[Sequence[str]], delimiter_key: str) -> str:
    if not rows:
        return ""

    if delimiter_key not in _DELIMITERS:
        raise ValueError(f"Unknown delimiter: {delimiter_key!r}")

    # The output is meant to be pasted as human-readable plain text, not to be
    # a CSV/TSV file.  Joining raw values keeps quotes and punctuation clean.
    # For the single-line separators a line break inside a cell is flattened so
    # one spreadsheet row stays one visible line.
    if delimiter_key == "tab":
        return "\r\n".join("\t".join(cell for cell in row) for row in rows)

    separator = ", " if delimiter_key == "comma" else "  "
    return "\r\n".join(
        separator.join(cell.replace("\r", " ").replace("\n", " ") for cell in row)
        for row in rows
    )


def render_table(rows: Sequence[Sequence[str]], delimiter_key: str = "tab") -> FormatResult:
    if not rows:
        raise NoConvertibleTextError("剪贴板中没有可转换的单元格文本")

    normalized = [list(row) for row in rows]
    columns = max(len(row) for row in normalized)
    for row in normalized:
        row.extend([""] * (columns - len(row)))

    if not any(cell.strip() for row in normalized for cell in row):
        raise NoConvertibleTextError("剪贴板中没有可转换的单元格文本")

    values = tuple(tuple(row) for row in normalized)
    return FormatResult(
        text=_render_rows(values, delimiter_key),
        rows=len(values),
        columns=columns,
        values=values,
        delimiter=delimiter_key,
    )


def format_cells(text: str, delimiter_key: str = "tab") -> FormatResult:
    return render_table(parse_table_text(text), delimiter_key)


class _TableParser(HTMLParser):
    """Small, tolerant HTML-table reader for Excel's clipboard HTML."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.raw_rows: list[list[tuple[str, int, int]]] = []
        self._row: list[tuple[str, int, int]] | None = None
        self._cell: list[str] | None = None
        self._colspan = 1
        self._rowspan = 1
        self._after_break = False
        self._table_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag == "table":
            self._table_depth += 1
        elif tag == "tr" and self._table_depth == 1:
            self._row = []
        elif tag in {"td", "th"} and self._table_depth == 1:
            self._cell = []
            self._colspan = 1
            self._rowspan = 1
            self._after_break = False
            for name, value in attrs:
                if not value:
                    continue
                if name.lower() == "colspan" and value.isdigit():
                    self._colspan = max(1, min(int(value), 200))
                elif name.lower() == "rowspan" and value.isdigit():
                    self._rowspan = max(1, min(int(value), 200))
        elif tag == "br" and self._cell is not None:
            self._cell.append("\n")
            self._after_break = True

    def _finish_cell(self) -> None:
        if self._cell is None:
            return
        if self._row is None:
            self._row = []
        value = "".join(self._cell).replace("\u00a0", " ").strip("\r\n")
        self._row.append((value, self._colspan, self._rowspan))
        self._cell = None

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in {"td", "th"}:
            self._finish_cell()
        elif tag == "tr" and self._table_depth == 1:
            self._finish_cell()
            if self._row is not None:
                self.raw_rows.append(self._row)
                self._row = None
        elif tag == "table":
            if self._table_depth == 1 and self._row is not None:
                self._finish_cell()
                self.raw_rows.append(self._row)
                self._row = None
            self._table_depth = max(0, self._table_depth - 1)

    def handle_data(self, data: str) -> None:
        if self._cell is None:
            return
        data = data.replace("\r\n", "\n").replace("\r", "\n")
        if self._after_break:
            data = data.lstrip(" \t\n")
            if not data:
                return
            self._after_break = False
        self._cell.append(data)


def _build_table_grid(
    raw_rows: Sequence[Sequence[tuple[str, int, int]]],
) -> list[list[str]]:
    """Apply colspan/rowspan so every row lines up in the same columns."""

    grid: list[list[str]] = []
    active_spans: dict[int, int] = {}  # column -> remaining covered rows

    for raw_cells in raw_rows:
        occupied = set(active_spans)
        row: list[str] = []
        future_spans: dict[int, int] = {}

        def ensure_width(width: int) -> None:
            if len(row) < width:
                row.extend([""] * (width - len(row)))

        column = 0
        for value, colspan, rowspan in raw_cells:
            while column in occupied:
                column += 1
            ensure_width(column + colspan)
            row[column] = value
            for offset in range(colspan):
                covered = column + offset
                occupied.add(covered)
                if offset:
                    row[covered] = ""
                if rowspan > 1:
                    future_spans[covered] = max(
                        future_spans.get(covered, 0), rowspan - 1
                    )
            column += colspan

        ensure_width((max(occupied) + 1) if occupied else len(row))
        grid.append(row)

        # Existing spans were consumed by this row; newly created spans start
        # covering the next row.
        active_spans = {
            covered: remaining - 1
            for covered, remaining in active_spans.items()
            if remaining > 1
        }
        for covered, remaining in future_spans.items():
            active_spans[covered] = max(active_spans.get(covered, 0), remaining)

    return grid


def parse_html_table(html: str) -> list[list[str]]:
    parser = _TableParser()
    try:
        parser.feed(html)
    except Exception:
        return []
    rows = _build_table_grid(parser.raw_rows)
    while rows and all(cell == "" for cell in rows[-1]):
        rows.pop()
    return rows


def format_payload(
    payload: ClipboardPayload,
    delimiter_key: str = "tab",
) -> FormatResult:
    """Turn an Excel clipboard payload into plain text.

    Excel's HTML fragment preserves cell boundaries and formatted display
    values without the quote ambiguity of its tab-separated export, so it is
    preferred when present.  The text export remains the fallback.
    """

    html_rows = parse_html_table(payload.html)
    if html_rows:
        return render_table(html_rows, delimiter_key)

    if payload.text.strip():
        return format_cells(payload.text, delimiter_key)

    raise NoConvertibleTextError("剪贴板中没有可转换的单元格文本")


def format_feishu_payload(payload: ClipboardPayload) -> FormatResult:
    """Format a Feishu Bitable copy for pasting into Excel.

    Feishu puts literal tabs and newlines in the copied cell text.  Excel's
    HTML paste path collapses those characters, so the clipboard is rewritten
    as tab-separated plain text.  Excel then splits tabs into columns and
    newlines into rows instead of placing everything in one cell.
    """

    source = normalize_newlines(payload.text).lstrip("\ufeff")
    if source.strip():
        values: list[tuple[str, ...]] = []
        for line in source.rstrip("\n").split("\n"):
            # Feishu joins separate Bitable cells with an empty line.  Keeping
            # that line creates an unwanted blank Excel row (rendered with two
            # tab stops), so drop separator-only rows.
            if not line.strip():
                continue
            values.append(tuple(line.split("\t")))
        return render_table(values, "tab")

    # Some Bitable/rich-text copies only expose HTML.  The table parser keeps
    # the literal newlines inside each cell.
    rows = parse_html_table(payload.html)
    if rows:
        return render_table(rows, "tab")

    raise NoConvertibleTextError("飞书多维表剪贴板中没有可转换的文本")


def preview_rows(
    rows: Iterable[Sequence[str]],
    max_rows: int = 5,
    max_columns: int = 5,
) -> list[list[str]]:
    """Trim a table for the compact GUI preview."""

    result: list[list[str]] = []
    for row in list(rows)[:max_rows]:
        trimmed = [str(cell) for cell in list(row)[:max_columns]]
        if len(row) > max_columns:
            trimmed[-1] = trimmed[-1] + " …"
        result.append(trimmed)
    return result
