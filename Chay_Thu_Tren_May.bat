@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================================================
echo   MO UNG DUNG SACH TINH HOA - DR XUAN HANH (CHAY TRUC TIEP TREN MAY)
echo ========================================================================
echo Dang khoi dong may chu cuc bo tai http://127.0.0.1:8092 ...
start "" "http://127.0.0.1:8092"
python -m http.server 8092 --bind 127.0.0.1
pause
