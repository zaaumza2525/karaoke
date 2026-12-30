"""
Karaoke Desktop Bridge Agent
ดึงคิวเพลงจาก Supabase (songs_queue) แล้วส่งเข้าโปรแกรมคาราโอเกะบนเครื่อง PC อัตโนมัติ

รองรับ 4 โหมด (ตั้งค่าผ่าน BRIDGE_MODE ในไฟล์ .env):
  - print  : โหมดทดสอบ แสดงข้อความอย่างเดียว ไม่กดปุ่มจริง
  - hotkey : พิมพ์ชื่อ/รหัสเพลงเข้าโปรแกรมคาราโอเกะ (รองรับภาษาไทยผ่าน SendInput Unicode)
  - file   : เขียนชื่อ/รหัสเพลงต่อท้ายไฟล์ text (queue.txt)
  - vlc    : ส่งเข้าคิว VLC ผ่าน HTTP Interface
"""

import ctypes
import os
import socket
import sys
import time
from ctypes import wintypes
from datetime import datetime, timezone
from pathlib import Path

import requests
from dotenv import load_dotenv

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "")
BRIDGE_ID = os.getenv("BRIDGE_ID", "main-karaoke-pc")
POLL_INTERVAL = float(os.getenv("POLL_INTERVAL_SECONDS", "2"))
BRIDGE_MODE = os.getenv("BRIDGE_MODE", "print").strip().lower()

HOTKEY_INPUT_METHOD = os.getenv("HOTKEY_INPUT_METHOD", "type").strip().lower()
HOTKEY_BEFORE_PASTE = os.getenv("HOTKEY_BEFORE_PASTE", "").strip()
HOTKEY_AFTER_PASTE = os.getenv("HOTKEY_AFTER_PASTE", "enter").strip()
HOTKEY_DELAY = float(os.getenv("HOTKEY_DELAY_SECONDS", "0.3"))
HOTKEY_CHAR_DELAY = float(os.getenv("HOTKEY_CHAR_DELAY_SECONDS", "0.02"))
CLICK_XY_BEFORE_PASTE = os.getenv("CLICK_XY_BEFORE_PASTE", "").strip()
WINDOW_TITLE_CONTAINS = os.getenv("WINDOW_TITLE_CONTAINS", "").strip()

QUEUE_FILE_PATH = Path(os.getenv("QUEUE_FILE_PATH", "queue.txt"))

VLC_HTTP_URL = os.getenv("VLC_HTTP_URL", "http://127.0.0.1:8080").rstrip("/")
VLC_HTTP_PASSWORD = os.getenv("VLC_HTTP_PASSWORD", "")

HEADERS = {
    "apikey": SUPABASE_KEY,
    "Authorization": f"Bearer {SUPABASE_KEY}",
    "Content-Type": "application/json",
}


# --- Windows Win32 SendInput (Unicode) & Auto-Focus helpers ---
if sys.platform == "win32":
    INPUT_KEYBOARD = 1
    KEYEVENTF_UNICODE = 0x0004
    KEYEVENTF_KEYUP = 0x0002
    SW_RESTORE = 9

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", wintypes.WORD),
            ("wScan", wintypes.WORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
        ]

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ("dx", wintypes.LONG),
            ("dy", wintypes.LONG),
            ("mouseData", wintypes.DWORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
        ]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [
            ("uMsg", wintypes.DWORD),
            ("wParamL", wintypes.WORD),
            ("wParamH", wintypes.WORD),
        ]

    class _INPUT_UNION(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT), ("hi", HARDWAREINPUT)]

    class INPUT(ctypes.Structure):
        _fields_ = [("type", wintypes.DWORD), ("union", _INPUT_UNION)]

    def _send_unicode_text_windows(text: str, char_delay: float = 0.02) -> None:
        user32 = ctypes.windll.user32
        extra = ctypes.c_ulong(0)
        encoded = text.encode("utf-16-le")
        for i in range(0, len(encoded), 2):
            code_unit = int.from_bytes(encoded[i : i + 2], "little")
            down = INPUT(
                type=INPUT_KEYBOARD,
                union=_INPUT_UNION(
                    ki=KEYBDINPUT(
                        wVk=0,
                        wScan=code_unit,
                        dwFlags=KEYEVENTF_UNICODE,
                        time=0,
                        dwExtraInfo=ctypes.pointer(extra),
                    )
                ),
            )
            up = INPUT(
                type=INPUT_KEYBOARD,
                union=_INPUT_UNION(
                    ki=KEYBDINPUT(
                        wVk=0,
                        wScan=code_unit,
                        dwFlags=KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                        time=0,
                        dwExtraInfo=ctypes.pointer(extra),
                    )
                ),
            )
            user32.SendInput(1, ctypes.byref(down), ctypes.sizeof(INPUT))
            user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))
            if char_delay > 0:
                time.sleep(char_delay)

    def _focus_window_windows(title_substring: str) -> bool:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        target = title_substring.lower()
        browser_markers = (
            "google chrome",
            "microsoft\u200b edge",
            "microsoft edge",
            "mozilla firefox",
            "brave",
            "opera",
        )
        found_hwnd = None
        found_title = ""

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def enum_cb(hwnd, _lparam):
            nonlocal found_hwnd, found_title
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value
            lower = title.lower()
            if any(b in lower for b in browser_markers):
                return True
            if target in lower:
                found_hwnd = hwnd
                found_title = title
                return False
            return True

        user32.EnumWindows(enum_cb, 0)
        if not found_hwnd:
            return False

        if user32.IsIconic(found_hwnd):
            user32.ShowWindow(found_hwnd, SW_RESTORE)

        fg_hwnd = user32.GetForegroundWindow()
        cur_tid = kernel32.GetCurrentThreadId()
        fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None) if fg_hwnd else 0
        target_tid = user32.GetWindowThreadProcessId(found_hwnd, None)

        if fg_tid and fg_tid != cur_tid:
            user32.AttachThreadInput(cur_tid, fg_tid, True)
        if target_tid and target_tid != cur_tid:
            user32.AttachThreadInput(cur_tid, target_tid, True)

        user32.BringWindowToTop(found_hwnd)
        user32.SetForegroundWindow(found_hwnd)

        if target_tid and target_tid != cur_tid:
            user32.AttachThreadInput(cur_tid, target_tid, False)
        if fg_tid and fg_tid != cur_tid:
            user32.AttachThreadInput(cur_tid, fg_tid, False)

        print(f"[FOCUS] สลับไปหน้าต่าง: {found_title}")
        return True

    def _ensure_thai_keyboard_layout_windows() -> None:
        user32 = ctypes.windll.user32
        WM_INPUTLANGCHANGEREQUEST = 0x0050
        KLF_ACTIVATE = 0x00000001

        user32.LoadKeyboardLayoutW.argtypes = [wintypes.LPCWSTR, wintypes.UINT]
        user32.LoadKeyboardLayoutW.restype = wintypes.HANDLE
        user32.PostMessageW.argtypes = [
            wintypes.HWND,
            wintypes.UINT,
            wintypes.WPARAM,
            wintypes.LPARAM,
        ]
        user32.PostMessageW.restype = wintypes.BOOL

        hkl_thai = user32.LoadKeyboardLayoutW("0000041E", KLF_ACTIVATE)
        if not hkl_thai:
            return

        hwnd = user32.GetForegroundWindow()
        if hwnd:
            user32.PostMessageW(hwnd, WM_INPUTLANGCHANGEREQUEST, 0, hkl_thai)
            time.sleep(0.12)

    def _get_window_title_windows(title_substring: str) -> str:
        if not title_substring:
            return ""
        user32 = ctypes.windll.user32
        target = title_substring.lower()
        browser_markers = (
            "google chrome",
            "microsoft\u200b edge",
            "microsoft edge",
            "mozilla firefox",
            "brave",
            "opera",
        )
        found_title = ""

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def enum_cb(hwnd, _lparam):
            nonlocal found_title
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value
            lower = title.lower()
            if any(b in lower for b in browser_markers):
                return True
            if target in lower:
                found_title = title
                return False
            return True

        user32.EnumWindows(enum_cb, 0)
        return found_title
else:
    def _send_unicode_text_windows(text: str, char_delay: float = 0.02) -> None:
        import pyautogui
        pyautogui.write(text, interval=char_delay)

    def _focus_window_windows(title_substring: str) -> bool:
        return False

    def _ensure_thai_keyboard_layout_windows() -> None:
        return None

    def _get_window_title_windows(title_substring: str) -> str:
        return ""


def validate_config() -> None:
    if not SUPABASE_URL or "YOUR_PROJECT_ID" in SUPABASE_URL:
        sys.exit("Error: กรุณาตั้งค่า SUPABASE_URL ใน bridge/.env")
    if not SUPABASE_KEY or "YOUR_SUPABASE_KEY" in SUPABASE_KEY:
        sys.exit("Error: กรุณาตั้งค่า SUPABASE_KEY ใน bridge/.env")
    if BRIDGE_MODE not in {"print", "hotkey", "file", "vlc"}:
        sys.exit(f"Error: BRIDGE_MODE ไม่รองรับ: {BRIDGE_MODE}")
    if HOTKEY_INPUT_METHOD not in {"type", "paste"}:
        sys.exit(f"Error: HOTKEY_INPUT_METHOD ไม่รองรับ: {HOTKEY_INPUT_METHOD}")


def send_heartbeat() -> None:
    payload = {
        "id": BRIDGE_ID,
        "machine_name": socket.gethostname(),
        "mode": BRIDGE_MODE,
        "last_seen": datetime.now(timezone.utc).isoformat(),
    }
    headers = {**HEADERS, "Prefer": "resolution=merge-duplicates"}
    requests.post(
        f"{SUPABASE_URL}/rest/v1/bridge_status",
        headers=headers,
        json=payload,
        timeout=10,
    ).raise_for_status()


def fetch_pending_songs() -> list[dict]:
    params = {
        "select": "id,query,requested_by,position",
        "status": "eq.pending",
        "order": "position.asc",
        "limit": "10",
    }
    resp = requests.get(
        f"{SUPABASE_URL}/rest/v1/songs_queue",
        headers=HEADERS,
        params=params,
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()


def update_song_status(song_id: str, status: str, error_message: str = "") -> None:
    payload = {
        "status": status,
        "error_message": error_message[:300],
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    resp = requests.patch(
        f"{SUPABASE_URL}/rest/v1/songs_queue",
        headers=HEADERS,
        params={"id": f"eq.{song_id}"},
        json=payload,
        timeout=10,
    )
    resp.raise_for_status()


def _parse_hotkey(combo: str) -> list[str]:
    return [part.strip().lower() for part in combo.split("+") if part.strip()]


def dispatch_print(query: str, requested_by: str) -> None:
    who = f" (ขอโดย {requested_by})" if requested_by else ""
    print(f"[TEST PRINT] -> {query}{who}")


def dispatch_file(query: str, requested_by: str) -> None:
    QUEUE_FILE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with QUEUE_FILE_PATH.open("a", encoding="utf-8") as fh:
        fh.write(f"{query}\n")
    print(f"[FILE] เขียนลง {QUEUE_FILE_PATH}: {query}")


def dispatch_hotkey(query: str, requested_by: str) -> None:
    import pyautogui

    pyautogui.FAILSAFE = True

    if WINDOW_TITLE_CONTAINS:
        if _focus_window_windows(WINDOW_TITLE_CONTAINS):
            time.sleep(HOTKEY_DELAY)
        else:
            print(f"[WARN] หาหน้าต่างที่มีคำว่า '{WINDOW_TITLE_CONTAINS}' ไม่เจอ")

    if CLICK_XY_BEFORE_PASTE:
        x_str, y_str = CLICK_XY_BEFORE_PASTE.split(",", 1)
        pyautogui.click(int(x_str.strip()), int(y_str.strip()))
        time.sleep(HOTKEY_DELAY)

    if HOTKEY_BEFORE_PASTE:
        pyautogui.hotkey(*_parse_hotkey(HOTKEY_BEFORE_PASTE))
        time.sleep(HOTKEY_DELAY)

    if HOTKEY_INPUT_METHOD == "type":
        # ถ้ามีภาษาไทย ให้สลับคีย์บอร์ดหน้าต่างปลายทางเป็นไทย (0x041E) เพื่อกันกลายเป็น ??????
        if any("\u0e00" <= ch <= "\u0e7f" for ch in query):
            _ensure_thai_keyboard_layout_windows()
        # พิมพ์ทีละตัวอักษรแบบ Unicode SendInput (เหมาะกับ eXtreme / Nick Karaoke ที่ไม่รับ Ctrl+V)
        _send_unicode_text_windows(query, HOTKEY_CHAR_DELAY)
    else:
        import pyperclip

        pyperclip.copy(query)
        paste_key = "command" if sys.platform == "darwin" else "ctrl"
        pyautogui.hotkey(paste_key, "v")

    time.sleep(HOTKEY_DELAY)

    if HOTKEY_AFTER_PASTE:
        pyautogui.hotkey(*_parse_hotkey(HOTKEY_AFTER_PASTE))

    print(f"[HOTKEY:{HOTKEY_INPUT_METHOD}] ส่งเข้าโปรแกรมแล้ว: {query}")


def dispatch_vlc(query: str, requested_by: str) -> None:
    resp = requests.get(
        f"{VLC_HTTP_URL}/requests/status.json",
        params={"command": "in_enqueue", "input": query},
        auth=("", VLC_HTTP_PASSWORD),
        timeout=10,
    )
    resp.raise_for_status()
    print(f"[VLC] เพิ่มเข้าคิวแล้ว: {query}")


DISPATCHERS = {
    "print": dispatch_print,
    "file": dispatch_file,
    "hotkey": dispatch_hotkey,
    "vlc": dispatch_vlc,
}


def fetch_active_queue() -> list[dict]:
    params = {
        "select": "id,query,song_code,song_title,status,position",
        "status": "in.(playing,sent)",
        "order": "position.asc",
        "limit": "30",
    }
    resp = requests.get(
        f"{SUPABASE_URL}/rest/v1/songs_queue",
        headers=HEADERS,
        params=params,
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()


def sync_now_playing_from_window() -> None:
    """If the karaoke window title shows a queued song's code/title, auto-advance."""
    if not WINDOW_TITLE_CONTAINS:
        return
    win_title = _get_window_title_windows(WINDOW_TITLE_CONTAINS)
    if not win_title:
        return
    win_lower = win_title.lower()
    active = fetch_active_queue()
    if not active:
        return

    current_playing = next((s for s in active if s["status"] == "playing"), None)
    queued_sent = [s for s in active if s["status"] == "sent"]
    if not queued_sent:
        return

    for song in queued_sent:
        code = (song.get("song_code") or "").strip().lower()
        title = (song.get("song_title") or "").strip().lower()
        matched = (len(code) >= 3 and code in win_lower) or (
            len(title) >= 2 and title in win_lower
        )
        if matched:
            if current_playing and current_playing["id"] != song["id"]:
                update_song_status(current_playing["id"], "done")
            update_song_status(song["id"], "playing")
            print(f"[AUTO-NEXT] เลื่อนเป็นเพลง: {song.get('song_title') or song['query']}")
            break


def main() -> None:
    validate_config()
    dispatcher = DISPATCHERS[BRIDGE_MODE]
    print(
        f"Karaoke Bridge เริ่มทำงาน | id={BRIDGE_ID} | mode={BRIDGE_MODE}"
        + (f" | input={HOTKEY_INPUT_METHOD}" if BRIDGE_MODE == "hotkey" else "")
    )
    if WINDOW_TITLE_CONTAINS:
        print(f"Auto-focus window containing: '{WINDOW_TITLE_CONTAINS}'")
    print("กด Ctrl+C เพื่อหยุดทำงาน\n")

    last_heartbeat = 0.0
    while True:
        try:
            now = time.time()
            if now - last_heartbeat >= 10:
                send_heartbeat()
                last_heartbeat = now

            pending = fetch_pending_songs()
            if pending:
                active = fetch_active_queue()
                has_playing = any(s["status"] == "playing" for s in active)
                for song in pending:
                    song_id = song["id"]
                    query = song["query"]
                    requested_by = song.get("requested_by") or ""
                    try:
                        dispatcher(query, requested_by)
                        next_status = "sent" if has_playing else "playing"
                        update_song_status(song_id, next_status)
                        if next_status == "playing":
                            has_playing = True
                    except Exception as exc:
                        print(f"[ERROR] ส่งเพลง '{query}' ไม่สำเร็จ: {exc}")
                        update_song_status(song_id, "error", str(exc))
            else:
                sync_now_playing_from_window()
        except KeyboardInterrupt:
            print("\nหยุดทำงานแล้ว")
            break
        except Exception as exc:
            print(f"[WARN] เกิดข้อผิดพลาดในการเชื่อมต่อ: {exc}")

        time.sleep(POLL_INTERVAL)


if __name__ == "__main__":
    main()
