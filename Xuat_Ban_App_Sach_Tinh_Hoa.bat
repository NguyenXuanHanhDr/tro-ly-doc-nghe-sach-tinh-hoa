@echo off
chcp 65001 >nul
setlocal EnableExtensions

echo ========================================================================
echo   XUAT BAN UNG DUNG: TRO LY DICH & NGHE SACH TINH HOA - DR XUAN HANH
echo   Tai khoan GitHub: NguyenXuanHanhDr
echo   Kho luu tru:      NguyenXuanHanhDr/tro-ly-doc-nghe-sach-tinh-hoa
echo ========================================================================
echo.

cd /d "%~dp0"

where git >nul 2>&1
if errorlevel 1 (
  echo [LOI] Khong tim thay Git. Vui long cai dat Git for Windows truoc khi chay.
  pause
  exit /b 1
)

where gh >nul 2>&1
if errorlevel 1 (
  echo [LOI] Khong tim thay GitHub CLI (gh). Vui long cai dat gh CLI.
  pause
  exit /b 1
)

echo [1/5] Kiem tra trang thai dang nhap GitHub CLI...
gh auth status >nul 2>&1
if errorlevel 1 (
  echo [DUNG AN TOAN] GitHub CLI chua dang nhap. Vui long chay 'gh auth login' bang tai khoan NguyenXuanHanhDr roi thu lai.
  pause
  exit /b 1
)

echo [2/5] Chuan bi nhanh git main...
if not exist ".git" (
  git init -b main
) else (
  git checkout -B main
)

git add index.html styles.css app.js books-library.json manifest.json sw.js .nojekyll .gitignore assets/ Xuat_Ban_App_Sach_Tinh_Hoa.bat 1214_Sach_Tinh_Hoa_V01_Verify.py AGENTS.md
git diff --cached --quiet
if errorlevel 1 (
  git commit -m "Cap nhat Tro Ly Dich va Nghe Sach Tinh Hoa - Dr Xuan Hanh"
) else (
  echo Khong co thay doi moi can commit.
)

echo [3/5] Kiem tra / tao kho cong khai NguyenXuanHanhDr/tro-ly-doc-nghe-sach-tinh-hoa...
gh repo view NguyenXuanHanhDr/tro-ly-doc-nghe-sach-tinh-hoa >nul 2>&1
if errorlevel 1 (
  gh repo create NguyenXuanHanhDr/tro-ly-doc-nghe-sach-tinh-hoa --public --description "Tro Ly Dich, Tom Tat va Nghe Sach Tinh Hoa (Zero-API-Key PWA) - Dr Xuan Hanh" --source=. --remote=origin --push
) else (
  git remote get-url origin >nul 2>&1
  if errorlevel 1 (
    git remote add origin https://github.com/NguyenXuanHanhDr/tro-ly-doc-nghe-sach-tinh-hoa.git
  )
  git push -u origin main
)

echo [4/5] Kich hoat GitHub Pages tren nhanh main (thu muc goc /)...
gh api -X POST "repos/NguyenXuanHanhDr/tro-ly-doc-nghe-sach-tinh-hoa/pages" -f "source[branch]=main" -f "source[path]=/" >nul 2>&1
if errorlevel 1 (
  gh api -X PUT "repos/NguyenXuanHanhDr/tro-ly-doc-nghe-sach-tinh-hoa/pages" -f "source[branch]=main" -f "source[path]=/" >nul 2>&1
)

echo [5/5] Hoan tat xuat ban!
echo.
echo ========================================================================
echo   LINK CHIA SE CHINH THUC CHO BAN BE & DONG DOI:
echo   https://nguyenxuanhanhdr.github.io/tro-ly-doc-nghe-sach-tinh-hoa/
echo ========================================================================
echo.
pause
