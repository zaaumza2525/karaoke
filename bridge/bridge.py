"""
Karaoke Desktop Bridge Agent
ดึงคิวเพลงจาก Supabase (songs_queue) แล้วส่งเข้าโปรแกรมคาราโอเกะบนเครื่อง PC อัตโนมัติ

รองรับ 4 โหมด (ตั้งค่าผ่าน BRIDGE_MODE ในไฟล์ .env):
  - print  : โหมดทดสอบ แสดงข้อความอย่างเดียว ไม่กดปุ่มจริง
  - hotkey : พิมพ์ชื่อ/รหัสเพลงเข้าโปรแกรมคาราโอเกะ (รองรับภาษาไทยผ่าน SendInput Unicode)
  - file   : เขียนชื่อ/รหัสเพลงต่อท้ายไฟล์ text (queue.txt)
  - vlc    : ส่งเข้าคิว VLC ผ่าน HTTP Interface

ความสามารถเพิ่มเติม:
  - อ่านความยาวเพลงจริง (วินาที) จากไฟล์ .mid (เมื่อตั้ง KARAOKE_SONGS_DIR)
  - ตรวจจับและเลื่อนเป็นเพลงถัดไปอัตโนมัติเมื่อเพลงเล่นจบ (ทั้งจากชื่อหน้าต่างและเวลาของเพลง)
  - รับคำสั่งข้ามเพลงจากหน้าเว็บแล้วกดปุ่มข้ามในโปรแกรมทันที (HOTKEY_SKIP_SONG=end)
  - ล้างข้อมูลคิวและประวัติอัตโนมัติเมื่อครบ 24 ชั่วโมงนับจากเพลงแรก
"""

import ctypes
import os
import socket
import struct
import sys
import time
from ctypes import wintypes
from datetime import datetime, timezone
from pathlib import Path

import requests
from dotenv import load_dotenv

_BASE_DIR = Path(__file__).resolve().parent
load_dotenv(_BASE_DIR / ".env")

# Ensure print() never crashes when running silently in background via pyw.exe / pythonw.exe
if sys.stdout is None or sys.stderr is None:
    _log_path = _BASE_DIR / "bridge.log"
    _log_fh = _log_path.open("a", encoding="utf-8", buffering=1)
    if sys.stdout is None:
        sys.stdout = _log_fh
    if sys.stderr is None:
        sys.stderr = _log_fh
elif hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "")
BRIDGE_ID = os.getenv("BRIDGE_ID", "main-karaoke-pc")
POLL_INTERVAL = float(os.getenv("POLL_INTERVAL_SECONDS", "1"))
BRIDGE_MODE = os.getenv("BRIDGE_MODE", "print").strip().lower()

HOTKEY_INPUT_METHOD = os.getenv("HOTKEY_INPUT_METHOD", "type").strip().lower()
HOTKEY_BEFORE_PASTE = os.getenv("HOTKEY_BEFORE_PASTE", "").strip()
HOTKEY_AFTER_PASTE = os.getenv("HOTKEY_AFTER_PASTE", "enter").strip()
HOTKEY_SKIP_SONG = os.getenv("HOTKEY_SKIP_SONG", "end").strip()
HOTKEY_KEY_UP = os.getenv("HOTKEY_KEY_UP", "shift+up").strip()
HOTKEY_KEY_DOWN = os.getenv("HOTKEY_KEY_DOWN", "shift+down").strip()
HOTKEY_KEY_RESET = os.getenv("HOTKEY_KEY_RESET", "shift+home").strip()
HOTKEY_TEMPO_UP = os.getenv("HOTKEY_TEMPO_UP", "ctrl+up").strip()
HOTKEY_TEMPO_DOWN = os.getenv("HOTKEY_TEMPO_DOWN", "ctrl+down").strip()
HOTKEY_VOL_UP = os.getenv("HOTKEY_VOL_UP", "volumeup").strip()
HOTKEY_VOL_DOWN = os.getenv("HOTKEY_VOL_DOWN", "volumedown").strip()
HOTKEY_MUTE = os.getenv("HOTKEY_MUTE", "volumemute").strip()
HOTKEY_PLAY_PAUSE = os.getenv("HOTKEY_PLAY_PAUSE", "space").strip()
HOTKEY_VOCAL_TOGGLE = os.getenv("HOTKEY_VOCAL_TOGGLE", "ctrl+m").strip()
HOTKEY_DELAY = float(os.getenv("HOTKEY_DELAY_SECONDS", "0.3"))
HOTKEY_CHAR_DELAY = float(os.getenv("HOTKEY_CHAR_DELAY_SECONDS", "0.02"))
CLICK_XY_BEFORE_PASTE = os.getenv("CLICK_XY_BEFORE_PASTE", "").strip()
WINDOW_TITLE_CONTAINS = os.getenv("WINDOW_TITLE_CONTAINS", "").strip()

KARAOKE_SONGS_DIR = os.getenv("KARAOKE_SONGS_DIR", "").strip()
DEFAULT_SONG_DURATION = int(os.getenv("DEFAULT_SONG_DURATION_SECONDS", "240"))

QUEUE_FILE_PATH = Path(os.getenv("QUEUE_FILE_PATH", "queue.txt"))

VLC_HTTP_URL = os.getenv("VLC_HTTP_URL", "http://127.0.0.1:8080").rstrip("/")
VLC_HTTP_PASSWORD = os.getenv("VLC_HTTP_PASSWORD", "")

HEADERS = {
    "apikey": SUPABASE_KEY,
    "Authorization": f"Bearer {SUPABASE_KEY}",
    "Content-Type": "application/json",
}

_MIDI_INDEX: dict[str, Path] | None = None


# --- Pure-Python MIDI duration parser ---
def _read_varlen(data: bytes, pos: int) -> tuple[int, int]:
    val = 0
    n = len(data)
    while pos < n:
        b = data[pos]
        pos += 1
        val = (val << 7) | (b & 0x7F)
        if not (b & 0x80):
            break
    return val, pos


def get_midi_duration_seconds(path: Path) -> int:
    try:
        data = path.read_bytes()
    except OSError:
        return 0
    if len(data) < 14 or data[:4] != b"MThd":
        return 0

    header_len = struct.unpack(">I", data[4:8])[0]
    track_count = struct.unpack(">H", data[10:12])[0]
    division = struct.unpack(">H", data[12:14])[0]
    ppq = 480 if (division & 0x8000) else (division or 480)

    offset = 8 + header_len
    tempo_changes: list[tuple[int, int]] = [(0, 500000)]
    max_tick = 0
    total_len = len(data)

    for _ in range(track_count):
        if offset + 8 > total_len:
            break
        chunk_id = data[offset : offset + 4]
        chunk_len = struct.unpack(">I", data[offset + 4 : offset + 8])[0]
        offset += 8
        track_end = min(total_len, offset + chunk_len)
        if chunk_id != b"MTrk":
            offset = track_end
            continue

        pos = offset
        tick = 0
        running = 0
        while pos < track_end:
            delta, pos = _read_varlen(data, pos)
            tick += delta
            if tick > max_tick:
                max_tick = tick
            if pos >= track_end:
                break

            status = data[pos]
            if status < 0x80:
                status = running
            else:
                pos += 1
                if status < 0xF0:
                    running = status

            if status == 0xFF:
                if pos >= track_end:
                    break
                meta = data[pos]
                pos += 1
                length, pos = _read_varlen(data, pos)
                if meta == 0x51 and length == 3 and pos + 3 <= track_end:
                    tempo_us = (data[pos] << 16) | (data[pos + 1] << 8) | data[pos + 2]
                    if tempo_us > 0:
                        tempo_changes.append((tick, tempo_us))
                pos += length
            elif status in (0xF0, 0xF7):
                length, pos = _read_varlen(data, pos)
                pos += length
            else:
                ev_type = status & 0xF0
                pos += 1 if ev_type in (0xC0, 0xD0) else 2

        offset = track_end

    if max_tick <= 0:
        return 0

    tempo_changes.sort(key=lambda x: x[0])
    acc_sec = 0.0
    last_tick = 0
    last_tempo = 500000
    for tc_tick, tc_tempo in tempo_changes:
        if tc_tick > max_tick:
            break
        if tc_tick > last_tick:
            acc_sec += ((tc_tick - last_tick) * last_tempo) / (ppq * 1_000_000.0)
            last_tick = tc_tick
        last_tempo = tc_tempo

    if max_tick > last_tick:
        acc_sec += ((max_tick - last_tick) * last_tempo) / (ppq * 1_000_000.0)

    return max(15, int(round(acc_sec)))


def _ensure_midi_index() -> dict[str, Path]:
    global _MIDI_INDEX
    if _MIDI_INDEX is not None:
        return _MIDI_INDEX
    _MIDI_INDEX = {}
    if not KARAOKE_SONGS_DIR:
        return _MIDI_INDEX
    root = Path(KARAOKE_SONGS_DIR)
    if not root.exists():
        return _MIDI_INDEX
    print(f"[INDEX] กำลังทำดัชนีไฟล์ .mid ใน {root} เพื่ออ่านเวลาของแต่ละเพลง...")
    count = 0
    for ext in ("*.mid", "*.MID"):
        for p in root.rglob(ext):
            code = p.stem.strip().lower()
            if code and code not in _MIDI_INDEX:
                _MIDI_INDEX[code] = p
                count += 1
    print(f"[INDEX] พบไฟล์ .mid สำหรับอ่านเวลาเพลง {count:,} เพลง")
    return _MIDI_INDEX


def resolve_song_duration(song: dict) -> int:
    existing = int(song.get("duration_sec") or 0)
    if existing > 0:
        return existing
    code = (song.get("song_code") or song.get("query") or "").strip().lower()
    if code and KARAOKE_SONGS_DIR:
        idx = _ensure_midi_index()
        mid_path = idx.get(code)
        if mid_path:
            dur = get_midi_duration_seconds(mid_path)
            if dur > 0:
                return dur
    return max(30, DEFAULT_SONG_DURATION)


# --- Windows Win32 SendInput (Unicode), Auto-Focus & Thai Layout helpers ---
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


def run_24h_cleanup() -> None:
    resp = requests.post(
        f"{SUPABASE_URL}/rest/v1/rpc/cleanup_expired_session_24h",
        headers=HEADERS,
        json={},
        timeout=15,
    )
    resp.raise_for_status()
    if resp.json() is True:
        print("[CLEANUP] ล้างคิวและประวัติอัตโนมัติ (ครบ 24 ชั่วโมงนับจากเพลงแรก)")


def fetch_pending_songs() -> list[dict]:
    params = {
        "select": "id,query,song_code,song_title,requested_by,duration_sec,position",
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


def fetch_active_queue() -> list[dict]:
    params = {
        "select": "id,query,song_code,song_title,status,duration_sec,started_at,position",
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


def update_song_status(
    song_id: str,
    status: str,
    error_message: str = "",
    duration_sec: int | None = None,
    started_at: str | None = None,
) -> None:
    payload: dict = {
        "status": status,
        "error_message": error_message[:300],
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if duration_sec is not None:
        payload["duration_sec"] = int(duration_sec)
    if started_at is not None:
        payload["started_at"] = started_at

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
        if any("\u0e00" <= ch <= "\u0e7f" for ch in query):
            _ensure_thai_keyboard_layout_windows()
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


REMOTE_HOTKEYS = {
    "skip": lambda: HOTKEY_SKIP_SONG,
    "key_up": lambda: HOTKEY_KEY_UP,
    "key_down": lambda: HOTKEY_KEY_DOWN,
    "key_reset": lambda: HOTKEY_KEY_RESET,
    "tempo_up": lambda: HOTKEY_TEMPO_UP,
    "tempo_down": lambda: HOTKEY_TEMPO_DOWN,
    "vol_up": lambda: HOTKEY_VOL_UP,
    "vol_down": lambda: HOTKEY_VOL_DOWN,
    "mute": lambda: HOTKEY_MUTE,
    "play_pause": lambda: HOTKEY_PLAY_PAUSE,
    "vocal_toggle": lambda: HOTKEY_VOCAL_TOGGLE,
}


def dispatch_remote_command(cmd: str) -> None:
    if BRIDGE_MODE == "vlc":
        vlc_map = {
            "skip": {"command": "pl_next"},
            "play_pause": {"command": "pl_pause"},
            "vol_up": {"command": "volume", "val": "+25"},
            "vol_down": {"command": "volume", "val": "-25"},
            "mute": {"command": "volume", "val": "0"},
        }
        params = vlc_map.get(cmd)
        if params:
            requests.get(
                f"{VLC_HTTP_URL}/requests/status.json",
                params=params,
                auth=("", VLC_HTTP_PASSWORD),
                timeout=10,
            ).raise_for_status()
            print(f"[CMD:VLC] {cmd}")
        return

    getter = REMOTE_HOTKEYS.get(cmd)
    if not getter:
        print(f"[CMD] ไม่รู้จักคำสั่ง: {cmd}")
        return

    combo = getter()
    if BRIDGE_MODE != "hotkey" or not combo:
        print(f"[CMD] {cmd} (โหมดทดสอบ/ไม่ได้ตั้งคีย์ลัด)")
        return

    import pyautogui

    pyautogui.FAILSAFE = True
    # Volume/Mute keys work system-wide without stealing focus; other keys focus karaoke window first
    if cmd not in {"vol_up", "vol_down", "mute"} and WINDOW_TITLE_CONTAINS:
        if _focus_window_windows(WINDOW_TITLE_CONTAINS):
            time.sleep(min(HOTKEY_DELAY, 0.18))

    keys = _parse_hotkey(combo)
    if len(keys) == 1:
        pyautogui.press(keys[0])
    else:
        pyautogui.hotkey(*keys)
    print(f"[CMD] {cmd} -> กดปุ่ม ({combo})")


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


def handle_pending_commands() -> None:
    resp = requests.get(
        f"{SUPABASE_URL}/rest/v1/bridge_status",
        headers=HEADERS,
        params={"select": "pending_command", "id": f"eq.{BRIDGE_ID}", "limit": "1"},
        timeout=10,
    )
    resp.raise_for_status()
    rows = resp.json()
    if not rows:
        return
    raw_cmd = (rows[0].get("pending_command") or "").strip().lower()
    if not raw_cmd:
        return

    # Clear command first so it never triggers twice
    requests.patch(
        f"{SUPABASE_URL}/rest/v1/bridge_status",
        headers=HEADERS,
        params={"id": f"eq.{BRIDGE_ID}"},
        json={"pending_command": ""},
        timeout=10,
    ).raise_for_status()

    for cmd in [c.strip() for c in raw_cmd.split(",") if c.strip()]:
        dispatch_remote_command(cmd)
        time.sleep(0.08)


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None


def sync_now_playing_and_auto_advance() -> None:
    """Detect finished songs via (1) karaoke window title change or (2) elapsed song duration."""
    active = fetch_active_queue()
    if not active:
        return

    current_playing = next((s for s in active if s["status"] == "playing"), None)
    queued_sent = [s for s in active if s["status"] == "sent"]
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()

    # If nothing is marked playing yet, promote first sent song
    if not current_playing and queued_sent:
        first = queued_sent[0]
        dur = resolve_song_duration(first)
        update_song_status(first["id"], "playing", duration_sec=dur, started_at=now_iso)
        print(f"[NOW PLAYING] {first.get('song_title') or first['query']} ({dur}s)")
        return

    if not current_playing:
        return

    # Backfill started_at / duration_sec if missing (e.g. promoted manually from web)
    cur_dur = int(current_playing.get("duration_sec") or 0)
    cur_started = _parse_iso(current_playing.get("started_at"))
    if cur_dur <= 0 or cur_started is None:
        resolved_dur = resolve_song_duration(current_playing)
        update_song_status(
            current_playing["id"],
            "playing",
            duration_sec=resolved_dur,
            started_at=(cur_started or now_dt).isoformat(),
        )
        cur_dur = resolved_dur
        cur_started = cur_started or now_dt

    # 1. Check karaoke window title for a queued song match
    if WINDOW_TITLE_CONTAINS and queued_sent:
        win_title = _get_window_title_windows(WINDOW_TITLE_CONTAINS)
        if win_title:
            win_lower = win_title.lower()
            for song in queued_sent:
                code = (song.get("song_code") or "").strip().lower()
                title = (song.get("song_title") or "").strip().lower()
                matched = (len(code) >= 3 and code in win_lower) or (
                    len(title) >= 2 and title in win_lower
                )
                if matched:
                    update_song_status(current_playing["id"], "done")
                    next_dur = resolve_song_duration(song)
                    update_song_status(
                        song["id"], "playing", duration_sec=next_dur, started_at=now_iso
                    )
                    print(
                        f"[AUTO-NEXT:TITLE] เลื่อนเป็นเพลง: {song.get('song_title') or song['query']}"
                    )
                    return

    # 2. Check elapsed duration -> auto-mark finished and advance to next song
    elapsed = (now_dt - cur_started).total_seconds()
    if cur_dur > 0 and elapsed >= cur_dur:
        update_song_status(current_playing["id"], "done")
        print(
            f"[AUTO-DONE] จบเพลง: {current_playing.get('song_title') or current_playing['query']} ({cur_dur}s)"
        )
        if queued_sent:
            nxt = queued_sent[0]
            next_dur = resolve_song_duration(nxt)
            update_song_status(
                nxt["id"], "playing", duration_sec=next_dur, started_at=now_iso
            )
            print(
                f"[AUTO-NEXT:TIMER] เลื่อนเป็นเพลง: {nxt.get('song_title') or nxt['query']} ({next_dur}s)"
            )


def main() -> None:
    validate_config()
    dispatcher = DISPATCHERS[BRIDGE_MODE]
    print(
        f"Karaoke Bridge เริ่มทำงาน | id={BRIDGE_ID} | mode={BRIDGE_MODE}"
        + (f" | input={HOTKEY_INPUT_METHOD}" if BRIDGE_MODE == "hotkey" else "")
    )
    if WINDOW_TITLE_CONTAINS:
        print(f"Auto-focus window containing: '{WINDOW_TITLE_CONTAINS}'")
    if KARAOKE_SONGS_DIR:
        print(f"MIDI duration lookup dir: '{KARAOKE_SONGS_DIR}'")
    else:
        print(f"Default song duration: {DEFAULT_SONG_DURATION}s (ตั้ง KARAOKE_SONGS_DIR ใน .env เพื่ออ่านเวลาจริงจากไฟล์ .mid)")
    print(f"Skip hotkey: '{HOTKEY_SKIP_SONG}' | กด Ctrl+C เพื่อหยุดทำงาน\n")

    last_heartbeat = 0.0
    last_cleanup = 0.0
    while True:
        try:
            now = time.time()
            if now - last_heartbeat >= 10:
                send_heartbeat()
                last_heartbeat = now

            if now - last_cleanup >= 300:
                run_24h_cleanup()
                last_cleanup = now

            handle_pending_commands()

            pending = fetch_pending_songs()
            if pending:
                active = fetch_active_queue()
                has_playing = any(s["status"] == "playing" for s in active)
                for song in pending:
                    song_id = song["id"]
                    query = song["query"]
                    requested_by = song.get("requested_by") or ""
                    dur = resolve_song_duration(song)
                    try:
                        dispatcher(query, requested_by)
                        if not has_playing:
                            update_song_status(
                                song_id,
                                "playing",
                                duration_sec=dur,
                                started_at=datetime.now(timezone.utc).isoformat(),
                            )
                            has_playing = True
                        else:
                            update_song_status(song_id, "sent", duration_sec=dur)
                    except Exception as exc:
                        print(f"[ERROR] ส่งเพลง '{query}' ไม่สำเร็จ: {exc}")
                        update_song_status(song_id, "error", str(exc))
            else:
                sync_now_playing_and_auto_advance()
        except KeyboardInterrupt:
            print("\nหยุดทำงานแล้ว")
            break
        except Exception as exc:
            print(f"[WARN] เกิดข้อผิดพลาดในการเชื่อมต่อ: {exc}")

        time.sleep(POLL_INTERVAL)


if __name__ == "__main__":
    main()
