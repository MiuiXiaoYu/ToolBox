"""Top-center, click-through conversion notification."""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wintypes
import time
import tkinter as tk
from tkinter import font as tkfont
from typing import Callable

# The transparent "canvas" around the card.  The Toplevel is exactly one toast
# wide and three toasts high; this color is color-keyed away by Windows.
_TRANSPARENT_KEY = "#010203"

TOAST_HEIGHT = 62
AREA_HEIGHT = TOAST_HEIGHT * 3
TOAST_TEXT_X = 59
TOAST_RIGHT_PADDING = 20
TOAST_MIN_WIDTH = 196
TOAST_MAX_WIDTH = 520

ENTER_MS = 420.0
HOLD_MS = 160.0
EXIT_MS = 420.0
TOTAL_MS = ENTER_MS + HOLD_MS + EXIT_MS
FORCED_EXIT_MS = 280.0

MAX_ALPHA = 1.0
FRAME_MS = 15

_CARD = "#FFFFFF"
_CARD_BORDER = "#D8E3EF"
_ACCENT = "#0E9F6E"
_TEXT = "#0F172A"
_MUTED = "#64748B"
_CHECK = "#FFFFFF"

_WS_EX_TRANSPARENT = 0x00000020
_WS_EX_TOOLWINDOW = 0x00000080
_WS_EX_NOACTIVATE = 0x08000000
_GWL_EXSTYLE = -20
_GWLP_HWNDPARENT = -8
_SW_SHOWNOACTIVATE = 0x0004
_HWND_TOPMOST = -1
_SWP_NOSIZE = 0x0001
_SWP_NOMOVE = 0x0002
_SWP_NOACTIVATE = 0x0010
_SWP_SHOWWINDOW = 0x0040
_MONITOR_DEFAULTTONEAREST = 0x00000002
_MONITOR_DEFAULTPRIMARY = 0x00000001

_user32 = ctypes.WinDLL("user32", use_last_error=True)
_user32.GetForegroundWindow.restype = wintypes.HWND
_user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
_user32.MonitorFromWindow.restype = wintypes.HANDLE
_user32.GetMonitorInfoW.argtypes = [wintypes.HANDLE, ctypes.c_void_p]
_user32.GetMonitorInfoW.restype = wintypes.BOOL
_user32.GetParent.argtypes = [wintypes.HWND]
_user32.GetParent.restype = wintypes.HWND
_user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
_user32.ShowWindow.restype = wintypes.BOOL
_user32.SetWindowPos.argtypes = [
    wintypes.HWND,
    wintypes.HWND,
    ctypes.c_int,
    ctypes.c_int,
    ctypes.c_int,
    ctypes.c_int,
    ctypes.c_uint,
]
_user32.SetWindowPos.restype = wintypes.BOOL


class _MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("rcMonitor", wintypes.RECT),
        ("rcWork", wintypes.RECT),
        ("dwFlags", wintypes.DWORD),
    ]


def _clamp01(value: float) -> float:
    return max(0.0, min(1.0, value))


def _ease_out_cubic(value: float) -> float:
    return 1.0 - (1.0 - _clamp01(value)) ** 3


def _ease_in_cubic(value: float) -> float:
    return _clamp01(value) ** 3


def _enter_card_y(progress: float) -> float:
    """Bottom of the 3x area -> vertical middle of the area."""

    eased = _ease_out_cubic(progress)
    start = AREA_HEIGHT - TOAST_HEIGHT
    return start + (TOAST_HEIGHT - start) * eased


def _exit_card_y(start_y: float, progress: float, *, forced: bool) -> float:
    """Middle of the area -> top of the area (or fast escape if forced)."""

    eased = _ease_out_cubic(progress) if forced else _ease_in_cubic(progress)
    return start_y * (1.0 - eased)


def _rounded_rectangle(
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


def _work_area(root: tk.Tk) -> tuple[int, int, int, int]:
    """Return the work area of the monitor containing the active window."""

    try:
        foreground = int(_user32.GetForegroundWindow() or 0)
        monitor = int(
            _user32.MonitorFromWindow(
                foreground if foreground else 0,
                _MONITOR_DEFAULTTONEAREST if foreground else _MONITOR_DEFAULTPRIMARY,
            )
            or 0
        )
        if monitor:
            info = _MONITORINFO()
            info.cbSize = ctypes.sizeof(_MONITORINFO)
            if _user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
                rect = info.rcWork
                return rect.left, rect.top, rect.right, rect.bottom
    except Exception:
        pass
    return 0, 0, root.winfo_screenwidth(), root.winfo_screenheight()


def _toast_width(root: tk.Tk, title: str, detail: str, ui_font: str) -> int:
    """Fit the card to its text so there is no empty area on the right."""

    try:
        title_font = tkfont.Font(root=root, family=ui_font, size=10, weight="bold")
        detail_font = tkfont.Font(root=root, family=ui_font, size=8)
        text_width = max(title_font.measure(title), detail_font.measure(detail))
    except Exception:
        # Rough fallback for an unavailable font.
        text_width = max(len(title) * 14, len(detail) * 11)
    width = TOAST_TEXT_X + text_width + TOAST_RIGHT_PADDING
    return max(TOAST_MIN_WIDTH, min(TOAST_MAX_WIDTH, int(width)))


def _window_handle(win: tk.Toplevel) -> int:
    handle = int(win.winfo_id())
    # On Windows, Tk may place the actual top-level wrapper above the client
    # window returned by winfo_id().
    for _ in range(2):
        parent = int(_user32.GetParent(handle) or 0)
        if not parent:
            break
        handle = parent
    return handle


def _make_click_through(win: tk.Toplevel) -> int:
    handle = _window_handle(win)
    try:
        if ctypes.sizeof(ctypes.c_void_p) == 8:
            get_style = _user32.GetWindowLongPtrW
            set_style = _user32.SetWindowLongPtrW
            get_style.argtypes = [wintypes.HWND, ctypes.c_int]
            get_style.restype = ctypes.c_ssize_t
            set_style.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
            set_style.restype = ctypes.c_ssize_t
        else:
            get_style = _user32.GetWindowLongW
            set_style = _user32.SetWindowLongW
            get_style.argtypes = [wintypes.HWND, ctypes.c_int]
            get_style.restype = wintypes.LONG
            set_style.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.LONG]
            set_style.restype = wintypes.LONG

        style = get_style(handle, _GWL_EXSTYLE)
        style |= _WS_EX_TRANSPARENT | _WS_EX_TOOLWINDOW | _WS_EX_NOACTIVATE
        set_style(handle, _GWL_EXSTYLE, style)

        # Detach the notification from the main window so that minimizing the
        # toolbox does not hide the toast.
        set_style(handle, _GWLP_HWNDPARENT, 0)
    except Exception:
        pass
    return handle


class _ToastWindow:
    """One independently animated toast, with its own overlay window."""

    def __init__(
        self,
        root: tk.Tk,
        title: str,
        detail: str,
        *,
        ui_font: str,
        on_closed: Callable[["_ToastWindow"], None],
    ) -> None:
        self._root = root
        self._on_closed = on_closed
        self._destroyed = False
        self._after_id: str | None = None
        self._state = "idle"
        self._birth = 0.0
        self._alpha = 0.0
        self._card_y = 0.0
        self._forced_exit = False
        self._exit_start = 0.0
        self._exit_start_y = 0.0
        self._exit_start_alpha = 0.0

        work_left, work_top, work_right, work_bottom = _work_area(root)
        work_width = max(1, work_right - work_left)
        work_height = max(1, work_bottom - work_top)
        self.width = _toast_width(root, title, detail, ui_font)
        x = work_left + (work_width - self.width) // 2
        area_top = work_top + max(20, int(work_height * 0.08))
        area_top = min(area_top, work_bottom - AREA_HEIGHT - 12)
        area_top = max(work_top + 8, area_top)

        self.win = tk.Toplevel(root)
        self.win.withdraw()
        self.win.overrideredirect(True)
        self.win.resizable(False, False)
        self.win.configure(bg=_TRANSPARENT_KEY)
        try:
            self.win.attributes("-transparentcolor", _TRANSPARENT_KEY)
        except tk.TclError:
            pass
        self.win.attributes("-alpha", 0.0)
        self.win.geometry(f"{self.width}x{AREA_HEIGHT}+{x}+{area_top}")

        self.canvas = tk.Canvas(
            self.win,
            width=self.width,
            height=AREA_HEIGHT,
            bg=_TRANSPARENT_KEY,
            bd=0,
            highlightthickness=0,
        )
        self.canvas.pack(fill="both", expand=True)
        self._draw_card(title, detail, ui_font)

        self.win.update_idletasks()
        self._hwnd = _make_click_through(self.win)
        # Tk's deiconify()/lift() would activate the application's main window
        # (even when it is hidden or minimized).  Show the already-created
        # overlay through Win32 instead, which keeps the foreground app focused
        # so the user's Ctrl+V still lands there.
        try:
            _user32.ShowWindow(self._hwnd, _SW_SHOWNOACTIVATE)
            _user32.SetWindowPos(
                self._hwnd,
                _HWND_TOPMOST,
                x,
                area_top,
                self.width,
                AREA_HEIGHT,
                _SWP_NOACTIVATE | _SWP_SHOWWINDOW,
            )
        except Exception:
            pass
        self._set_alpha(0.0)
        self._move_to(AREA_HEIGHT - TOAST_HEIGHT)

    def _draw_card(self, title: str, detail: str, ui_font: str) -> None:
        canvas = self.canvas
        _rounded_rectangle(
            canvas,
            1,
            1,
            self.width - 1,
            TOAST_HEIGHT - 1,
            16,
            fill=_CARD,
            outline=_CARD_BORDER,
            width=1,
            tags="card",
        )

        center_y = TOAST_HEIGHT / 2
        canvas.create_oval(
            17,
            center_y - 15,
            47,
            center_y + 15,
            fill=_ACCENT,
            outline=_ACCENT,
            tags="card",
        )
        canvas.create_line(
            26,
            center_y,
            31,
            center_y + 6,
            40,
            center_y - 6,
            fill=_CHECK,
            width=2.2,
            capstyle="round",
            joinstyle="round",
            tags="card",
        )
        canvas.create_text(
            TOAST_TEXT_X,
            20,
            text=title,
            anchor="w",
            fill=_TEXT,
            font=(ui_font, 10, "bold"),
            tags="card",
        )
        canvas.create_text(
            TOAST_TEXT_X,
            41,
            text=detail,
            anchor="w",
            fill=_MUTED,
            font=(ui_font, 8),
            tags="card",
        )

    def start(self) -> None:
        if self._destroyed:
            return
        self._state = "entering"
        self._birth = time.perf_counter()
        self._set_alpha(0.0)
        self._move_to(AREA_HEIGHT - TOAST_HEIGHT)
        self._schedule()

    def force_exit(self) -> None:
        if self._destroyed:
            return
        if self._state == "exiting":
            return
        self._state = "exiting"
        self._forced_exit = True
        self._exit_start = time.perf_counter()
        self._exit_start_y = self._card_y
        self._exit_start_alpha = self._alpha
        self._schedule()

    def _schedule(self) -> None:
        if self._after_id is None and not self._destroyed:
            self._after_id = self.win.after(FRAME_MS, self._tick)

    def _tick(self) -> None:
        self._after_id = None
        if self._destroyed:
            return

        now = time.perf_counter()
        if self._state == "entering":
            elapsed = (now - self._birth) * 1000.0
            progress = _clamp01(elapsed / ENTER_MS)
            eased = _ease_out_cubic(progress)
            self._move_to(_enter_card_y(progress))
            self._set_alpha(MAX_ALPHA * eased)
            if progress >= 1.0:
                self._state = "holding"
        elif self._state == "holding":
            elapsed = (now - self._birth) * 1000.0
            self._move_to(TOAST_HEIGHT)
            self._set_alpha(MAX_ALPHA)
            if elapsed >= ENTER_MS + HOLD_MS:
                self._state = "exiting"
                self._forced_exit = False
                self._exit_start = now
                self._exit_start_y = TOAST_HEIGHT
                self._exit_start_alpha = MAX_ALPHA
        elif self._state == "exiting":
            duration = FORCED_EXIT_MS if self._forced_exit else EXIT_MS
            progress = _clamp01(((now - self._exit_start) * 1000.0) / duration)
            eased = (
                _ease_out_cubic(progress)
                if self._forced_exit
                else _ease_in_cubic(progress)
            )
            self._move_to(_exit_card_y(self._exit_start_y, progress, forced=self._forced_exit))
            self._set_alpha(self._exit_start_alpha * (1.0 - eased))
            if progress >= 1.0:
                self._destroy()
                return

        self._schedule()

    def _set_alpha(self, alpha: float) -> None:
        alpha = max(0.0, min(MAX_ALPHA, alpha))
        if abs(alpha - self._alpha) < 0.004:
            return
        self._alpha = alpha
        try:
            self.win.attributes("-alpha", alpha)
        except tk.TclError:
            pass

    def _move_to(self, y: float) -> None:
        delta = y - self._card_y
        if abs(delta) < 0.05:
            return
        self._card_y = y
        self.canvas.move("card", 0, delta)

    def _destroy(self) -> None:
        if self._destroyed:
            return
        self._destroyed = True
        if self._after_id:
            try:
                self.win.after_cancel(self._after_id)
            except tk.TclError:
                pass
            self._after_id = None
        try:
            self.win.destroy()
        except tk.TclError:
            pass
        self._on_closed(self)


class CompletionToast:
    """Owns the toast windows and handles rapid re-triggers."""

    MAX_ACTIVE = 4

    def __init__(self, root: tk.Tk, *, ui_font: str) -> None:
        self._root = root
        self._ui_font = ui_font
        self._active: list[_ToastWindow] = []
        self._closed = False

    def show(self, title: str = "转换完成", detail: str = "") -> None:
        if self._closed:
            return

        # The currently visible toast immediately leaves toward the top while
        # the new toast starts entering from the bottom.
        for toast in list(self._active):
            toast.force_exit()

        while len(self._active) >= self.MAX_ACTIVE:
            oldest = self._active[0]
            oldest._destroy()  # internal cleanup, also removes it from the list

        toast = _ToastWindow(
            self._root,
            title,
            detail,
            ui_font=self._ui_font,
            on_closed=self._remove,
        )
        self._active.append(toast)
        toast.start()
        try:
            _user32.SetWindowPos(
                toast._hwnd,
                _HWND_TOPMOST,
                0,
                0,
                0,
                0,
                _SWP_NOMOVE | _SWP_NOSIZE | _SWP_NOACTIVATE,
            )
        except Exception:
            pass

    def _remove(self, toast: _ToastWindow) -> None:
        try:
            self._active.remove(toast)
        except ValueError:
            pass

    def close(self) -> None:
        self._closed = True
        for toast in list(self._active):
            toast._destroy()
        self._active.clear()
