# Karaoke QR Remote + Desktop Bridge

ระบบขอเพลงคาราโอเกะออนไลน์แบบ **ห้องเดียว** (สแกน QR ผ่านอินเทอร์เน็ตได้เลย) เชื่อมต่อแบบเรียลไทม์ผ่าน Supabase เพื่อส่งคิวไปควบคุม **โปรแกรมคาราโอเกะแยกบน PC** (เช่น eXtreme Karaoke / Nick Karaoke / VLC) โดยอัตโนมัติ

- **หน้าขอเพลง (แขก):** https://karaoke-chi-one.vercel.app
- **หน้าจัดการ / QR Code (รหัสผ่านเริ่มต้น `1234`):** https://karaoke-chi-one.vercel.app/#/admin
- **คู่มือติดตั้งบนเครื่องใหม่ (ไฟล์ PDF พร้อมพิมพ์):** [`docs/karaoke-pc-setup-guide.pdf`](docs/karaoke-pc-setup-guide.pdf)

```text
[มือถือแขก / PWA] สแกน QR ──► เว็บขอเพลง (web/ บน Vercel)
                                   │
                                   ▼ (Supabase Realtime + RPC)
                      ┌────────────┴────────────┐
                      ▼                         ▼
             [หน้าจัดการ #/admin]        [Python Bridge (bridge/)]
             QR · คิว · ประวัติ ·        ดึงคิวพิมพ์รหัสเข้าโปรแกรม
             เพลงฮิต · สถานะตัวกลาง        อ่านเวลา .mid · ข้ามเพลง (End)
```

---

## ฟีเจอร์หลัก

### ฝั่งเว็บ (`web/`)
- **ค้นหาเพลงจากคลังจริง (รองรับ 200,000+ เพลง):** ใช้ PostgreSQL `pg_trgm` + RPC `search_songs_catalog` เรียงชื่อเพลงที่ตรงและสั้นที่สุดขึ้นก่อน พร้อมรองรับการพิมพ์ **`ชื่อเพลง เว้นวรรค ศิลปิน`** (เช่น `ฟ้า tattoo`, `ใจสั่งมา เสก`)
- **แถบกำลังเล่นตอนนี้ (Now Playing):** แสดงชื่อเพลง, `#รหัสเพลง`, ศิลปิน, ผู้ขอ, เพลงถัดไป, แถบความคืบหน้าและเวลาที่เหลือ พร้อมปุ่ม **ข้ามเพลง** (สั่งกดปุ่มข้ามใน eXtreme Karaoke ทันที) และเลื่อนเพลงถัดไปอัตโนมัติเมื่อจบเพลง
- **ปุ่มดูเนื้อเพลง (`เนื้อเพลง`):** กดดูเนื้อเพลงได้จากทุกหน้า (กำลังเล่น, คิว, ประวัติ, ค้นหา, เพลงแนะนำ) ปรับขนาดตัวอักษร `A-` / `A+` ได้ และแอดมินเพิ่ม/แก้ไขเนื้อเพลงได้จากหน้าเว็บโดยตรง
- **เพลงแนะนำ & สถิติเพลงฮิต:** เก็บสถิติเพลงที่ขอกันบ่อยใน `song_stats` เพื่อแสดงในหน้าขอเพลงและจัดการในหน้าแอดมิน
- **ประวัติเพลงที่เล่นแล้ว & ล้างอัตโนมัติ 24 ชม.:** ดูย้อนหลังและกด **ขออีก** ได้ โดยระบบจะล้างคิวและประวัติอัตโนมัติเมื่อครบ 24 ชั่วโมงนับจากเพลงแรก (สถิติเพลงฮิตยังคงอยู่)
- **ล็อกหน้าจัดการด้วย PIN (`1234`):** ป้องกันแขกเข้าหน้าจัดการคิว/สถิติ
- **พร้อมใช้บนมือถือ (PWA):** ล็อกหน้าจอไม่ให้ซูมเข้าออกหรือเลื่อนขยับ, เพิ่มลงหน้าจอโฮมได้ทั้ง iOS และ Android, และอัปเดตหน้าเว็บอัตโนมัติเมื่อมีการ Deploy เวอร์ชันใหม่ (`version.json`)

### ฝั่ง PC (`bridge/`)
- **`bridge.py`:**
  - ส่งเพลงเข้าโปรแกรมคาราโอเกะผ่าน Windows `SendInput` (Unicode) พร้อมสลับหน้าต่างอัตโนมัติ (`WINDOW_TITLE_CONTAINS`) และสลับภาษาคีย์บอร์ดไทยอัตโนมัติ
  - รองรับ 4 โหมด: `hotkey` (แนะนำสำหรับ eXtreme / Nick Karaoke), `print` (ทดสอบ), `file` (`queue.txt`), `vlc` (VLC HTTP API)
  - อ่านความยาวเพลงจริงจากไฟล์ `.mid` ใน `KARAOKE_SONGS_DIR` เพื่อคำนวณเวลาและเลื่อนเพลงถัดไปอัตโนมัติ
  - รับคำสั่งข้ามเพลงจากหน้าเว็บแล้วกดคีย์ลัด (`HOTKEY_SKIP_SONG=end`) ในโปรแกรมคาราโอเกะทันที
- **`sync_songs.py`:**
  - สแกนรายชื่อเพลงและรหัสจาก `SONG.DBF`, ไฟล์ `.lyr` (NCN), `.csv`/`.txt`, หรือไฟล์เพลงจริง ขึ้นตาราง `songs_catalog`
  - สแกนเนื้อเพลงจากไฟล์ `.lyr` ขึ้นตาราง `song_lyrics` พร้อมระบบล้างอักขระเสีย (`\x00`) และ `--skip` สำหรับทำต่อจากจุดที่ค้าง

---

## โครงสร้างโปรเจกต์

| โฟลเดอร์ / ไฟล์ | รายละเอียด |
|---|---|
| `web/` | เว็บ React + Vite + PWA (`src/App.jsx`, `src/lib/queueApi.js`, `public/manifest.webmanifest`, `public/sw.js`) |
| `bridge/bridge.py` | ตัวกลางบน PC รับคิวจาก Supabase ส่งเข้าโปรแกรมคาราโอเกะ |
| `bridge/sync_songs.py` | สคริปต์สแกนรายชื่อเพลงและเนื้อเพลงจาก PC ขึ้น Supabase |
| `bridge/.env.example` | ตัวอย่างไฟล์ตั้งค่าของตัวกลาง |
| `supabase/schema.sql` | โครงสร้างตาราง (`songs_queue`, `songs_catalog`, `song_lyrics`, `song_stats`, `bridge_status`), RLS, Realtime และ RPC |
| `docs/karaoke-pc-setup-guide.pdf` | คู่มือติดตั้งบนเครื่อง Windows ใหม่และวิธีเปลี่ยนคลังเพลง (PDF) |

---

## วิธีติดตั้งและใช้งาน

### 1. ตั้งค่าฐานข้อมูล Supabase
1. เปิด Supabase Dashboard → **SQL Editor**
2. รันสคริปต์ทั้งหมดใน [`supabase/schema.sql`](supabase/schema.sql)

### 2. รันหรือ Deploy เว็บ (`web/`)
```bash
cd web
cp .env.example .env
# ใส่ VITE_SUPABASE_URL และ VITE_SUPABASE_ANON_KEY
npm install
npm run dev
```
สำหรับขึ้นออนไลน์ ให้ตั้งค่า Vercel Project Root Directory เป็น `web` พร้อมใส่ `VITE_SUPABASE_URL` และ `VITE_SUPABASE_ANON_KEY`

### 3. ติดตั้งและรันตัวกลางบน PC (`bridge/`)
1. ติดตั้ง Python 3.12+ (อย่าลืมติ๊ก `Add python.exe to PATH`)
2. ติดตั้งแพ็กเกจและสร้างไฟล์ `.env`:
   ```powershell
   cd D:\bridge
   py -m pip install -r requirements.txt
   copy .env.example .env
   notepad .env
   ```
3. ตั้งค่าหลักใน `.env`:
   ```env
   SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
   SUPABASE_KEY=YOUR_SUPABASE_ANON_KEY
   BRIDGE_MODE=hotkey
   HOTKEY_INPUT_METHOD=type
   WINDOW_TITLE_CONTAINS=Karaoke
   HOTKEY_AFTER_PASTE=enter
   HOTKEY_SKIP_SONG=end
   KARAOKE_SONGS_DIR=D:\ตำแหน่งโฟลเดอร์หลักคาราโอเกะ
   ```
4. เปิด **PowerShell แบบ Run as administrator** แล้วรัน:
   ```powershell
   cd D:\bridge
   py bridge.py
   ```

### 4. ซิงก์รายชื่อเพลงและเนื้อเพลงขึ้นเว็บ
```powershell
# ทดสอบสแกนดูก่อน (ไม่อัปโหลด)
py sync_songs.py "D:\ตำแหน่งโฟลเดอร์หลักคาราโอเกะ" --dry-run

# ลบรายชื่อเพลงเก่าทั้งหมด แล้วอัปโหลดของเครื่องนี้แทน
py sync_songs.py "D:\ตำแหน่งโฟลเดอร์หลักคาราโอเกะ" --clear

# อัปโหลดเฉพาะเนื้อเพลงจากไฟล์ .lyr (เพิ่ม --skip N เพื่อทำต่อจากลำดับที่ N)
py sync_songs.py "D:\ตำแหน่งโฟลเดอร์หลักคาราโอเกะ" --lyrics-only
```

---

## การแก้ปัญหาที่พบบ่อย
- **โปรแกรมคาราโอเกะเป็นภาษาต่างดาว:** กด `Win + R` → พิมพ์ `intl.cpl` → แท็บ **Administrative** → **Change system locale...** → เลือก `Thai (Thailand)` และเอาติ๊ก `Beta: Use Unicode UTF-8...` ออก → รีสตาร์ทเครื่อง 1 ครั้ง
- **ส่งเพลงแล้วโปรแกรมเงียบ:** เปิด PowerShell แบบ **Run as administrator** ก่อนรัน `py bridge.py`
- **หยุดตัวกลางฉุกเฉิน:** เลื่อนเมาส์ไปที่ **มุมซ้ายบนสุดของหน้าจอ** หรือกด `Ctrl + C` ในหน้าต่าง PowerShell