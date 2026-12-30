@echo off
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo.
  echo [!] กรุณาคลิกขวาที่ไฟล์ uninstall_autostart.bat แล้วเลือก "Run as administrator"
  echo.
  pause
  exit /b 1
)

schtasks /End /TN "KaraokeBridgeAutoStart" >nul 2>&1
schtasks /Delete /TN "KaraokeBridgeAutoStart" /F
echo.
echo ยกเลิกการเปิด Karaoke Bridge อัตโนมัติเรียบร้อยแล้ว
echo.
pause
