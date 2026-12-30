"""
Karaoke Song Catalog Sync Script
สแกนไฟล์เพลง / ฐานข้อมูลเพลง (Song.DBF / CSV / TXT / โฟลเดอร์ไฟล์เพลง) บน PC
แล้วอัปโหลด รหัสเพลง + ชื่อเพลง + ศิลปิน ขึ้นตาราง songs_catalog บน Supabase

วิธีใช้:
  py sync_songs.py "D:\\Karaoke"             # สแกนและอัปโหลดขึ้น Supabase
  py sync_songs.py "D:\\Karaoke" --dry-run   # ทดสอบดูตัวอย่าง 20 เพลงแรกโดยไม่อัปโหลด
  py sync_songs.py "D:\\Karaoke" --clear     # ล้างรายการเก่าก่อนอัปโหลดใหม่
"""

import argparse
import csv
import os
import re
import struct
import sys
from pathlib import Path

import requests
from dotenv import load_dotenv

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "")
DEFAULT_SONGS_DIR = os.getenv("KARAOKE_SONGS_DIR", "").strip()

SONG_EXTENSIONS = {
    ".mid", ".kar", ".emk", ".xmk",
    ".mp3", ".mp4", ".mkv", ".avi",
    ".dat", ".mpg", ".mpeg", ".vob",
}

HEADERS = {
    "apikey": SUPABASE_KEY,
    "Authorization": f"Bearer {SUPABASE_KEY}",
    "Content-Type": "application/json",
}

# Candidate column names used by Thai karaoke DBF/CSV files (eXtreme / Nick Karaoke)
CODE_FIELDS = {"CODE", "ID", "SONG_ID", "SONGID", "NO", "SONG_CODE", "KEY"}
TITLE_FIELDS = {"TITLE", "NAME", "SONG", "SONG_NAME", "SONGNAME", "TITLE_TH"}
ARTIST_FIELDS = {"ARTIST", "SINGER", "BAND", "AUTHOR", "ARTIST_NAME"}
TYPE_FIELDS = {"TYPE", "SUB_TYPE", "SUBTYPE", "FORMAT", "FILE_TYPE", "EXT"}


def decode_bytes(raw: bytes) -> str:
    raw = raw.rstrip(b"\x00 ")
    if not raw:
        return ""
    for enc in ("cp874", "utf-8", "tis-620", "latin-1"):
        try:
            return raw.decode(enc).strip()
        except UnicodeDecodeError:
            continue
    return raw.decode("cp874", errors="replace").strip()


def read_dbf(path: Path) -> list[dict]:
    """Pure-Python dBase III/IV reader (supports Thai cp874 without extra packages)."""
    songs = []
    with path.open("rb") as fh:
        header = fh.read(32)
        if len(header) < 32:
            return []
        num_records, header_len, record_len = struct.unpack("<IHH", header[4:12])
        if record_len <= 0:
            return []

        fields = []
        while fh.tell() < header_len - 1:
            desc = fh.read(32)
            if not desc or desc[0] == 0x0D:
                break
            name = desc[:11].split(b"\x00", 1)[0].decode("ascii", errors="ignore").upper()
            ftype = chr(desc[11])
            flen = desc[16]
            fields.append((name, ftype, flen))

        field_names = [f[0] for f in fields]
        code_col = next((c for c in field_names if c in CODE_FIELDS), None)
        title_col = next((c for c in field_names if c in TITLE_FIELDS), None)
        artist_col = next((c for c in field_names if c in ARTIST_FIELDS), None)
        type_col = next((c for c in field_names if c in TYPE_FIELDS), None)

        if not (code_col and title_col):
            print(f"[SKIP DBF] {path.name}: ไม่พบคอลัมน์ CODE/TITLE (พบ: {', '.join(field_names)})")
            return []

        fh.seek(header_len)
        for _ in range(num_records):
            rec = fh.read(record_len)
            if len(rec) < record_len:
                break
            if rec[0:1] == b"*":  # deleted record
                continue

            pos = 1
            row = {}
            for name, _ftype, flen in fields:
                row[name] = decode_bytes(rec[pos : pos + flen])
                pos += flen

            code = row.get(code_col, "").strip()
            title = row.get(title_col, "").strip()
            artist = row.get(artist_col, "").strip() if artist_col else ""
            source = row.get(type_col, "").strip() if type_col else path.stem
            if code and title:
                songs.append({
                    "code": code,
                    "title": title,
                    "artist": artist,
                    "source": source[:32],
                })
    return songs


def read_text_list(path: Path) -> list[dict]:
    """Read CSV / TSV / pipe-delimited song list."""
    raw = path.read_bytes()
    text = None
    for enc in ("utf-8-sig", "cp874", "tis-620"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        text = raw.decode("utf-8", errors="replace")

    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        return []

    sample = lines[0]
    delim = "\t" if "\t" in sample else ("|" if "|" in sample else ",")
    reader = csv.reader(lines, delimiter=delim)
    rows = list(reader)
    if not rows:
        return []

    first_upper = [c.strip().upper() for c in rows[0]]
    has_header = any(c in (CODE_FIELDS | TITLE_FIELDS) for c in first_upper)
    songs = []

    if has_header:
        code_idx = next((i for i, c in enumerate(first_upper) if c in CODE_FIELDS), 0)
        title_idx = next((i for i, c in enumerate(first_upper) if c in TITLE_FIELDS), 1)
        artist_idx = next((i for i, c in enumerate(first_upper) if c in ARTIST_FIELDS), None)
        data_rows = rows[1:]
    else:
        code_idx, title_idx = 0, 1
        artist_idx = 2 if len(rows[0]) >= 3 else None
        data_rows = rows

    for r in data_rows:
        if len(r) <= max(code_idx, title_idx):
            continue
        code = r[code_idx].strip()
        title = r[title_idx].strip()
        artist = r[artist_idx].strip() if (artist_idx is not None and len(r) > artist_idx) else ""
        if code and title:
            songs.append({
                "code": code,
                "title": title,
                "artist": artist,
                "source": path.suffix.lstrip(".").upper(),
            })
    return songs


def scan_media_files(root: Path) -> list[dict]:
    """Fallback: scan actual karaoke media files in folder tree."""
    songs = []
    for file_path in root.rglob("*"):
        if not file_path.is_file():
            continue
        ext = file_path.suffix.lower()
        if ext not in SONG_EXTENSIONS:
            continue

        stem = file_path.stem.strip()
        code = ""
        title = stem
        artist = ""

        # Patterns like: "00123 - ชื่อเพลง - ศิลปิน" or "00123 ชื่อเพลง"
        parts = [p.strip() for p in re.split(r"\s+-\s+", stem) if p.strip()]
        if len(parts) >= 3:
            code, title, artist = parts[0], parts[1], parts[2]
        elif len(parts) == 2:
            if re.match(r"^[A-Za-z0-9]{2,12}$", parts[0]):
                code, title = parts[0], parts[1]
            else:
                code, title, artist = stem, parts[0], parts[1]
        else:
            code = stem

        if code and title:
            songs.append({
                "code": code[:120],
                "title": title[:200],
                "artist": artist[:150],
                "source": ext.lstrip(".").upper(),
            })
    return songs


def read_lyr_file(path: Path) -> dict | None:
    """Read NCN karaoke .lyr file (Line 1=Title, Line 2=Artist in cp874)."""
    try:
        raw = path.read_bytes()
    except OSError:
        return None
    text = decode_bytes(raw)
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not lines:
        return None
    code = path.stem.strip()
    title = lines[0][:200]
    artist = lines[1][:150] if len(lines) >= 2 else ""
    if not code or not title:
        return None
    return {
        "code": code[:120],
        "title": title,
        "artist": artist,
        "source": "NCN",
    }


def scan_lyr_files(root: Path) -> list[dict]:
    """Scan NCN .lyr files in root (or sibling Lyrics folder if pointed at Song/)."""
    search_roots = [root]
    # If user pointed at ...\NCN\Song\..., check sibling Lyrics folder automatically
    for parent in (root, root.parent, root.parent.parent):
        cand = parent / "Lyrics"
        if cand.is_dir() and cand not in search_roots:
            search_roots.append(cand)
        cand2 = parent / "LYRICS"
        if cand2.is_dir() and cand2 not in search_roots:
            search_roots.append(cand2)

    songs = []
    seen = set()
    for sr in search_roots:
        for lyr in list(sr.rglob("*.lyr")) + list(sr.rglob("*.LYR")):
            key = str(lyr).lower()
            if key in seen:
                continue
            seen.add(key)
            item = read_lyr_file(lyr)
            if item:
                songs.append(item)
    return songs


def collect_songs(target: Path) -> list[dict]:
    songs_by_code: dict[str, dict] = {}

    def add_all(items: list[dict]) -> None:
        for item in items:
            code = item["code"].strip()
            if code and code not in songs_by_code:
                songs_by_code[code] = item

    if target.is_file():
        suffix = target.suffix.lower()
        if suffix == ".dbf":
            print(f"[READ DBF] {target}")
            add_all(read_dbf(target))
        elif suffix in {".csv", ".tsv", ".txt"}:
            print(f"[READ TEXT] {target}")
            add_all(read_text_list(target))
        elif suffix == ".lyr":
            item = read_lyr_file(target)
            if item:
                add_all([item])
        return list(songs_by_code.values())

    # 1. Prefer master DBF song databases (eXtreme / Nick Karaoke)
    dbf_files = sorted(target.rglob("*.dbf")) + sorted(target.rglob("*.DBF"))
    seen_dbf = set()
    for dbf in dbf_files:
        key = str(dbf).lower()
        if key in seen_dbf:
            continue
        seen_dbf.add(key)
        if any(k in dbf.name.lower() for k in ("song", "list", "data", "midi", "ncn", "emk", "xmk")):
            print(f"[READ DBF] {dbf}")
            add_all(read_dbf(dbf))

    if songs_by_code:
        return list(songs_by_code.values())

    # 2. Try NCN .lyr lyrics files (contains Thai title on line 1, artist on line 2)
    print(f"[SCAN LYR] กำลังค้นหาไฟล์ .lyr ใน {target} ...")
    add_all(scan_lyr_files(target))
    if songs_by_code:
        return list(songs_by_code.values())

    # 3. Try CSV/TXT list files
    for pattern in ("*.csv", "*.tsv", "*.txt"):
        for txt in sorted(target.rglob(pattern)):
            if any(k in txt.name.lower() for k in ("song", "list", "karaoke")):
                print(f"[READ TEXT] {txt}")
                add_all(read_text_list(txt))

    if songs_by_code:
        return list(songs_by_code.values())

    # 4. Fallback to scanning actual song files
    print(f"[SCAN FILES] กำลังสแกนไฟล์เพลงใน {target} ...")
    add_all(scan_media_files(target))
    return list(songs_by_code.values())


def _sanitize_text(s: str) -> str:
    # PostgreSQL text columns reject NUL (\x00) bytes -> causes HTTP 400 Bad Request
    s = s.replace("\x00", "")
    return "".join(ch for ch in s if ch in ("\n", "\t") or ord(ch) >= 32)


def extract_lyrics_from_lyr(path: Path) -> dict | None:
    """Extract song lyrics body (lines 5+) from an NCN .lyr file."""
    try:
        raw = path.read_bytes()
    except OSError:
        return None
    text = _sanitize_text(decode_bytes(raw))
    raw_lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    # Standard NCN .lyr: line 1=Title, 2=Artist, 3=Key, 4=blank, 5+=Lyrics
    body_lines = raw_lines[4:] if len(raw_lines) > 4 else raw_lines[2:]
    cleaned = [ln.rstrip() for ln in body_lines]
    # Trim leading/trailing empty lines
    while cleaned and not cleaned[0].strip():
        cleaned.pop(0)
    while cleaned and not cleaned[-1].strip():
        cleaned.pop()
    lyrics = "\n".join(cleaned).strip()
    code = _sanitize_text(path.stem).strip()
    if not code or not lyrics:
        return None
    return {"code": code[:120], "lyrics": lyrics[:12000]}


def collect_lyrics(target: Path) -> list[dict]:
    """Scan all NCN .lyr files to collect full lyrics by song code."""
    if target.is_file():
        item = extract_lyrics_from_lyr(target)
        return [item] if item else []

    search_roots = [target]
    for parent in (target, target.parent, target.parent.parent):
        for name in ("Lyrics", "LYRICS"):
            cand = parent / name
            if cand.is_dir() and cand not in search_roots:
                search_roots.append(cand)

    by_code: dict[str, dict] = {}
    seen = set()
    for sr in search_roots:
        for lyr in list(sr.rglob("*.lyr")) + list(sr.rglob("*.LYR")):
            key = str(lyr).lower()
            if key in seen:
                continue
            seen.add(key)
            item = extract_lyrics_from_lyr(lyr)
            if item and item["code"] not in by_code:
                by_code[item["code"]] = item
    return list(by_code.values())


def clear_catalog() -> None:
    resp = requests.delete(
        f"{SUPABASE_URL}/rest/v1/songs_catalog",
        headers=HEADERS,
        params={"code": "neq.__never__"},
        timeout=30,
    )
    resp.raise_for_status()
    print("[CLEAR] ล้างรายชื่อเพลงเก่าเรียบร้อยแล้ว")


def clear_lyrics() -> None:
    resp = requests.delete(
        f"{SUPABASE_URL}/rest/v1/song_lyrics",
        headers=HEADERS,
        params={"code": "neq.__never__"},
        timeout=30,
    )
    resp.raise_for_status()
    print("[CLEAR] ล้างเนื้อเพลงเก่าเรียบร้อยแล้ว")


def upload_songs(songs: list[dict], batch_size: int = 500) -> None:
    headers = {**HEADERS, "Prefer": "resolution=merge-duplicates,return=minimal"}
    total = len(songs)
    for i in range(0, total, batch_size):
        chunk = songs[i : i + batch_size]
        resp = requests.post(
            f"{SUPABASE_URL}/rest/v1/songs_catalog",
            headers=headers,
            json=chunk,
            timeout=60,
        )
        resp.raise_for_status()
        done = min(i + batch_size, total)
        print(f"[UPLOAD SONGS] {done}/{total} เพลง ({done * 100 // total}%)")


def upload_lyrics(rows: list[dict], batch_size: int = 200, skip: int = 0) -> None:
    headers = {**HEADERS, "Prefer": "resolution=merge-duplicates,return=minimal"}
    total = len(rows)
    start_idx = max(0, min(skip, total))
    if start_idx > 0:
        print(f"[RESUME] ข้าม {start_idx} เพลงแรก เริ่มอัปโหลดต่อจากลำดับที่ {start_idx + 1}")

    skipped_bad = 0
    for i in range(start_idx, total, batch_size):
        chunk = rows[i : i + batch_size]
        resp = requests.post(
            f"{SUPABASE_URL}/rest/v1/song_lyrics",
            headers=headers,
            json=chunk,
            timeout=60,
        )
        if not resp.ok:
            # Fallback: upload in tiny sub-batches/items so one bad file doesn't stop everything
            print(f"[WARN] ชุดที่ {i}-{i + len(chunk)} มีปัญหา ({resp.status_code}) กำลังข้ามเฉพาะไฟล์ที่เสีย...")
            for item in chunk:
                r2 = requests.post(
                    f"{SUPABASE_URL}/rest/v1/song_lyrics",
                    headers=headers,
                    json=[item],
                    timeout=30,
                )
                if not r2.ok:
                    skipped_bad += 1
                    print(f"  [SKIP BAD] code={item.get('code')} ({r2.status_code})")
        done = min(i + batch_size, total)
        print(f"[UPLOAD LYRICS] {done}/{total} เพลง ({done * 100 // total}%)")

    if skipped_bad:
        print(f"[INFO] ข้ามไฟล์เนื้อเพลงที่เสียหายทั้งหมด {skipped_bad} ไฟล์")


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync karaoke song list and lyrics to Supabase")
    parser.add_argument("path", nargs="?", default=DEFAULT_SONGS_DIR, help="โฟลเดอร์คาราโอเกะ หรือไฟล์ Song.DBF / CSV / TXT")
    parser.add_argument("--dry-run", action="store_true", help="ทดสอบสแกนอย่างเดียว ไม่อัปโหลด")
    parser.add_argument("--clear", action="store_true", help="ล้างข้อมูลเก่าบน Supabase ก่อนอัปโหลดใหม่")
    parser.add_argument("--with-lyrics", action="store_true", help="อัปโหลดเนื้อเพลงจากไฟล์ .lyr ขึ้นไปด้วย")
    parser.add_argument("--lyrics-only", action="store_true", help="อัปโหลดเฉพาะเนื้อเพลงจากไฟล์ .lyr (ไม่แก้รายชื่อเพลง)")
    parser.add_argument("--skip", type=int, default=0, help="ข้ามจำนวนเพลงแรกตอนอัปโหลดเนื้อเพลง (สำหรับทำต่อจากที่ค้าง)")
    args = parser.parse_args()

    if not args.path:
        sys.exit('Error: กรุณาระบุโฟลเดอร์เพลง เช่น: py sync_songs.py "D:\\Karaoke"')

    target = Path(args.path)
    if not target.exists():
        sys.exit(f"Error: ไม่พบไฟล์หรือโฟลเดอร์: {target}")

    if not args.lyrics_only:
        songs = collect_songs(target)
        print(f"\nพบรายชื่อเพลงทั้งหมด {len(songs)} เพลง")
        if not songs:
            sys.exit("ไม่พบรายชื่อเพลงในตำแหน่งที่ระบุ ลองระบุไปที่โฟลเดอร์หลักคาราโอเกะหรือไฟล์ Song.DBF")

        print("\nตัวอย่าง 15 เพลงแรก:")
        for s in songs[:15]:
            artist_txt = f" - {s['artist']}" if s["artist"] else ""
            print(f"  [{s['code']}] {s['title']}{artist_txt} ({s['source']})")

        if not args.dry_run:
            if not SUPABASE_URL or not SUPABASE_KEY:
                sys.exit("Error: กรุณาตั้งค่า SUPABASE_URL และ SUPABASE_KEY ใน bridge/.env")
            if args.clear:
                clear_catalog()
            print()
            upload_songs(songs)

    if args.lyrics_only or args.with_lyrics:
        print(f"\n[SCAN LYRICS] กำลังสแกนไฟล์เนื้อเพลง (.lyr) ใน {target} ...")
        lyrics_rows = collect_lyrics(target)
        print(f"พบเนื้อเพลงทั้งหมด {len(lyrics_rows)} เพลง")
        if lyrics_rows:
            sample = lyrics_rows[0]
            first_line = sample["lyrics"].splitlines()[0] if sample["lyrics"] else ""
            print(f"  ตัวอย่าง: [{sample['code']}] {first_line[:60]}...")
        if not args.dry_run and lyrics_rows:
            if not SUPABASE_URL or not SUPABASE_KEY:
                sys.exit("Error: กรุณาตั้งค่า SUPABASE_URL และ SUPABASE_KEY ใน bridge/.env")
            if args.clear:
                clear_lyrics()
            print()
            upload_lyrics(lyrics_rows, skip=args.skip)

    if args.dry_run:
        print("\n[DRY RUN] จบการทดสอบ (ยังไม่ได้อัปโหลดขึ้น Supabase)")
    else:
        print("\nอัปโหลดเสร็จเรียบร้อย!")


if __name__ == "__main__":
    main()
