# Karaoke QR Remote + Desktop Bridge

ระบบส่งเพลงคาราโอเกะออนไลน์แบบ **ห้องเดียว** (สแกน QR ผ่านอินเทอร์เน็ตได้เลย) แล้วส่งคิวไปควบคุม **โปรแกรมคาราโอเกะแยก** บนเครื่อง PC อัตโนมัติ

```text
[มือถือแขก] สแกน QR ──► เว็บสั่งเพลง (web/)
                             │
                             ▼ (Supabase Realtime)
                    ┌────────┴────────┐
                    ▼                 ▼
            [หน้าแอดมิน /admin]   [Python Bridge (bridge/)]
            QR + จัดการคิว +      ดึงคิวไปพิมพ์/สั่งโปรแกรมแยก
            สถานะตัวกลาง           (Hotkey / File / VLC)
```

## โครงสร้างโปรเจกต์

- `web/` — เว็บ React + Vite (หน้าแขก `/` และหน้าแอดมิน `/admin` พร้อม QR Code)
- `bridge/` — สคริปต์ Python รันบนเครื่อง PC ที่เปิดโปรแกรมคาราโอเกะ
- `supabase/schema.sql` — ตารางฐานข้อมูล `songs_queue` และ `bridge_status`

## ขั้นตอนติดตั้งใช้งานจริง

### 1) ตั้งค่าฐานข้อมูล Supabase (ฟรี)
1. สร้างโปรเจกต์ใหม่บน [Supabase](https://supabase.com)
2. เปิด **SQL Editor** แล้วคัดลอกโค้ดจาก [`supabase/schema.sql`](supabase/schema.sql) ไปรัน
3. คัดลอก `Project URL`, `anon public key`, และ (แนะนำสำหรับ bridge) `service_role key`

### 2) รันเว็บ (`web/`)
```bash
cd web
cp .env.example .env
# ใส่ VITE_SUPABASE_URL และ VITE_SUPABASE_ANON_KEY ในไฟล์ .env
npm install
npm run dev
```
> ถ้ายังไม่ใส่ค่า Supabase ใน `.env` เว็บจะทำงานใน **Demo Mode** (เก็บคิวในเบราว์เซอร์เครื่องเดียว) ให้ทดสอบหน้าตาและการใช้งานได้ทันที

สำหรับใช้งานออนไลน์จริง ให้นำโฟลเดอร์ `web/` ไป Deploy บน **Vercel** หรือ **Netlify** แล้วตั้งค่า Environment Variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`)

### 3) รันตัวกลางบนเครื่อง PC ที่เปิดโปรแกรมคาราโอเกะ (`bridge/`)
ดูรายละเอียดการตั้งค่าแต่ละโหมดได้ที่ [`bridge/README.md`](bridge/README.md)

```bash
cd bridge
pip install -r requirements.txt
cp .env.example .env
# แก้ค่า SUPABASE_URL, SUPABASE_KEY และ BRIDGE_MODE
python bridge.py
```

## โหมดการทำงานของ Bridge

| `BRIDGE_MODE` | การทำงาน | เหมาะกับ |
|---|---|---|
| `print` | แสดงชื่อ/รหัสเพลงในหน้าต่าง Terminal อย่างเดียว | ทดสอบการเชื่อมต่อครั้งแรก |
| `hotkey` | คัดลอกข้อความ (รองรับภาษาไทย) → กดคีย์ลัดโฟกัส/ค้นหา → วาง → กด Enter | eXtreme Karaoke / โปรแกรมคาราโอเกะบน Windows |
| `file` | เขียนชื่อ/รหัสเพลงต่อท้ายไฟล์ `queue.txt` | โปรแกรม/สคริปต์อื่นที่อ่านไฟล์คิว |
| `vlc` | ส่งเพลงเข้า VLC ผ่าน HTTP Interface | เล่นไฟล์วิดีโอคาราโอเกะในเครื่องด้วย VLC |