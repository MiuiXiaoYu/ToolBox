"""Tkinter interface for the local Excel clipboard toolbox."""

from __future__ import annotations

import ctypes
import sys
import tkinter as tk
from datetime import datetime
from pathlib import Path
from tkinter import font as tkfont
from typing import Callable, Sequence

from .clipboard import ClipboardError, ClipboardService
from .formatting import (
    DELIMITER_LABELS,
    ClipboardPayload,
    FormatResult,
    NoConvertibleTextError,
    detect_excel_source,
    detect_feishu_bitable_source,
    format_cells,
    format_feishu_payload,
    format_payload,
    render_table,
)
from .settings import SettingsStore
from .toast import CompletionToast

APP_NAME = "工具箱"
APP_VERSION = "1.0.0"

COMPACT_WIDTH = 560
COMPACT_HEIGHT = 360
COMPACT_MIN_WIDTH = 480
COMPACT_MIN_HEIGHT = 340

# ---------------------------------------------------------------------------
# Palette and typography
# ---------------------------------------------------------------------------

BG = "#F3F6FA"
CARD = "#FFFFFF"
SIDEBAR = "#0E1A2B"
SIDEBAR_ITEM = "#17263B"
SIDEBAR_LINE = "#22334D"
SIDEBAR_MUTED = "#8FA2BA"
TEXT = "#0F172A"
TEXT_SOFT = "#334155"
MUTED = "#64748B"
FAINT = "#94A3B8"
BORDER = "#E2E8F0"
BORDER_STRONG = "#CBD5E1"
ACCENT = "#0E9F6E"
ACCENT_HOVER = "#0B8A5E"
ACCENT_DARK = "#087A53"
ACCENT_SOFT = "#E8F8F1"
ACCENT_LINE = "#B7EBD8"
WARN = "#B45309"
WARN_SOFT = "#FFF7ED"
DARK_PANEL = "#0B1526"
DARK_LINE = "#1E2E46"
DARK_TEXT = "#DCE7F5"
DARK_MUTED = "#7890AC"

SAMPLE_TSV = (
    "姓名\t部门\t备注\n"
    "张三\t研发\t负责核心模块\n"
    "李四\t销售\t华东区域\n"
    "王五\t财务\t月度结算"
)

DELIMITER_OPTIONS = (
    ("tab", "制表符"),
    ("comma", "逗号"),
    ("space", "空格"),
)


def prepare_windows_process() -> None:
    """Enable crisp DPI handling and taskbar identity before Tk starts."""

    try:
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            try:
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass

    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
            "ToolBox.ExcelClipboardFormatter.1"
        )
    except Exception:
        pass


def resource_path(name: str) -> Path:
    if getattr(sys, "frozen", False):
        base = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    else:
        base = Path(__file__).resolve().parent.parent
    return base / "assets" / name


def rounded_rectangle(
    canvas: tk.Canvas,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    radius: float,
    **kwargs,
) -> int:
    radius = max(0, min(radius, (x2 - x1) / 2, (y2 - y1) / 2))
    points = [
        x1 + radius,
        y1,
        x2 - radius,
        y1,
        x2,
        y1,
        x2,
        y1 + radius,
        x2,
        y2 - radius,
        x2,
        y2,
        x2 - radius,
        y2,
        x1 + radius,
        y2,
        x1,
        y2,
        x1,
        y2 - radius,
        x1,
        y1 + radius,
        x1,
        y1,
    ]
    return canvas.create_polygon(points, smooth=True, splinesteps=32, **kwargs)


def ellipsize(value: str, limit: int) -> str:
    value = value.replace("\r", " ").replace("\n", " ")
    if len(value) <= limit:
        return value
    return value[: max(1, limit - 1)] + "…"


# ---------------------------------------------------------------------------
# Small custom widgets
# ---------------------------------------------------------------------------


class HoverButton(tk.Button):
    def __init__(
        self,
        master,
        text: str,
        command: Callable[[], None],
        *,
        bg: str,
        hover_bg: str,
        fg: str,
        font,
        padx: int = 14,
        pady: int = 7,
    ) -> None:
        super().__init__(
            master,
            text=text,
            command=command,
            bg=bg,
            fg=fg,
            activebackground=hover_bg,
            activeforeground=fg,
            font=font,
            bd=0,
            relief="flat",
            cursor="hand2",
            padx=padx,
            pady=pady,
            highlightthickness=0,
            takefocus=0,
        )
        self._normal_bg = bg
        self._hover_bg = hover_bg
        self.bind("<Enter>", lambda _event: self.configure(bg=self._hover_bg))
        self.bind("<Leave>", lambda _event: self.configure(bg=self._normal_bg))


class RoundButton(tk.Canvas):
    """A small canvas-drawn button that keeps native-looking rounded corners."""

    def __init__(
        self,
        master,
        text: str,
        command: Callable[[], None],
        *,
        width: int = 176,
        height: int = 38,
        bg: str,
        fill: str,
        hover_fill: str,
        fg: str = "#FFFFFF",
        border: str | None = None,
        font=None,
    ) -> None:
        super().__init__(
            master,
            width=width,
            height=height,
            bg=bg,
            bd=0,
            highlightthickness=0,
            cursor="hand2",
            takefocus=1,
        )
        self._width = width
        self._height = height
        self._fill = fill
        self._hover_fill = hover_fill
        self._border = border
        self._fg = fg
        self._command = command
        self._text = text
        self._font = font
        self.bind("<Button-1>", self._invoke)
        self.bind("<Return>", self._invoke)
        self.bind("<space>", self._invoke)
        self.bind("<Enter>", lambda _event: self._draw(self._hover_fill))
        self.bind("<Leave>", lambda _event: self._draw(self._fill))
        self.bind("<FocusIn>", lambda _event: self._draw(self._fill, focus=True))
        self.bind("<FocusOut>", lambda _event: self._draw(self._fill))
        self._draw(self._fill)

    def _invoke(self, _event=None) -> None:
        self.focus_set()
        self._command()

    def set_text(self, text: str) -> None:
        self._text = text
        self._draw(self._fill)

    def _draw(self, fill: str, focus: bool = False) -> None:
        self.delete("all")
        outline = ACCENT_DARK if focus else (self._border or fill)
        rounded_rectangle(
            self,
            1,
            1,
            self._width - 1,
            self._height - 1,
            9,
            fill=fill,
            outline=outline,
            width=1 if self._border or focus else 0,
        )
        self.create_text(
            self._width / 2,
            self._height / 2,
            text=self._text,
            fill=self._fg,
            font=self._font,
        )


class ToggleSwitch(tk.Canvas):
    def __init__(
        self,
        master,
        value: bool,
        command: Callable[[bool], None],
        *,
        bg: str,
    ) -> None:
        super().__init__(
            master,
            width=48,
            height=28,
            bg=bg,
            bd=0,
            highlightthickness=0,
            cursor="hand2",
            takefocus=1,
        )
        self._value = bool(value)
        self._command = command
        self._position = 1.0 if value else 0.0
        self._animation_job: str | None = None
        self.bind("<Button-1>", self._toggle)
        self.bind("<space>", self._toggle)
        self.bind("<Return>", self._toggle)
        self.bind("<FocusIn>", lambda _event: self._draw())
        self.bind("<FocusOut>", lambda _event: self._draw())
        self._draw()

    @property
    def value(self) -> bool:
        return self._value

    def set_value(self, value: bool, *, animate: bool = False) -> None:
        value = bool(value)
        if value == self._value:
            self._position = 1.0 if value else 0.0
            self._draw()
            return
        self._value = value
        if animate:
            self._animate_to(1.0 if value else 0.0)
        else:
            self._position = 1.0 if value else 0.0
            self._draw()

    def _toggle(self, _event=None) -> None:
        self.focus_set()
        self.set_value(not self._value, animate=True)
        self._command(self._value)

    def _animate_to(self, target: float) -> None:
        if self._animation_job:
            self.after_cancel(self._animation_job)
            self._animation_job = None
        step = 0.14 if target > self._position else -0.14

        def tick() -> None:
            self._position += step
            if (step > 0 and self._position >= target) or (
                step < 0 and self._position <= target
            ):
                self._position = target
                self._animation_job = None
            else:
                self._animation_job = self.after(12, tick)
            self._draw()

        tick()

    def _draw(self) -> None:
        self.delete("all")
        on = self._value
        track = ACCENT if on else "#CBD5E1"
        rounded_rectangle(self, 1, 2, 47, 26, 12, fill=track, outline=track)
        x = 3 + (self._position * 20)
        self.create_oval(
            x,
            4,
            x + 20,
            24,
            fill="#FFFFFF",
            outline="#FFFFFF",
        )
        if self.focus_get() is self:
            self.create_oval(1, 2, 47, 26, outline=ACCENT_LINE, width=2)


class StatusChip(tk.Frame):
    def __init__(self, master, *, bg: str) -> None:
        super().__init__(
            master,
            bg=ACCENT_SOFT,
            highlightthickness=1,
            highlightbackground=ACCENT_LINE,
            bd=0,
        )
        self._dot = tk.Canvas(
            self, width=8, height=8, bg=ACCENT_SOFT, bd=0, highlightthickness=0
        )
        self._dot.pack(side="left", padx=(10, 6), pady=6)
        self._label = tk.Label(
            self,
            text="监听中",
            bg=ACCENT_SOFT,
            fg=ACCENT_DARK,
            font=None,
        )
        self._label.pack(side="left", padx=(0, 10), pady=3)
        self.set_state(True, "监听中")

    def set_font(self, font) -> None:
        self._label.configure(font=font)

    def set_state(self, active: bool, text: str) -> None:
        fill = ACCENT_SOFT if active else "#F1F5F9"
        line = ACCENT_LINE if active else BORDER
        fg = ACCENT_DARK if active else MUTED
        dot = ACCENT if active else FAINT
        self.configure(bg=fill, highlightbackground=line)
        self._dot.configure(bg=fill)
        self._label.configure(bg=fill, fg=fg, text=text)
        self._dot.delete("all")
        self._dot.create_oval(1, 1, 7, 7, fill=dot, outline=dot)


class SegmentedControl(tk.Frame):
    def __init__(
        self,
        master,
        options: Sequence[tuple[str, str]],
        value: str,
        command: Callable[[str], None],
        *,
        font,
        bg: str,
    ) -> None:
        super().__init__(
            master,
            bg="#F1F5F9",
            highlightthickness=1,
            highlightbackground=BORDER,
            bd=0,
        )
        self._value = value
        self._command = command
        self._buttons: dict[str, tk.Button] = {}
        self._font = font
        for index, (key, label) in enumerate(options):
            button = tk.Button(
                self,
                text=label,
                command=lambda k=key: self.set_value(k, notify=True),
                font=font,
                bd=0,
                relief="flat",
                highlightthickness=0,
                cursor="hand2",
                padx=13,
                pady=5,
                takefocus=0,
            )
            button.pack(side="left", padx=(3 if index == 0 else 0, 3 if index == len(options) - 1 else 0), pady=3)
            self._buttons[key] = button
        self._paint()

    @property
    def value(self) -> str:
        return self._value

    def set_value(self, value: str, *, notify: bool = False) -> None:
        if value not in self._buttons:
            return
        self._value = value
        self._paint()
        if notify:
            self._command(value)

    def _paint(self) -> None:
        for key, button in self._buttons.items():
            selected = key == self._value
            button.configure(
                bg=CARD if selected else "#F1F5F9",
                fg=ACCENT_DARK if selected else MUTED,
                activebackground=CARD if selected else "#E8EEF5",
                activeforeground=ACCENT_DARK if selected else TEXT_SOFT,
                font=(
                    self._font[0],
                    self._font[1],
                    "bold" if selected else "normal",
                ),
            )


class Card(tk.Frame):
    def __init__(self, master, *, padx: int = 18, pady: int = 15) -> None:
        super().__init__(
            master,
            bg=CARD,
            highlightthickness=1,
            highlightbackground=BORDER,
            bd=0,
        )
        self.body = tk.Frame(self, bg=CARD)
        self.body.pack(fill="both", expand=True, padx=padx, pady=pady)


# ---------------------------------------------------------------------------
# Main application
# ---------------------------------------------------------------------------


class ToolBoxApp:
    POLL_INTERVAL_MS = 280

    def __init__(
        self,
        root: tk.Tk,
        *,
        settings_store: SettingsStore | None = None,
        clipboard_service: ClipboardService | None = None,
    ) -> None:
        self.root = root
        self.store = settings_store or SettingsStore()
        self.settings = self.store.load()
        self.service = clipboard_service or ClipboardService()

        self._ui_font = "Microsoft YaHei UI"
        self._mono_font = "Consolas"
        self._poll_job: str | None = None
        self._notice_job: str | None = None
        self._convert_job: str | None = None
        self._closing = False
        self._converted_count = 0
        self._last_result: FormatResult | None = None
        self._last_values: tuple[tuple[str, ...], ...] = ()
        self._last_was_sample = True
        self._last_is_feishu = False
        self._preview_columns = 3
        self._tab_stop_width = 0
        self._sample_result = format_cells(SAMPLE_TSV)
        self._normal_geometry: str | None = None
        self._compact_geometry: str | None = None

        self._configure_root()
        self._choose_fonts()
        self.toast = CompletionToast(self.root, ui_font=self._ui_font)
        self._build_sidebar()
        self._build_main()
        self._build_compact_main()
        self._apply_settings()
        self._show_sample()
        self._log("等待复制 Excel 或飞书单元格…", kind="idle")

        self.root.protocol("WM_DELETE_WINDOW", self.close)
        self.root.bind("<F1>", lambda _event: self._show_help())
        self.root.bind("<Control-q>", lambda _event: self.close())
        self._poll_job = self.root.after(350, self._poll_clipboard)
        if self.settings.enabled:
            self._convert_job = self.root.after(650, self._convert_current_on_start)

    # -- window / fonts -----------------------------------------------------

    def _configure_root(self) -> None:
        self.root.title(f"{APP_NAME} · Excel 复制格式化")
        self.root.configure(bg=BG)

        screen_w = self.root.winfo_screenwidth()
        screen_h = self.root.winfo_screenheight()
        width = min(1060, max(900, screen_w - 120))
        height = min(730, max(630, screen_h - 100))
        x = max(0, (screen_w - width) // 2)
        y = max(0, (screen_h - height) // 2 - 12)
        self._normal_geometry = f"{width}x{height}+{x}+{y}"

        compact_x = max(0, (screen_w - COMPACT_WIDTH) // 2)
        compact_y = max(0, (screen_h - COMPACT_HEIGHT) // 2)
        self._compact_geometry = (
            f"{COMPACT_WIDTH}x{COMPACT_HEIGHT}+{compact_x}+{compact_y}"
        )

        if self.settings.compact:
            self.root.minsize(COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT)
            self.root.geometry(self._compact_geometry)
        else:
            self.root.minsize(900, 630)
            self.root.geometry(self._normal_geometry)

        try:
            self.root.iconbitmap(default=str(resource_path("toolbox.ico")))
        except tk.TclError:
            pass

        self.root.grid_rowconfigure(0, weight=1)
        self.root.grid_columnconfigure(1, weight=1)

    def _choose_fonts(self) -> None:
        families = {name.casefold(): name for name in tkfont.families(self.root)}
        for candidate in ("Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI"):
            if candidate.casefold() in families:
                self._ui_font = families[candidate.casefold()]
                break
        for candidate in ("Cascadia Mono", "Consolas", "Courier New"):
            if candidate.casefold() in families:
                self._mono_font = families[candidate.casefold()]
                break

    def _font(self, size: int, weight: str = "normal"):
        return (self._ui_font, size, weight)

    # -- sidebar ------------------------------------------------------------

    def _draw_logo(self, canvas: tk.Canvas, size: int) -> None:
        unit = size / 38
        rounded_rectangle(
            canvas,
            1,
            1,
            size - 1,
            size - 1,
            10 * unit,
            fill=ACCENT,
            outline=ACCENT,
        )
        for row in range(2):
            for col in range(2):
                x = 10 * unit + col * 10 * unit
                y = 10 * unit + row * 10 * unit
                edge = 7 * unit
                rounded_rectangle(
                    canvas,
                    x,
                    y,
                    x + edge,
                    y + edge,
                    2 * unit,
                    fill="#FFFFFF",
                    outline="#FFFFFF",
                )

    def _build_sidebar(self) -> None:
        bar = tk.Frame(self.root, bg=SIDEBAR, width=218)
        bar.grid(row=0, column=0, sticky="nsew")
        bar.grid_propagate(False)
        self.sidebar = bar

        brand = tk.Frame(bar, bg=SIDEBAR)
        brand.pack(fill="x", padx=20, pady=(22, 0))

        logo = tk.Canvas(
            brand, width=38, height=38, bg=SIDEBAR, bd=0, highlightthickness=0
        )
        logo.pack(side="left")
        self._draw_logo(logo, 38)

        brand_text = tk.Frame(brand, bg=SIDEBAR)
        brand_text.pack(side="left", padx=(10, 0))
        tk.Label(
            brand_text,
            text=APP_NAME,
            bg=SIDEBAR,
            fg="#F8FAFC",
            font=self._font(14, "bold"),
            anchor="w",
        ).pack(anchor="w")
        tk.Label(
            brand_text,
            text="T O O L B O X",
            bg=SIDEBAR,
            fg=SIDEBAR_MUTED,
            font=self._font(6),
            anchor="w",
        ).pack(anchor="w", pady=(1, 0))

        tk.Label(
            bar,
            text="工具",
            bg=SIDEBAR,
            fg=SIDEBAR_MUTED,
            font=self._font(8, "bold"),
            anchor="w",
        ).pack(fill="x", padx=22, pady=(30, 8))

        active = tk.Frame(bar, bg=SIDEBAR_ITEM, height=52)
        active.pack(fill="x", padx=12)
        active.pack_propagate(False)
        tk.Frame(active, bg=ACCENT, width=3).pack(side="left", fill="y")
        tk.Label(
            active,
            text="▦",
            bg=SIDEBAR_ITEM,
            fg="#6EE7B7",
            font=(self._ui_font, 16),
        ).pack(side="left", padx=(12, 9))
        item_text = tk.Frame(active, bg=SIDEBAR_ITEM)
        item_text.pack(side="left", fill="y", pady=8)
        tk.Label(
            item_text,
            text="Excel 复制格式化",
            bg=SIDEBAR_ITEM,
            fg="#F8FAFC",
            font=self._font(9, "bold"),
            anchor="w",
        ).pack(anchor="w")
        tk.Label(
            item_text,
            text="剪贴板工具",
            bg=SIDEBAR_ITEM,
            fg=SIDEBAR_MUTED,
            font=self._font(7),
            anchor="w",
        ).pack(anchor="w")

        future = tk.Frame(bar, bg=SIDEBAR)
        future.pack(fill="x", padx=20, pady=(10, 0))
        tk.Label(
            future,
            text="＋",
            bg=SIDEBAR,
            fg="#52657E",
            font=self._font(13),
        ).pack(side="left")
        tk.Label(
            future,
            text="更多工具",
            bg=SIDEBAR,
            fg="#52657E",
            font=self._font(9),
        ).pack(side="left", padx=(8, 0))
        tk.Label(
            future,
            text="即将上线",
            bg=SIDEBAR,
            fg="#52657E",
            font=self._font(7),
        ).pack(side="right", pady=2)

        tk.Frame(bar, bg=SIDEBAR).pack(fill="both", expand=True)

        privacy = tk.Frame(
            bar,
            bg="#142338",
            highlightthickness=1,
            highlightbackground=SIDEBAR_LINE,
        )
        privacy.pack(fill="x", padx=16, pady=(0, 12))
        privacy_inner = tk.Frame(privacy, bg="#142338")
        privacy_inner.pack(fill="x", padx=12, pady=11)
        lock_row = tk.Frame(privacy_inner, bg="#142338")
        lock_row.pack(fill="x")
        dot = tk.Canvas(
            lock_row, width=8, height=8, bg="#142338", bd=0, highlightthickness=0
        )
        dot.pack(side="left", pady=(2, 0))
        dot.create_oval(1, 1, 7, 7, fill="#34D399", outline="#34D399")
        tk.Label(
            lock_row,
            text="隐私优先",
            bg="#142338",
            fg="#D8E4F2",
            font=self._font(8, "bold"),
        ).pack(side="left", padx=(6, 0))
        tk.Label(
            privacy_inner,
            text="所有数据只在本机处理\n不联网 · 不上传",
            bg="#142338",
            fg=SIDEBAR_MUTED,
            font=self._font(7),
            justify="left",
            anchor="w",
        ).pack(anchor="w", pady=(5, 0))

        tk.Label(
            bar,
            text=f"v{APP_VERSION}",
            bg=SIDEBAR,
            fg="#52657E",
            font=self._font(7),
            anchor="w",
        ).pack(fill="x", padx=22, pady=(0, 16))

    # -- main content -------------------------------------------------------

    def _build_main(self) -> None:
        content = tk.Frame(self.root, bg=BG)
        content.grid(row=0, column=1, sticky="nsew")
        content.grid_columnconfigure(0, weight=1)
        content.grid_rowconfigure(3, weight=1)
        self.main_content = content

        header = tk.Frame(content, bg=BG)
        header.grid(row=0, column=0, sticky="ew", padx=28, pady=(18, 0))
        header.grid_columnconfigure(0, weight=1)
        tk.Label(
            header,
            text="效率工具  /  EXCEL · 飞书",
            bg=BG,
            fg=FAINT,
            font=self._font(8, "bold"),
            anchor="w",
        ).grid(row=0, column=0, sticky="w")

        mode_box = tk.Frame(header, bg=BG)
        mode_box.grid(row=0, column=1, sticky="e", padx=(0, 14))
        tk.Label(
            mode_box,
            text="简洁模式",
            bg=BG,
            fg=MUTED,
            font=self._font(8),
        ).pack(side="left", padx=(0, 8))
        self.compact_toggle = ToggleSwitch(
            mode_box,
            self.settings.compact,
            self._on_compact_toggle,
            bg=BG,
        )
        self.compact_toggle.pack(side="left")

        self.status_chip = StatusChip(header, bg=BG)
        self.status_chip.set_font(self._font(8, "bold"))
        self.status_chip.grid(row=0, column=2, sticky="e")

        hero = tk.Frame(content, bg=BG)
        hero.grid(row=1, column=0, sticky="ew", padx=28, pady=(13, 0))
        hero.grid_columnconfigure(0, weight=1)
        title_row = tk.Frame(hero, bg=BG)
        title_row.grid(row=0, column=0, sticky="w")
        tk.Label(
            title_row,
            text="Excel 复制格式化",
            bg=BG,
            fg=TEXT,
            font=self._font(22, "bold"),
            anchor="w",
        ).pack(side="left")
        tk.Label(
            title_row,
            text="支持飞书多维表",
            bg=ACCENT_SOFT,
            fg=ACCENT_DARK,
            font=self._font(7, "bold"),
            padx=8,
            pady=3,
        ).pack(side="left", padx=(10, 0), pady=(5, 0))
        tk.Label(
            hero,
            text="复制 Excel 或飞书多维表后，自动整理为纯文本；粘贴到聊天或 Excel。",
            bg=BG,
            fg=MUTED,
            font=self._font(9),
            anchor="w",
        ).grid(row=1, column=0, sticky="w", pady=(3, 0))

        self._build_control_card(content)
        self._build_preview_card(content)
        self._build_actions(content)
        self._build_footer(content)

    def _build_control_card(self, parent) -> None:
        card = Card(parent, padx=18, pady=13)
        card.grid(row=2, column=0, sticky="ew", padx=28, pady=(14, 0))
        card.body.grid_columnconfigure(0, weight=1)

        left = tk.Frame(card.body, bg=CARD)
        left.grid(row=0, column=0, sticky="w")
        self.toggle = ToggleSwitch(
            left,
            self.settings.enabled,
            self._on_toggle,
            bg=CARD,
        )
        self.toggle.pack(side="left", padx=(0, 12), pady=1)
        left_text = tk.Frame(left, bg=CARD)
        left_text.pack(side="left")
        self.toggle_title = tk.Label(
            left_text,
            text="启用自动格式化",
            bg=CARD,
            fg=TEXT,
            font=self._font(11, "bold"),
            anchor="w",
        )
        self.toggle_title.pack(anchor="w")
        self.toggle_hint = tk.Label(
            left_text,
            text="勾选后开始监听剪贴板，数据只在本机处理",
            bg=CARD,
            fg=MUTED,
            font=self._font(8),
            anchor="w",
        )
        self.toggle_hint.pack(anchor="w", pady=(2, 0))

        right = tk.Frame(card.body, bg=CARD)
        right.grid(row=0, column=1, sticky="e")
        tk.Label(
            right,
            text="列分隔方式",
            bg=CARD,
            fg=MUTED,
            font=self._font(8),
            anchor="e",
        ).pack(anchor="e", pady=(0, 4))
        self.segments = SegmentedControl(
            right,
            DELIMITER_OPTIONS,
            self.settings.delimiter,
            self._on_delimiter,
            font=self._font(8),
            bg=CARD,
        )
        self.segments.pack(anchor="e")

        tk.Frame(card.body, bg=BORDER, height=1).grid(
            row=1, column=0, columnspan=2, sticky="ew", pady=(12, 9)
        )

        steps = tk.Frame(card.body, bg=CARD)
        steps.grid(row=2, column=0, columnspan=2, sticky="ew")
        for index, (number, text) in enumerate(
            (("1", "复制 Excel / 飞书表格"), ("2", "自动转为纯文本"), ("3", "粘贴到聊天或 Excel"))
        ):
            step = tk.Frame(steps, bg=CARD)
            step.pack(side="left")
            badge = tk.Canvas(
                step, width=17, height=17, bg=CARD, bd=0, highlightthickness=0
            )
            badge.pack(side="left")
            badge.create_oval(1, 1, 16, 16, fill=ACCENT_SOFT, outline=ACCENT_SOFT)
            badge.create_text(
                8.5,
                8.5,
                text=number,
                fill=ACCENT_DARK,
                font=self._font(7, "bold"),
            )
            tk.Label(
                step,
                text=text,
                bg=CARD,
                fg=TEXT_SOFT,
                font=self._font(8),
            ).pack(side="left", padx=(5, 0))
            if index < 2:
                tk.Label(
                    steps,
                    text="→",
                    bg=CARD,
                    fg=BORDER_STRONG,
                    font=self._font(9),
                ).pack(side="left", padx=10)

    def _build_preview_card(self, parent) -> None:
        card = Card(parent, padx=18, pady=14)
        card.grid(row=3, column=0, sticky="nsew", padx=28, pady=(12, 0))
        card.body.grid_columnconfigure(0, weight=1)
        card.body.grid_rowconfigure(2, weight=1)

        title_row = tk.Frame(card.body, bg=CARD)
        title_row.grid(row=0, column=0, sticky="ew")
        title_row.grid_columnconfigure(0, weight=1)
        title_text = tk.Frame(title_row, bg=CARD)
        title_text.grid(row=0, column=0, sticky="w")
        tk.Label(
            title_text,
            text="粘贴效果预览",
            bg=CARD,
            fg=TEXT,
            font=self._font(10, "bold"),
            anchor="w",
        ).pack(side="left")
        self.preview_badge = tk.Label(
            title_text,
            text="示例",
            bg="#F1F5F9",
            fg=MUTED,
            font=self._font(7, "bold"),
            padx=7,
            pady=2,
        )
        self.preview_badge.pack(side="left", padx=(8, 0))
        self.preview_meta = tk.Label(
            title_row,
            text="最近一次 · —",
            bg=CARD,
            fg=FAINT,
            font=self._font(7),
            anchor="e",
        )
        self.preview_meta.grid(row=0, column=1, sticky="e")

        tk.Frame(card.body, bg=BORDER, height=1).grid(
            row=1, column=0, sticky="ew", pady=(9, 11)
        )

        preview_area = tk.Frame(card.body, bg=CARD)
        preview_area.grid(row=2, column=0, sticky="nsew")
        preview_area.grid_columnconfigure(0, weight=5, uniform="preview")
        preview_area.grid_columnconfigure(2, weight=6, uniform="preview")
        preview_area.grid_rowconfigure(0, weight=1)

        self._build_source_panel(preview_area)

        arrow = tk.Canvas(
            preview_area,
            width=34,
            height=34,
            bg=CARD,
            bd=0,
            highlightthickness=0,
        )
        arrow.grid(row=0, column=1, padx=10)
        arrow.create_oval(2, 2, 32, 32, fill=ACCENT_SOFT, outline=ACCENT_SOFT)
        arrow.create_text(
            17,
            17,
            text="→",
            fill=ACCENT_DARK,
            font=self._font(12, "bold"),
        )

        self._build_output_panel(preview_area)

    def _build_source_panel(self, parent) -> None:
        panel = tk.Frame(parent, bg=CARD)
        panel.grid(row=0, column=0, sticky="nsew")
        panel.grid_rowconfigure(1, weight=1)
        panel.grid_columnconfigure(0, weight=1)

        header = tk.Frame(panel, bg=CARD)
        header.grid(row=0, column=0, sticky="ew", pady=(0, 7))
        dot = tk.Canvas(
            header, width=7, height=7, bg=CARD, bd=0, highlightthickness=0
        )
        dot.pack(side="left", pady=(1, 0))
        dot.create_oval(1, 1, 6, 6, fill="#21A366", outline="#21A366")
        tk.Label(
            header,
            text="表格单元格",
            bg=CARD,
            fg=TEXT_SOFT,
            font=self._font(8, "bold"),
        ).pack(side="left", padx=(6, 0))

        self.table_host = tk.Frame(
            panel,
            bg="#F8FAFC",
            highlightthickness=1,
            highlightbackground=BORDER,
        )
        self.table_host.grid(row=1, column=0, sticky="nsew")

    def _build_output_panel(self, parent) -> None:
        panel = tk.Frame(parent, bg=CARD)
        panel.grid(row=0, column=2, sticky="nsew")
        panel.grid_rowconfigure(1, weight=1)
        panel.grid_columnconfigure(0, weight=1)

        header = tk.Frame(panel, bg=CARD)
        header.grid(row=0, column=0, sticky="ew", pady=(0, 7))
        tk.Label(
            header,
            text="纯文本输出",
            bg=CARD,
            fg=TEXT_SOFT,
            font=self._font(8, "bold"),
        ).pack(side="left")
        self.text_badge = tk.Label(
            header,
            text="不带图片 / 表格格式",
            bg=ACCENT_SOFT,
            fg=ACCENT_DARK,
            font=self._font(7),
            padx=7,
            pady=2,
        )
        self.text_badge.pack(side="right")

        self.output_frame = tk.Frame(panel, bg=DARK_PANEL)
        self.output_frame.grid(row=1, column=0, sticky="nsew")
        self.output_frame.grid_rowconfigure(0, weight=1)
        self.output_frame.grid_columnconfigure(0, weight=1)

        self.preview_text = tk.Text(
            self.output_frame,
            bg=DARK_PANEL,
            fg=DARK_TEXT,
            insertbackground=DARK_TEXT,
            selectbackground="#204D64",
            selectforeground="#FFFFFF",
            bd=0,
            relief="flat",
            highlightthickness=0,
            padx=11,
            pady=9,
            font=(self._mono_font, 9),
            wrap="none",
            cursor="arrow",
        )
        self.preview_text.grid(row=0, column=0, sticky="nsew")
        self.preview_text.configure(state="disabled")

        self.preview_y_scroll = tk.Scrollbar(
            self.output_frame,
            orient="vertical",
            command=self.preview_text.yview,
            bg="#223550",
            activebackground="#35506F",
            troughcolor="#091321",
            bd=0,
            highlightthickness=0,
            width=10,
            relief="flat",
        )
        self.preview_y_scroll.grid(row=0, column=1, sticky="ns")
        self.preview_x_scroll = tk.Scrollbar(
            self.output_frame,
            orient="horizontal",
            command=self.preview_text.xview,
            bg="#223550",
            activebackground="#35506F",
            troughcolor="#091321",
            bd=0,
            highlightthickness=0,
            width=10,
            relief="flat",
        )
        self.preview_x_scroll.grid(row=1, column=0, sticky="ew")
        self.preview_text.configure(
            yscrollcommand=self.preview_y_scroll.set,
            xscrollcommand=self.preview_x_scroll.set,
        )
        self.preview_text.bind("<Configure>", self._update_tab_stops)

    def _build_actions(self, parent) -> None:
        row = tk.Frame(parent, bg=BG)
        row.grid(row=4, column=0, sticky="ew", padx=28, pady=(12, 0))
        row.grid_columnconfigure(2, weight=1)

        self.convert_button = RoundButton(
            row,
            "转换当前剪贴板",
            self._convert_current_manual,
            width=174,
            height=37,
            bg=BG,
            fill=ACCENT,
            hover_fill=ACCENT_HOVER,
            fg="#FFFFFF",
            font=self._font(9, "bold"),
        )
        self.convert_button.grid(row=0, column=0, sticky="w")

        self.help_button = RoundButton(
            row,
            "使用说明",
            self._show_help,
            width=102,
            height=37,
            bg=BG,
            fill=CARD,
            hover_fill="#F8FAFC",
            fg=ACCENT_DARK,
            border=BORDER_STRONG,
            font=self._font(8),
        )
        self.help_button.grid(row=0, column=1, sticky="w", padx=(9, 0))

        self.notice_label = tk.Label(
            row,
            text="等待复制 Excel 或飞书单元格…",
            bg=BG,
            fg=FAINT,
            font=self._font(8),
            anchor="w",
        )
        self.notice_label.grid(row=0, column=2, sticky="w", padx=(14, 0))

    def _build_footer(self, parent) -> None:
        footer = tk.Frame(parent, bg=BG)
        footer.grid(row=5, column=0, sticky="ew", padx=28, pady=(8, 12))
        footer.grid_columnconfigure(0, weight=1)
        tk.Label(
            footer,
            text="纯本地处理 · 不联网 · 不上传",
            bg=BG,
            fg=FAINT,
            font=self._font(7),
            anchor="w",
        ).grid(row=0, column=0, sticky="w")
        self.counter_label = tk.Label(
            footer,
            text=f"v{APP_VERSION}",
            bg=BG,
            fg=FAINT,
            font=self._font(7),
            anchor="e",
        )
        self.counter_label.grid(row=0, column=1, sticky="e")

    # -- compact view -------------------------------------------------------

    def _build_compact_main(self) -> None:
        page = tk.Frame(self.root, bg=BG)
        page.grid(row=0, column=1, sticky="nsew")
        page.grid_remove()
        self.compact_content = page

        top = tk.Frame(page, bg=BG)
        top.pack(fill="x", padx=20, pady=(16, 0))
        brand = tk.Frame(top, bg=BG)
        brand.pack(side="left")
        logo = tk.Canvas(
            brand, width=26, height=26, bg=BG, bd=0, highlightthickness=0
        )
        logo.pack(side="left")
        self._draw_logo(logo, 26)
        tk.Label(
            brand,
            text=APP_NAME,
            bg=BG,
            fg=TEXT,
            font=self._font(11, "bold"),
        ).pack(side="left", padx=(8, 0))

        mode_box = tk.Frame(top, bg=BG)
        mode_box.pack(side="right")
        tk.Label(
            mode_box,
            text="简洁模式",
            bg=BG,
            fg=MUTED,
            font=self._font(8),
        ).pack(side="left", padx=(0, 8))
        self.simple_compact_toggle = ToggleSwitch(
            mode_box,
            self.settings.compact,
            self._on_compact_toggle,
            bg=BG,
        )
        self.simple_compact_toggle.pack(side="left")

        card = Card(page, padx=18, pady=16)
        card.pack(fill="both", expand=True, padx=20, pady=(12, 18))
        card.body.grid_columnconfigure(0, weight=1)

        title_row = tk.Frame(card.body, bg=CARD)
        title_row.grid(row=0, column=0, sticky="ew")
        title_row.grid_columnconfigure(0, weight=1)
        tk.Label(
            title_row,
            text="Excel 复制格式化",
            bg=CARD,
            fg=TEXT,
            font=self._font(15, "bold"),
            anchor="w",
        ).grid(row=0, column=0, sticky="w")
        self.simple_status_chip = StatusChip(title_row, bg=CARD)
        self.simple_status_chip.set_font(self._font(8, "bold"))
        self.simple_status_chip.grid(row=0, column=1, sticky="e")

        tk.Label(
            card.body,
            text="复制 Excel 或飞书多维表，自动转为纯文本后粘贴。",
            bg=CARD,
            fg=MUTED,
            font=self._font(8),
            anchor="w",
        ).grid(row=1, column=0, sticky="w", pady=(2, 0))

        tk.Frame(card.body, bg=BORDER, height=1).grid(
            row=2, column=0, sticky="ew", pady=(12, 11)
        )

        controls = tk.Frame(card.body, bg=CARD)
        controls.grid(row=3, column=0, sticky="ew")
        controls.grid_columnconfigure(0, weight=1)

        left = tk.Frame(controls, bg=CARD)
        left.grid(row=0, column=0, sticky="w")
        self.simple_toggle = ToggleSwitch(
            left,
            self.settings.enabled,
            self._on_toggle,
            bg=CARD,
        )
        self.simple_toggle.pack(side="left", padx=(0, 11))
        left_text = tk.Frame(left, bg=CARD)
        left_text.pack(side="left")
        self.simple_toggle_title = tk.Label(
            left_text,
            text="启用自动格式化",
            bg=CARD,
            fg=TEXT,
            font=self._font(10, "bold"),
            anchor="w",
        )
        self.simple_toggle_title.pack(anchor="w")
        self.simple_hint = tk.Label(
            left_text,
            text="监听剪贴板，复制 Excel 即可",
            bg=CARD,
            fg=MUTED,
            font=self._font(7),
            anchor="w",
        )
        self.simple_hint.pack(anchor="w", pady=(1, 0))

        right = tk.Frame(controls, bg=CARD)
        right.grid(row=0, column=1, sticky="e")
        tk.Label(
            right,
            text="列分隔",
            bg=CARD,
            fg=MUTED,
            font=self._font(7),
            anchor="e",
        ).pack(anchor="e", pady=(0, 3))
        self.simple_segments = SegmentedControl(
            right,
            DELIMITER_OPTIONS,
            self.settings.delimiter,
            self._on_delimiter,
            font=self._font(8),
            bg=CARD,
        )
        self.simple_segments.pack(anchor="e")

        tk.Frame(card.body, bg=BORDER, height=1).grid(
            row=4, column=0, sticky="ew", pady=(13, 11)
        )

        actions = tk.Frame(card.body, bg=CARD)
        actions.grid(row=5, column=0, sticky="ew")
        actions.grid_columnconfigure(1, weight=1)
        self.simple_convert_button = RoundButton(
            actions,
            "转换当前剪贴板",
            self._convert_current_manual,
            width=156,
            height=36,
            bg=CARD,
            fill=ACCENT,
            hover_fill=ACCENT_HOVER,
            fg="#FFFFFF",
            font=self._font(9, "bold"),
        )
        self.simple_convert_button.grid(row=0, column=0, sticky="w")
        self.simple_notice_label = tk.Label(
            actions,
            text="等待复制 Excel 或飞书单元格…",
            bg=CARD,
            fg=FAINT,
            font=self._font(7),
            anchor="w",
            justify="left",
            wraplength=250,
        )
        self.simple_notice_label.grid(
            row=0, column=1, sticky="w", padx=(12, 0)
        )

        footer = tk.Frame(card.body, bg=CARD)
        footer.grid(row=6, column=0, sticky="ew", pady=(12, 0))
        footer.grid_columnconfigure(0, weight=1)
        tk.Label(
            footer,
            text="纯本地处理 · 不联网",
            bg=CARD,
            fg=FAINT,
            font=self._font(7),
            anchor="w",
        ).grid(row=0, column=0, sticky="w")
        tk.Label(
            footer,
            text=f"v{APP_VERSION}",
            bg=CARD,
            fg=FAINT,
            font=self._font(7),
            anchor="e",
        ).grid(row=0, column=1, sticky="e")

    # -- settings / state ---------------------------------------------------

    def _apply_settings(self) -> None:
        self.toggle.set_value(self.settings.enabled, animate=False)
        self.segments.set_value(self.settings.delimiter)
        self.simple_toggle.set_value(self.settings.enabled, animate=False)
        self.simple_segments.set_value(self.settings.delimiter)
        self.compact_toggle.set_value(self.settings.compact, animate=False)
        self.simple_compact_toggle.set_value(self.settings.compact, animate=False)
        self._apply_compact_mode(self.settings.compact, initial=True)
        self._update_listener_ui()
        self._paint_table(self._sample_result.values)

    def _save_settings(self) -> None:
        self.store.save(self.settings)

    def _centered_compact_geometry(self) -> str:
        width, height = COMPACT_WIDTH, COMPACT_HEIGHT
        try:
            center_x = self.root.winfo_x() + self.root.winfo_width() // 2
            center_y = self.root.winfo_y() + self.root.winfo_height() // 2
        except tk.TclError:
            center_x = self.root.winfo_screenwidth() // 2
            center_y = self.root.winfo_screenheight() // 2
        screen_w = self.root.winfo_screenwidth()
        screen_h = self.root.winfo_screenheight()
        x = min(max(0, center_x - width // 2), max(0, screen_w - width))
        y = min(max(0, center_y - height // 2), max(0, screen_h - height))
        return f"{width}x{height}+{x}+{y}"

    def _on_compact_toggle(self, value: bool) -> None:
        value = bool(value)
        if value == self.settings.compact:
            return
        self.settings.compact = value
        self._save_settings()
        self._apply_compact_mode(value)

    def _apply_compact_mode(self, value: bool, *, initial: bool = False) -> None:
        value = bool(value)
        self.compact_toggle.set_value(value, animate=False)
        self.simple_compact_toggle.set_value(value, animate=False)

        if value:
            if not initial:
                self._normal_geometry = self.root.geometry()
                self._compact_geometry = self._centered_compact_geometry()
                self.root.minsize(COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT)
                self.root.geometry(self._compact_geometry)
            self.sidebar.grid_remove()
            self.main_content.grid_remove()
            self.compact_content.grid(row=0, column=1, sticky="nsew")
            self.root.title(f"{APP_NAME} · 简洁模式")
        else:
            if not initial:
                self.root.minsize(900, 630)
                if self._normal_geometry:
                    self.root.geometry(self._normal_geometry)
            self.compact_content.grid_remove()
            self.sidebar.grid(row=0, column=0, sticky="nsew")
            self.main_content.grid(row=0, column=1, sticky="nsew")
            self.root.title(f"{APP_NAME} · Excel 复制格式化")

    def _update_listener_ui(self) -> None:
        enabled = self.settings.enabled
        self.status_chip.set_state(enabled, "监听中" if enabled else "已暂停")
        self.simple_status_chip.set_state(
            enabled, "监听中" if enabled else "已暂停"
        )
        self.toggle.set_value(enabled, animate=False)
        self.simple_toggle.set_value(enabled, animate=False)
        self.toggle_title.configure(
            text="启用自动格式化" if enabled else "自动格式化已暂停",
            fg=TEXT if enabled else TEXT_SOFT,
        )
        self.toggle_hint.configure(
            text=(
                "正在监听剪贴板，复制 Excel / 飞书内容即可"
                if enabled
                else "勾选后开始监听剪贴板，数据只在本机处理"
            )
        )
        self.simple_toggle_title.configure(
            text="启用自动格式化" if enabled else "自动格式化已暂停",
            fg=TEXT if enabled else TEXT_SOFT,
        )
        self.simple_hint.configure(
            text=(
                "复制 Excel / 飞书内容即可"
                if enabled
                else "勾选后开始监听剪贴板"
            )
        )
        self._paint_table(self._last_values or self._sample_result.values)
        if not enabled:
            self._log("自动格式化已暂停，手动转换仍可使用", kind="idle")

    def _on_toggle(self, value: bool) -> None:
        self.settings.enabled = bool(value)
        self._save_settings()
        self._update_listener_ui()
        if value:
            self._log("自动格式化已开启，请复制 Excel 或飞书多维表单元格", kind="success")
            if self._convert_job:
                try:
                    self.root.after_cancel(self._convert_job)
                except tk.TclError:
                    pass
            self._convert_job = self.root.after(120, self._convert_current_silent)
        else:
            self._log("已暂停自动格式化", kind="idle")

    def _on_delimiter(self, value: str) -> None:
        self.segments.set_value(value)
        self.simple_segments.set_value(value)
        if value == self.settings.delimiter:
            return
        self.settings.delimiter = value
        self._save_settings()
        if self._last_values:
            if self._last_is_feishu:
                self._log(
                    "飞书多维表固定使用制表符，分隔方式只影响 Excel 来源",
                    kind="idle",
                )
                return
            result = render_table(self._last_values, value)
            self._last_result = result
            self._render_result(result, sample=self._last_was_sample)
        else:
            self._show_sample()
        label = DELIMITER_LABELS.get(value, value)
        self._log(f"列分隔方式已切换为{label}，从下一次转换开始生效", kind="idle")

    # -- preview ------------------------------------------------------------

    def _show_sample(self) -> None:
        result = format_cells(SAMPLE_TSV, self.settings.delimiter)
        self._sample_result = result
        self._last_values = ()
        self._last_was_sample = True
        self._last_is_feishu = False
        self._render_result(result, sample=True)

    def _render_result(self, result: FormatResult, *, sample: bool) -> None:
        self._preview_columns = max(1, result.columns)
        self.preview_badge.configure(
            text="示例" if sample else "最近一次",
            bg="#F1F5F9" if sample else ACCENT_SOFT,
            fg=MUTED if sample else ACCENT_DARK,
        )
        self.preview_meta.configure(
            text=("示例数据 · 3 列" if sample else f"{result.size_label} · {result.cell_count} 个单元格")
        )
        self._paint_table(result.values)

        preview = result.text
        if len(preview) > 2400:
            preview = preview[:2400] + "\n…"
        self.preview_text.configure(state="normal")
        self.preview_text.delete("1.0", "end")
        self.preview_text.insert("1.0", preview)
        self.preview_text.configure(state="disabled")
        self.preview_text.xview_moveto(0)
        self.preview_text.yview_moveto(0)
        self._tab_stop_width = 0
        self._update_tab_stops()

    def _update_tab_stops(self, event=None) -> None:
        width = event.width if event is not None else self.preview_text.winfo_width()
        if width <= 1:
            return
        columns = max(1, self._preview_columns)
        step = max(58, (width - 24) // min(columns, 6))
        if step == self._tab_stop_width:
            return
        self._tab_stop_width = step
        self.preview_text.configure(
            tabs=tuple(str(step * index) for index in range(1, columns + 1))
        )

    def _paint_table(self, values: Sequence[Sequence[str]]) -> None:
        for child in self.table_host.winfo_children():
            child.destroy()

        preview = [list(row[:4]) for row in values[:4]]
        columns = max((len(row) for row in preview), default=0)
        if columns == 0:
            tk.Label(
                self.table_host,
                text="复制 Excel 或飞书多维表后，这里会显示内容",
                bg="#F8FAFC",
                fg=FAINT,
                font=self._font(8),
                wraplength=220,
                pady=30,
            ).pack(fill="both", expand=True)
            return

        grid = tk.Frame(self.table_host, bg=BORDER)
        grid.pack(fill="both", expand=True, padx=1, pady=1)
        for column in range(columns + 1):
            grid.grid_columnconfigure(column, weight=0 if column == 0 else 1)
        for row_index in range(len(preview) + 1):
            grid.grid_rowconfigure(row_index, weight=1)

        corner = tk.Label(
            grid,
            text="",
            bg="#EEF3F8",
            fg=FAINT,
            font=self._font(6),
            width=2,
            padx=0,
            pady=2,
        )
        corner.grid(row=0, column=0, sticky="nsew", padx=(0, 1), pady=(0, 1))
        for column in range(columns):
            label = chr(ord("A") + column)
            cell = tk.Label(
                grid,
                text=label,
                bg="#EEF3F8",
                fg=FAINT,
                font=self._font(6, "bold"),
                padx=4,
                pady=2,
            )
            cell.grid(row=0, column=column + 1, sticky="nsew", padx=(0, 1), pady=(0, 1))

        for row_index, row in enumerate(preview, start=1):
            number = tk.Label(
                grid,
                text=str(row_index),
                bg="#F8FAFC",
                fg=FAINT,
                font=self._font(6),
                width=2,
                padx=0,
                pady=3,
            )
            number.grid(
                row=row_index, column=0, sticky="nsew", padx=(0, 1), pady=(0, 1)
            )
            for column in range(columns):
                value = row[column] if column < len(row) else ""
                cell = tk.Label(
                    grid,
                    text=ellipsize(value, 9),
                    bg=CARD if row_index % 2 else "#FBFDFF",
                    fg=TEXT_SOFT,
                    font=self._font(8),
                    anchor="w",
                    padx=5,
                    pady=3,
                )
                cell.grid(
                    row=row_index,
                    column=column + 1,
                    sticky="nsew",
                    padx=(0, 1),
                    pady=(0, 1),
                )

        if len(values) > 4:
            tk.Label(
                self.table_host,
                text=f"共 {len(values)} 行，预览前 4 行",
                bg="#F8FAFC",
                fg=FAINT,
                font=self._font(6),
                anchor="e",
            ).pack(fill="x", padx=8, pady=(3, 2))

    # -- clipboard processing ----------------------------------------------

    def _poll_clipboard(self) -> None:
        if self._closing:
            return
        try:
            payload = self.service.poll()
            if payload and (
                detect_excel_source(payload)
                or detect_feishu_bitable_source(payload)
            ):
                if self.settings.enabled:
                    self._handle_payload(payload, automatic=True)
        except Exception as error:  # keep the monitor alive no matter what
            self._log(f"读取剪贴板失败：{error}", kind="warn")
        finally:
            if not self._closing:
                self._poll_job = self.root.after(self.POLL_INTERVAL_MS, self._poll_clipboard)

    def _handle_payload(self, payload: ClipboardPayload, *, automatic: bool) -> bool:
        excel_source = detect_excel_source(payload)
        feishu_source = detect_feishu_bitable_source(payload)
        is_feishu = excel_source is None and feishu_source is not None
        if excel_source is None and feishu_source is None:
            if not automatic:
                self._log(
                    "当前剪贴板不是 Excel 表格或飞书多维表，请先复制单元格",
                    kind="warn",
                )
            return False

        try:
            if is_feishu:
                result = format_feishu_payload(payload)
            else:
                result = format_payload(payload, self.settings.delimiter)
        except NoConvertibleTextError:
            if is_feishu:
                self._log("检测到飞书多维表内容，但没有可读取的文本", kind="warn")
            else:
                self._log(
                    "检测到 Excel 内容，但没有可读取的文本（可能复制成了图片）",
                    kind="warn",
                )
            return False

        try:
            self.service.write_plain_text(result.text)
        except ClipboardError as error:
            self._log(f"替换剪贴板失败：{error}", kind="warn")
            return False

        self._converted_count += 1
        self._last_result = result
        self._last_values = result.values
        self._last_was_sample = False
        self._last_is_feishu = is_feishu
        self._render_result(result, sample=False)
        now = datetime.now().strftime("%H:%M")
        source_label = "飞书多维表" if is_feishu else "Excel"
        self.counter_label.configure(
            text=f"已转换 {self._converted_count} 次  ·  v{APP_VERSION}"
        )
        self._log(
            f"{now} 已转换 {source_label}：{result.size_label}，剪贴板已替换为纯文本",
            kind="success",
        )
        self.toast.show(
            "转换完成",
            f"已转为纯文本 · {result.size_label}",
        )
        if is_feishu:
            self._set_notice(
                "已转为纯文本，粘贴到 Excel 会按行列拆分",
                kind="success",
            )
        elif automatic:
            self._set_notice("已替换剪贴板，可以直接到飞书 / 微信粘贴", kind="success")
        else:
            self._set_notice("转换完成，剪贴板里已经是纯文本", kind="success")
        return True

    def _convert_current_manual(self) -> None:
        try:
            payload = self.service.read_now()
        except ClipboardError as error:
            self._log(f"读取剪贴板失败：{error}", kind="warn")
            return
        self._handle_payload(payload, automatic=False)

    def _convert_current_silent(self) -> None:
        try:
            payload = self.service.read_now()
        except ClipboardError:
            return
        if detect_excel_source(payload) or detect_feishu_bitable_source(payload):
            self._handle_payload(payload, automatic=True)

    def _convert_current_on_start(self) -> None:
        if self.settings.enabled:
            self._convert_current_silent()

    # -- notices / help -----------------------------------------------------

    def _log(self, message: str, *, kind: str = "idle") -> None:
        colors = {
            "success": ACCENT_DARK,
            "warn": WARN,
            "idle": FAINT,
        }
        self.notice_label.configure(text=message, fg=colors.get(kind, FAINT))
        self.simple_notice_label.configure(
            text=message, fg=colors.get(kind, FAINT)
        )

    def _set_notice(self, message: str, *, kind: str) -> None:
        if self._notice_job:
            self.root.after_cancel(self._notice_job)
            self._notice_job = None
        self._log(message, kind=kind)
        self._notice_job = self.root.after(
            9000,
            lambda: self._log("等待下一次复制…", kind="idle"),
        )

    def _show_help(self) -> None:
        dialog = tk.Toplevel(self.root)
        dialog.title("使用说明")
        dialog.configure(bg=CARD)
        dialog.resizable(False, False)
        dialog.transient(self.root)
        try:
            dialog.iconbitmap(default=str(resource_path("toolbox.ico")))
        except tk.TclError:
            pass

        width, height = 590, 560
        self.root.update_idletasks()
        x = self.root.winfo_rootx() + (self.root.winfo_width() - width) // 2
        y = self.root.winfo_rooty() + (self.root.winfo_height() - height) // 2
        dialog.geometry(f"{width}x{height}+{max(0, x)}+{max(0, y)}")

        body = tk.Frame(dialog, bg=CARD)
        body.pack(fill="both", expand=True, padx=26, pady=20)
        tk.Label(
            body,
            text="使用说明",
            bg=CARD,
            fg=TEXT,
            font=self._font(15, "bold"),
            anchor="w",
        ).pack(fill="x")
        tk.Label(
            body,
            text="三步开始，把复制内容整理成纯文本。",
            bg=CARD,
            fg=MUTED,
            font=self._font(9),
            anchor="w",
        ).pack(fill="x", pady=(3, 14))

        steps = [
            ("1", "勾选「启用自动格式化」", "工具会在后台监听剪贴板，最小化窗口也能继续工作。"),
            ("2", "在 Excel 或飞书多维表中复制单元格", "Excel 与飞书多维表复制后，剪贴板中的图片、HTML 等格式都会被替换成纯文本。"),
            ("3", "粘贴到聊天或 Excel", "粘到飞书 / 微信不会变成图片；粘到 Excel 时，飞书多维表内容会按行列拆分。"),
        ]
        for number, title, detail in steps:
            row = tk.Frame(body, bg=CARD)
            row.pack(fill="x", pady=(0, 10))
            badge = tk.Canvas(
                row, width=24, height=24, bg=CARD, bd=0, highlightthickness=0
            )
            badge.pack(side="left", anchor="n")
            badge.create_oval(1, 1, 23, 23, fill=ACCENT_SOFT, outline=ACCENT_SOFT)
            badge.create_text(
                12, 12, text=number, fill=ACCENT_DARK, font=self._font(9, "bold")
            )
            text = tk.Frame(row, bg=CARD)
            text.pack(side="left", fill="x", expand=True, padx=(9, 0))
            tk.Label(
                text,
                text=title,
                bg=CARD,
                fg=TEXT,
                font=self._font(9, "bold"),
                anchor="w",
            ).pack(fill="x")
            tk.Label(
                text,
                text=detail,
                bg=CARD,
                fg=MUTED,
                font=self._font(8),
                justify="left",
                anchor="w",
                wraplength=485,
            ).pack(fill="x", pady=(1, 0))

        tk.Frame(body, bg=BORDER, height=1).pack(fill="x", pady=(3, 12))
        tk.Label(
            body,
            text="仍然粘贴成图片？",
            bg=CARD,
            fg=TEXT,
            font=self._font(9, "bold"),
            anchor="w",
        ).pack(fill="x")
        tk.Label(
            body,
            text=(
                "先确认复制 Excel 后出现了绿色提示，再按 Ctrl+V。"
                "部分剪贴板管理工具会恢复历史内容，请暂停其“恢复原格式”功能。"
            ),
            bg=CARD,
            fg=MUTED,
            font=self._font(8),
            justify="left",
            anchor="w",
            wraplength=525,
        ).pack(fill="x", pady=(3, 12))

        tk.Label(
            body,
            text="飞书多维表粘贴到 Excel 还是挤在一起？",
            bg=CARD,
            fg=TEXT,
            font=self._font(9, "bold"),
            anchor="w",
        ).pack(fill="x")
        tk.Label(
            body,
            text=(
                "先确认复制飞书多维表后出现了绿色提示。工具会把飞书内容转成"
                "制表符纯文本，Excel 随后按换行拆行、按制表符拆列；"
                "多个飞书单元格之间的空行会自动去掉。"
                "「列分隔方式」只影响 Excel 复制到聊天，不会改变飞书到 Excel 的结果。"
            ),
            bg=CARD,
            fg=MUTED,
            font=self._font(8),
            justify="left",
            anchor="w",
            wraplength=525,
        ).pack(fill="x", pady=(3, 12))

        close = HoverButton(
            body,
            "知道了",
            dialog.destroy,
            bg=ACCENT,
            hover_bg=ACCENT_HOVER,
            fg="#FFFFFF",
            font=self._font(9, "bold"),
            padx=22,
            pady=7,
        )
        close.pack(anchor="e")
        dialog.bind("<Escape>", lambda _event: dialog.destroy())
        dialog.grab_set()
        dialog.focus_set()

    # -- lifecycle ----------------------------------------------------------

    def close(self) -> None:
        if self._closing:
            return
        self._closing = True
        for attribute in ("_poll_job", "_notice_job", "_convert_job"):
            job = getattr(self, attribute, None)
            if job:
                try:
                    self.root.after_cancel(job)
                except tk.TclError:
                    pass
                setattr(self, attribute, None)
        if self.toast:
            self.toast.close()
        self._save_settings()
        self.root.destroy()
