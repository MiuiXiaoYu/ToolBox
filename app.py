"""ToolBox desktop entry point."""

from __future__ import annotations

import ctypes
import sys
import tkinter as tk
from ctypes import wintypes
from tkinter import messagebox

from toolbox.ui import ToolBoxApp, prepare_windows_process

MUTEX_NAME = "Local\\ToolBox.ExcelClipboardFormatter"
ERROR_ALREADY_EXISTS = 183
_mutex_handle = None


def acquire_single_instance():
    global _mutex_handle
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
    kernel32.CreateMutexW.restype = wintypes.HANDLE
    handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
    if not handle:
        return True
    if ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
        kernel32.CloseHandle(handle)
        ctypes.windll.user32.MessageBoxW(
            None,
            "工具箱已经在运行。\n请切换到已打开的窗口，或先在任务栏中关闭它。",
            "工具箱",
            0x00000040,  # MB_ICONINFORMATION
        )
        return False
    _mutex_handle = handle
    return True


def main() -> int:
    prepare_windows_process()
    if not acquire_single_instance():
        return 0

    try:
        root = tk.Tk()
    except tk.TclError as error:
        messagebox.showerror("工具箱", f"无法启动图形界面：{error}")
        return 1

    root.withdraw()
    app = ToolBoxApp(root)
    root.update_idletasks()
    root.deiconify()
    root.lift()
    try:
        root.focus_force()
    except tk.TclError:
        pass
    root.mainloop()
    del app
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
