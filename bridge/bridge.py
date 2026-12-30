"""
Karaoke Desktop Bridge Agent
ดึงคิวเพลงจาก Supabase (songs_queue) แล้วส่งเข้าโปรแกรมคาราโอเกะบนเครื่อง PC อัตโนมัติ

รองรับ 4 โหมด (ตั้งค่าผ่าน BRIDGE_MODE ในไฟล์ .env):
  - print  : โหมดทดสอบ แสดงข้อความอย่างเดียว ไม่กดปุ่มจริง
  - hotkey : คัดลอกชื่อ/รหัสเพลง (รองรับภาษาไทย) -> กดคีย์ลัด -> Ctrl+V -> Enter
  - file   : เขียนชื่อ/รหัสเพลงต่อท้ายไฟล์ text (queue.txt)
  - vlc    : ส่งเข้าคิว VLC ผ่าน HTTP Interface
"""

import os
import socket
import sys
import time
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

HOTKEY_BEFORE_PASTE = os.getenv("HOTKEY_BEFORE_PASTE", "").strip()
HOTKEY_AFTER_PASTE = os.getenv("HOTKEY_AFTER_PASTE", "enter").strip()
HOTKEY_DELAY = float(os.getenv("HOTKEY_DELAY_SECONDS", "0.25"))
CLICK_XY_BEFORE_PASTE = os.getenv("CLICK_XY_BEFORE_PASTE", "").strip()

QUEUE_FILE_PATH = Path(os.getenv("QUEUE_FILE_PATH", "queue.txt"))

VLC_HTTP_URL = os.getenv("VLC_HTTP_URL", "http://127.0.0.1:8080").rstrip("/")
VLC_HTTP_PASSWORD = os.getenv("VLC_HTTP_PASSWORD", "")

HEADERS = {
    "apikey": SUPABASE_KEY,
    "Authorization": f"Bearer {SUPABASE_KEY}",
    "Content-Type": "application/json",
}


def validate_config() -> None:
    if not SUPABASE_URL or "YOUR_PROJECT_ID" in SUPABASE_URL:
        sys.exit("Error: กรุณาตั้งค่า SUPABASE_URL ใน bridge/.env")
    if not SUPABASE_KEY or "YOUR_SUPABASE_KEY" in SUPABASE_KEY:
        sys.exit("Error: กรุณาตั้งค่า SUPABASE_KEY ใน bridge/.env")
    if BRIDGE_MODE not in {"print", "hotkey", "file", "vlc"}:
        sys.exit(f"Error: BRIDGE_MODE ไม่รองรับ: {BRIDGE_MODE}")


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
    import pyperclip

    pyautogui.FAILSAFE = True

    if CLICK_XY_BEFORE_PASTE:
        x_str, y_str = CLICK_XY_BEFORE_PASTE.split(",", 1)
        pyautogui.click(int(x_str.strip()), int(y_str.strip()))
        time.sleep(HOTKEY_DELAY)

    if HOTKEY_BEFORE_PASTE:
        pyautogui.hotkey(*_parse_hotkey(HOTKEY_BEFORE_PASTE))
        time.sleep(HOTKEY_DELAY)

    # ใช้ clipboard + Ctrl+V เพื่อรองรับภาษาไทยครบทุกอักขระ
    pyperclip.copy(query)
    paste_key = "command" if sys.platform == "darwin" else "ctrl"
    pyautogui.hotkey(paste_key, "v")
    time.sleep(HOTKEY_DELAY)

    if HOTKEY_AFTER_PASTE:
        pyautogui.hotkey(*_parse_hotkey(HOTKEY_AFTER_PASTE))

    print(f"[HOTKEY] ส่งเข้าโปรแกรมแล้ว: {query}")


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


def main() -> None:
    validate_config()
    dispatcher = DISPATCHERS[BRIDGE_MODE]
    print(f"Karaoke Bridge เริ่มทำงาน | id={BRIDGE_ID} | mode={BRIDGE_MODE}")
    print("กด Ctrl+C เพื่อหยุดทำงาน\n")

    last_heartbeat = 0.0
    while True:
        try:
            now = time.time()
            if now - last_heartbeat >= 10:
                send_heartbeat()
                last_heartbeat = now

            pending = fetch_pending_songs()
            for song in pending:
                song_id = song["id"]
                query = song["query"]
                requested_by = song.get("requested_by") or ""
                try:
                    dispatcher(query, requested_by)
                    update_song_status(song_id, "sent")
                except Exception as exc:
                    print(f"[ERROR] ส่งเพลง '{query}' ไม่สำเร็จ: {exc}")
                    update_song_status(song_id, "error", str(exc))
        except KeyboardInterrupt:
            print("\nหยุดทำงานแล้ว")
            break
        except Exception as exc:
            print(f"[WARN] เกิดข้อผิดพลาดในการเชื่อมต่อ: {exc}")

        time.sleep(POLL_INTERVAL)


if __name__ == "__main__":
    main()
