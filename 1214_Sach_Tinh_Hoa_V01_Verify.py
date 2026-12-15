#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
1214_Sach_Tinh_Hoa_V01_Verify.py
Kịch bản kiểm chuẩn CPU-only cho PWA "Trợ Lý Dịch & Nghe Sách Tinh Hoa — Dr Xuân Hạnh".
Hỗ trợ phím dừng khẩn cấp Ctrl + Shift + Q trên Windows.
"""

import json
import os
import re
import shutil
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKUP_DIR = ROOT.parent / "backups_sach_tinh_hoa" / "1214_Sach_Tinh_Hoa_V01"
STOP_EVENT = threading.Event()


def start_emergency_hotkey_watcher():
    """Giám sát tổ hợp Ctrl + Shift + Q trên Windows (CPU-only, không dùng GPU)."""
    if os.name != "nt":
        return
    try:
        import ctypes
        user32 = ctypes.windll.user32
        VK_CONTROL = 0x11
        VK_SHIFT = 0x10
        VK_Q = 0x51

        def watch():
            while not STOP_EVENT.is_set():
                ctrl = user32.GetAsyncKeyState(VK_CONTROL) & 0x8000
                shift = user32.GetAsyncKeyState(VK_SHIFT) & 0x8000
                q_key = user32.GetAsyncKeyState(VK_Q) & 0x8000
                if ctrl and shift and q_key:
                    print("\n[DỪNG KHẨN CẤP] Đã nhận tổ hợp Ctrl + Shift + Q. Dừng an toàn!")
                    STOP_EVENT.set()
                    os._exit(130)
                time.sleep(0.15)

        t = threading.Thread(target=watch, daemon=True)
        t.start()
    except Exception:
        pass


def verify():
    start_emergency_hotkey_watcher()
    print("=== CỔNG KIỂM CHỨNG CỤC BỘ (CPU-ONLY) — SÁCH TINH HOA DR XUÂN HẠNH ===")
    ok = True

    core_files = [
        "index.html",
        "styles.css",
        "app.js",
        "books-library.json",
        "manifest.json",
        "sw.js",
        ".nojekyll",
        "assets/icon.svg",
        "assets/icon-192.png",
        "assets/icon-512.png",
    ]

    total_bytes = 0
    for rel in core_files:
        p = ROOT / rel
        if not p.exists():
            print(f"[FAIL] Thiếu tệp bắt buộc: {rel}")
            ok = False
        else:
            sz = p.stat().st_size
            total_bytes += sz
            print(f"  - {rel:<22} {sz/1024:6.1f} KB")

    kb = total_bytes / 1024
    if kb < 300:
        print(f"[PASS] Dung lượng lõi PWA siêu nhẹ: {kb:.1f} KB (< 300 KB)")
    else:
        print(f"[FAIL] Dung lượng lõi vượt 300 KB: {kb:.1f} KB")
        ok = False

    # 1. Check UTF-8 & Zero API Key
    text_files = ["index.html", "styles.css", "app.js", "books-library.json", "manifest.json", "sw.js"]
    forbidden_patterns = [
        r'placeholder\s*=\s*["\'][^"\']*api[\s_-]*key',
        r'<input\b[^>]{0,240}api[\s_-]*key',
        r'nhập\s+api\s+key',
        r'thiếu\s+khóa\s+api',
        r'missing\s+api\s+key',
        r'openai_api_key',
        r'gemini_api_key',
    ]
    api_violation = False
    for rel in text_files:
        content = (ROOT / rel).read_text(encoding="utf-8")
        for pat in forbidden_patterns:
            if re.search(pat, content, re.IGNORECASE):
                print(f"[FAIL] Phát hiện chuỗi vi phạm Zero-API-Key trong {rel}: {pat}")
                api_violation = True
                ok = False
    if not api_violation:
        print("[PASS] Cam kết 100% Zero-API-Key: Không có ô nhập hay lỗi thiếu khóa API.")

    # 2. Check JSON validity & 12 curated books
    lib = json.loads((ROOT / "books-library.json").read_text(encoding="utf-8"))
    books = lib.get("books", [])
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))

    if len(books) == 12:
        all_tiers_ok = all(
            b.get("overview")
            and len(b.get("keyPoints", [])) >= 5
            and len(b.get("quotes", [])) >= 4
            and b.get("applications", {}).get("than")
            and b.get("applications", {}).get("tam")
            and b.get("applications", {}).get("tri")
            and len(b.get("paragraphs", [])) >= 4
            for b in books
        )
        if all_tiers_ok:
            print(f"[PASS] Kho books-library.json chuẩn UTF-8: đủ 12/12 sách tinh hoa với đủ 5 tầng nội dung.")
        else:
            print("[FAIL] Có cuốn sách thiếu tầng nội dung trong books-library.json")
            ok = False
    else:
        print(f"[FAIL] Số sách cài sẵn là {len(books)}, yêu cầu 12 cuốn.")
        ok = False

    if manifest.get("display") == "standalone" and len(manifest.get("icons", [])) >= 2:
        print("[PASS] PWA manifest.json & sw.js sẵn sàng cài biểu tượng ra màn hình chính.")
    else:
        print("[FAIL] manifest.json chưa đủ cấu hình PWA.")
        ok = False

    # 3. Create safe snapshot backup
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    for rel in core_files + ["Xuat_Ban_App_Sach_Tinh_Hoa.bat"]:
        src = ROOT / rel
        if src.exists():
            dst = BACKUP_DIR / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
    print(f"[PASS] Đã tạo bản sao lưu an toàn tại: {BACKUP_DIR}")

    STOP_EVENT.set()
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    verify()
