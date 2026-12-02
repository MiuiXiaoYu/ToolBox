"""Minimal, dependency-free Windows clipboard access."""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wintypes
import time

from .formatting import ClipboardPayload

CF_TEXT = 1
CF_BITMAP = 2
CF_METAFILEPICT = 3
CF_OEMTEXT = 7
CF_DIB = 8
CF_UNICODETEXT = 13
CF_ENHMETAFILE = 14
CF_DIBV5 = 17

GMEM_MOVEABLE = 0x0002
GMEM_ZEROINIT = 0x0040

_IMAGE_FORMATS = {CF_BITMAP, CF_DIB, CF_DIBV5, CF_METAFILEPICT, CF_ENHMETAFILE}
_HTML_FORMAT_NAME = "HTML Format"

_user32 = ctypes.WinDLL("user32", use_last_error=True)
_kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

_user32.OpenClipboard.argtypes = [wintypes.HWND]
_user32.OpenClipboard.restype = wintypes.BOOL
_user32.CloseClipboard.argtypes = []
_user32.CloseClipboard.restype = wintypes.BOOL
_user32.EmptyClipboard.argtypes = []
_user32.EmptyClipboard.restype = wintypes.BOOL
_user32.GetClipboardData.argtypes = [wintypes.UINT]
_user32.GetClipboardData.restype = wintypes.HANDLE
_user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
_user32.SetClipboardData.restype = wintypes.HANDLE
_user32.EnumClipboardFormats.argtypes = [wintypes.UINT]
_user32.EnumClipboardFormats.restype = wintypes.UINT
_user32.GetClipboardFormatNameW.argtypes = [wintypes.UINT, wintypes.LPWSTR, ctypes.c_int]
_user32.GetClipboardFormatNameW.restype = ctypes.c_int
_user32.RegisterClipboardFormatW.argtypes = [wintypes.LPCWSTR]
_user32.RegisterClipboardFormatW.restype = wintypes.UINT
_user32.GetClipboardSequenceNumber.argtypes = []
_user32.GetClipboardSequenceNumber.restype = wintypes.DWORD

_kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
_kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
_kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
_kernel32.GlobalLock.restype = ctypes.c_void_p
_kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
_kernel32.GlobalUnlock.restype = wintypes.BOOL
_kernel32.GlobalSize.argtypes = [wintypes.HGLOBAL]
_kernel32.GlobalSize.restype = ctypes.c_size_t
_kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
_kernel32.GlobalFree.restype = wintypes.HGLOBAL


class ClipboardError(RuntimeError):
    pass


class ClipboardBusyError(ClipboardError):
    pass


def _open_clipboard(retries: int = 20, delay: float = 0.01) -> None:
    last_error = 0
    for _ in range(retries):
        if _user32.OpenClipboard(None):
            return
        last_error = ctypes.get_last_error()
        time.sleep(delay)
    raise ClipboardBusyError(f"剪贴板正被其他程序占用（错误码 {last_error}）")


def _close_clipboard() -> None:
    _user32.CloseClipboard()


def get_sequence_number() -> int:
    return int(_user32.GetClipboardSequenceNumber())


def _format_name(fmt: int) -> str:
    buffer = ctypes.create_unicode_buffer(512)
    length = _user32.GetClipboardFormatNameW(fmt, buffer, len(buffer))
    return buffer.value if length else ""


def _read_handle_bytes(handle: int) -> bytes | None:
    if not handle:
        return None
    size = int(_kernel32.GlobalSize(handle))
    if size <= 0:
        return None
    pointer = _kernel32.GlobalLock(handle)
    if not pointer:
        return None
    try:
        return ctypes.string_at(pointer, size)
    finally:
        _kernel32.GlobalUnlock(handle)


def _read_unicode_text(handle: int) -> str:
    if not handle:
        return ""
    pointer = _kernel32.GlobalLock(handle)
    if not pointer:
        return ""
    try:
        return ctypes.wstring_at(pointer)
    finally:
        _kernel32.GlobalUnlock(handle)


def _read_clipboard_unlocked() -> ClipboardPayload:
    format_names: list[str] = []
    html_format = int(_user32.RegisterClipboardFormatW(_HTML_FORMAT_NAME))
    html_data = b""
    text = ""
    has_image = False

    fmt = 0
    while True:
        fmt = int(_user32.EnumClipboardFormats(fmt))
        if not fmt:
            break

        if fmt in _IMAGE_FORMATS:
            has_image = True

        name = _format_name(fmt)
        if name:
            format_names.append(name)

        if fmt == CF_UNICODETEXT:
            text = _read_unicode_text(_user32.GetClipboardData(fmt))
        elif fmt == html_format and fmt:
            html_data = _read_handle_bytes(_user32.GetClipboardData(fmt)) or b""

    html = html_data.decode("utf-8", errors="replace") if html_data else ""
    return ClipboardPayload(
        text=text,
        html=html,
        format_names=tuple(format_names),
        has_image=has_image,
    )


def read_clipboard() -> ClipboardPayload:
    """Read text and format metadata without modifying the clipboard."""

    _open_clipboard()
    try:
        return _read_clipboard_unlocked()
    finally:
        _close_clipboard()


def _alloc_global(data: bytes) -> int:
    handle = _kernel32.GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, len(data))
    if not handle:
        raise ClipboardError("无法为剪贴板数据分配内存")
    pointer = _kernel32.GlobalLock(handle)
    if not pointer:
        _kernel32.GlobalFree(handle)
        raise ClipboardError("无法写入剪贴板内存")
    try:
        ctypes.memmove(pointer, data, len(data))
    finally:
        _kernel32.GlobalUnlock(handle)
    return int(handle)


def set_plain_text(text: str) -> None:
    """Replace every clipboard format with plain text only.

    Removing the HTML/RTF/image representations is the whole trick: Feishu,
    WeChat and similar apps then have no image or rich table to paste.
    """

    unicode_data = text.encode("utf-16-le") + b"\x00\x00"
    try:
        ansi_data = text.encode("mbcs", errors="replace") + b"\x00"
    except LookupError:
        ansi_data = text.encode("gbk", errors="replace") + b"\x00"

    handles: list[int] = []
    _open_clipboard()
    try:
        if not _user32.EmptyClipboard():
            raise ClipboardError("无法清空剪贴板")
        for fmt, data in ((CF_UNICODETEXT, unicode_data), (CF_TEXT, ansi_data)):
            handle = _alloc_global(data)
            handles.append(handle)
            if not _user32.SetClipboardData(fmt, handle):
                raise ClipboardError("无法写入纯文本剪贴板")
            handles.remove(handle)  # Ownership passed to the clipboard.
    finally:
        for handle in handles:
            _kernel32.GlobalFree(handle)
        _close_clipboard()


class ClipboardService:
    """Tracks clipboard sequence changes and performs one-way text conversion."""

    def __init__(self) -> None:
        self._last_sequence = get_sequence_number()

    def poll(self) -> ClipboardPayload | None:
        sequence = get_sequence_number()
        if sequence == self._last_sequence:
            return None
        try:
            payload = read_clipboard()
        except ClipboardBusyError:
            # Do not advance the sequence yet; retry on the next UI tick.
            return None
        self._last_sequence = sequence
        return payload

    def read_now(self) -> ClipboardPayload:
        payload = read_clipboard()
        self._last_sequence = get_sequence_number()
        return payload

    def write_plain_text(self, text: str) -> None:
        set_plain_text(text)
        self._last_sequence = get_sequence_number()
