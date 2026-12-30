# คู่มือตั้งค่า Karaoke Bridge (ตัวกลางบน PC)

สคริปต์นี้รันบนเครื่องคอมพิวเตอร์ที่เปิดโปรแกรมคาราโอเกะ คอยดึงคิวจาก Supabase แบบออนไลน์แล้วส่งเข้าโปรแกรมแยกอัตโนมัติ

## 1. ติดตั้ง
ต้องมี Python 3.10+ บนเครื่อง

```bash
cd bridge
pip install -r requirements.txt
copy .env.example .env   # บน Windows (macOS/Linux ใช้ cp)
```

เปิดไฟล์ `.env` แล้วใส่ค่า `SUPABASE_URL` และ `SUPABASE_KEY` จากโปรเจกต์ Supabase ของคุณ

## 2. ทดสอบก่อน (แนะนำ)
ตั้ง `BRIDGE_MODE=print` แล้วรัน:
```bash
python bridge.py
```
ลองสแกน QR / กดส่งเพลงบนเว็บ ถ้าขึ้น `[TEST PRINT] -> ชื่อเพลง` แสดงว่าเชื่อมต่อสำเร็จแล้ว

## 3. ตั้งค่าให้คุมโปรแกรมคาราโอเกะจริง

### โหมด `hotkey` (สำหรับ eXtreme Karaoke หรือโปรแกรมบน Windows ที่รับการพิมพ์ชื่อ/รหัสเพลง)
1. เปิดโปรแกรมคาราโอเกะทิ้งไว้ให้อยู่หน้าหลัก
2. ตั้งค่าใน `.env`:
   - `BRIDGE_MODE=hotkey`
   - `CLICK_XY_BEFORE_PASTE=` (ถ้าต้องคลิกช่องค้นหาก่อน เช่น `640,950`)
   - `HOTKEY_BEFORE_PASTE=` (ถ้ามีคีย์ลัดเปิดช่องค้นหา เช่น `f3` หรือ `ctrl+f`)
   - `HOTKEY_AFTER_PASTE=enter`
3. โปรแกรมจะคัดลอกข้อความลงคลิปบอร์ดแล้วกด `Ctrl+V` เพื่อรองรับภาษาไทยครบทุกตัวอักษร

> ทิป: ถ้าเผลอให้ตัวกลางพิมพ์พลาด สามารถเลื่อนเมาส์ไปที่มุมซ้ายบนสุดของหน้าจอ (`pyautogui.FAILSAFE = True`) เพื่อหยุดทันที

### โหมด `file`
ตั้ง `BRIDGE_MODE=file` และกำหนด `QUEUE_FILE_PATH=queue.txt` เพื่อนำรายชื่อ/รหัสเพลงไปต่อยอดกับ AutoHotkey หรือโปรแกรมอื่นที่อ่านไฟล์

### โหมด `vlc`
เปิด HTTP Interface ใน VLC พร้อมตั้งรหัสผ่าน แล้วตั้ง:
- `BRIDGE_MODE=vlc`
- `VLC_HTTP_URL=http://127.0.0.1:8080`
- `VLC_HTTP_PASSWORD=รหัสที่ตั้งไว้`
