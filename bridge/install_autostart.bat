@echo off
setlocal
cd /d "%~dp0"

:: Check Administrator privileges
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo.
  echo [!] กรุณาคลิกขวาที่ไฟล์ install_autostart.bat แล้วเลือก "Run as administrator"
  echo.
  pause
  exit /b 1
)

set "BRIDGE_DIR=%~dp0"
if "%BRIDGE_DIR:~-1%"=="\" set "BRIDGE_DIR=%BRIDGE_DIR:~0,-1%"

:: Find pyw.exe (silent background Python launcher) or fallback to py.exe / pythonw.exe
for /f "delims=" %%I in ('where pyw 2^>nul') do (
  set "PYW_EXE=%%I"
  goto :found_py
)
for /f "delims=" %%I in ('where pythonw 2^>nul') do (
  set "PYW_EXE=%%I"
  goto :found_py
)
for /f "delims=" %%I in ('where py 2^>nul') do (
  set "PYW_EXE=%%I"
  goto :found_py
)

echo [ERROR] ไม่พบ Python ในเครื่อง กรุณาติดตั้ง Python ก่อนครับ
pause
exit /b 1

:found_py
echo กำลังตั้งค่าให้ Karaoke Bridge ทำงานอัตโนมัติทุกครั้งที่เปิดเครื่อง...
schtasks /Create /TN "KaraokeBridgeAutoStart" /TR "\"%PYW_EXE%\" \"%BRIDGE_DIR%\bridge.py\"" /SC ONLOGON /RL HIGHEST /F

if %errorlevel% neq 0 (
  echo [ERROR] ตั้งค่าไม่สำเร็จ
  pause
  exit /b 1
)

echo กำลังเริ่มทำงาน Karaoke Bridge ทันที...
schtasks /Run /TN "KaraokeBridgeAutoStart"

echo.
echo ================================================================
echo  เสร็จเรียบร้อย!
echo  ต่อไปเปิดคอมขึ้นมา ระบบจะเชื่อมต่อกับเว็บให้อัตโนมัติทันที
echo  (ไม่ต้องพิมพ์คำสั่ง และไม่ต้องเปิดหน้าต่างดำทิ้งไว้)
echo  ดูบันทึกการทำงานได้ที่ไฟล์: %BRIDGE_DIR%\bridge.log
echo ================================================================
echo.
pause
