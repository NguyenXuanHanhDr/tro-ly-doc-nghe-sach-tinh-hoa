# AGENTS.md — Trợ Lý Dịch & Nghe Sách Tinh Hoa (Dr Xuân Hạnh)

Tài liệu đúc kết kiến trúc PWA không khóa API, bài học kỹ thuật thực chiến về OCR/TTS tiếng Việt đa thiết bị, tối ưu mạng 4G và quy trình nâng cấp an toàn cho dự án `tro-ly-sach-tinh-hoa-dr-xuan-hanh`.

---

## 1. Cấu trúc Dự án Độc lập & Bản sao lưu

```text
E:\DuAn_GitHub\tro-ly-sach-tinh-hoa-dr-xuan-hanh\
├── index.html                        # Giao diện chính Mobile-First (3 nền đọc, 4 cỡ chữ, 5 cổng nhập liệu, 5 thẻ nội dung)
├── styles.css                        # Hệ thống giao diện thân thiện thị lực 40–80 tuổi (Giấy sách / Sáng / Ban đêm)
├── app.js                            # Động cơ Zero-API-Key: Tìm sách, OCR, URL, PDF/EPUB/DOCX/TXT, Dịch & TTS đa tầng
├── books-library.json                # 12 cuốn sách tinh hoa cài sẵn (đủ 5 tầng nội dung & trích đoạn song ngữ)
├── manifest.json                     # Cấu hình PWA cài biểu tượng ra màn hình chính iPhone / Android / Windows
├── sw.js                             # Service Worker (Network-First 1.2s + Cache fallback & Cache-First cho icon)
├── .nojekyll                         # Cờ GitHub Pages phục vụ trực tiếp tài nguyên tĩnh
├── .gitignore                        # Loại trừ thư mục sao lưu/tạm khỏi kho GitHub công khai
├── Xuat_Ban_App_Sach_Tinh_Hoa.bat    # Kịch bản 1 chạm đẩy mã lên GitHub Pages (NguyenXuanHanhDr)
├── 1214_Sach_Tinh_Hoa_V01_Verify.py  # Script kiểm chuẩn CPU-only (hỗ trợ phím dừng khẩn cấp Ctrl + Shift + Q)
├── AGENTS.md                         # Tài liệu ghi nhớ kiến trúc & bài học kỹ thuật (tệp này)
└── assets/
    ├── icon.svg                      # Biểu tượng vector sắc nét
    ├── icon-192.png                  # Biểu tượng PWA 192x192 (Android & iOS apple-touch-icon)
    └── icon-512.png                  # Biểu tượng PWA 512x512 (màn hình khởi động)
```

- **Bản sao lưu trung gian**: Lưu ngoài kho git tại `E:\DuAn_GitHub\backups_sach_tinh_hoa\1214_Sach_Tinh_Hoa_V[xx]` để hoàn tác tức thì mà không làm nặng dung lượng tải trên GitHub Pages.
- **Link xuất bản công khai**: `https://nguyenxuanhanhdr.github.io/tro-ly-doc-nghe-sach-tinh-hoa/`

---

## 2. Bài Học Kỹ Thuật Thực Chiến (Lessons Learned)

### A. Kiến trúc 100% Không Khóa API (Zero-API-Key) & Dự phòng Đa Cổng
1. **Tra cứu sách mở đa nguồn**: Gọi song song `Promise.allSettled` tới **Wikipedia API (vi & en, `origin=*`)**, **Open Library Search API** và **Google Books Public Volumes API**.
   - *Bài học thực tế*: Google Books công khai đôi khi trả `HTTP 429` khi gọi liên tục không khóa; nhờ kiến trúc đa cổng + tự động làm giàu nội dung từ Wikipedia (ưu tiên tiêu đề khớp từ khóa lên đầu), người dùng luôn nhận được kết quả tiếng Việt giàu nội dung và không bao giờ gặp lỗi trống trang.
   - *Giải mã HTML entity*: Snippet của Wikipedia Search API chứa thực thể như `&#039;`, `&quot;`. Cần giải mã an toàn qua `<textarea>` trước khi render bằng `escapeHtml()` để hiển thị tiếng Việt tự nhiên, không bị lộ mã ký tự.
2. **Trích xuất URL sạch**: Ưu tiên nhánh nhanh CORS-safe trực tiếp qua Wikipedia Action API cho link Wikipedia; các trang web/blog khác đi qua **Jina Reader (`https://r.jina.ai/<URL>`)** và có lớp dự phòng `api.allorigins.win/raw` + `DOMParser`.
3. **Dịch thuật song ngữ không cần key**: Tự động nhận diện mật độ dấu tiếng Việt; nếu văn bản ngoại ngữ thì tự động dịch theo từng đoạn (~850 ký tự) qua cổng công khai `translate.googleapis.com/translate_a/single?client=gtx` với lớp dự phòng **MyMemory API**, đồng thời giữ nguyên cặp `{ orig, vi }` để bật/tắt chế độ Song ngữ (Anh – Việt).

### B. Xử lý TTS Tiếng Việt Đa Thiết Bị (Windows, iPhone Safari, Android)
1. **Lỗi ngắt quãng 15 giây & Pause trên di động**:
   - Chia văn bản thành các đoạn ngắn `<= 195` ký tự theo ranh giới dấu câu (`. ! ? ; ,`), kèm vòng giữ nhịp `speechSynthesis.resume()` mỗi 9 giây trên Chromium Desktop.
   - Khi bấm **Tạm dừng**, gọi `cancel()` và lưu đúng chỉ số đoạn hiện tại thay vì dùng `speechSynthesis.pause()` (thường treo trên iPhone Safari & Android Chrome); khi bấm **Tiếp tục**, phát lại sạch từ đúng đoạn đó.
   - Chờ `45ms` sau `speechSynthesis.cancel()` trước khi gọi `speak()` mới để tránh lỗi Chromium nuốt mất câu đầu tiên.
2. **Động cơ Giọng đọc Đa Tầng (2-Layer TTS)**:
   - **Tầng 1**: Tự động xếp hạng và chọn giọng tiếng Việt tự nhiên nhất trên thiết bị (`HoaiMy`, `NamMinh`, `Google Tiếng Việt`, `Linh`, `vi-VN`).
   - **Tầng 2 (Dự phòng tự động)**: Khi thiết bị chưa cài gói giọng tiếng Việt hoặc `speechSynthesis` không phát sau `1.8s`, hệ thống tự động chuyển mượt sang luồng âm thanh TTS tiếng Việt công khai (`translate_tts` client `tw-ob`, phát qua `<audio>` hỗ trợ chỉnh tốc độ `0.8x–1.5x`) và có thêm chế độ **Karaoke Visual Pacer** nếu hoàn toàn ngoại tuyến.
   - *Bài học bắt buộc*: Cần khai báo `<meta name="referrer" content="no-referrer">` trong `index.html` để trình duyệt không gửi `Referer` khiến `translate_tts` trả về `HTTP 404 / ERR_BLOCKED_BY_ORB`; khi bỏ `Referer`, luồng âm thanh trả về chuẩn `HTTP 200 audio/mpeg`.
3. **Media Session API trên màn hình khóa**: Phát kèm một tệp WAV im lặng siêu nhỏ tạo trong bộ nhớ (`loop`, `volume = 0.01`) song song khi TTS chạy để iPhone/Android hiển thị tên sách, tác giả, biểu tượng Dr Xuân Hạnh và nhận phím Phát/Tạm dừng từ tai nghe Bluetooth.

### C. Xử lý OCR Tiếng Việt, Font Chữ & Tối ưu Mạng 4G
1. **Lazy-Load thư viện nặng**: Toàn bộ mã nguồn lõi + 12 cuốn sách cài sẵn chỉ nặng **~275 KB** (chưa nén, ~68 KB gzip). Các thư viện lớn (`Tesseract.js`, `PDF.js`, `JSZip`, `Mammoth.js`) chỉ được nạp động khi người dùng thực sự chọn ảnh OCR hoặc tải tệp tương ứng.
2. **Khắc phục lỗi lệch dấu tiếng Việt trên Windows**: Font `Georgia` trên Windows 10 thiếu một số tổ hợp dấu tiếng Việt (như `ồ` trong *"Nguồn"*), dễ gây lệch dấu sang phải. Dùng nhóm font hệ thống hỗ trợ đầy đủ Unicode tiếng Việt (`"Segoe UI", -apple-system, BlinkMacSystemFont, Roboto`) cho tiêu đề và `"Times New Roman"` cho trích dẫn đảm bảo hiển thị sắc nét tuyệt đối trên Windows, iPhone và Android.
3. **Chiến lược Service Worker chống kẹt cache cũ nhưng vẫn siêu nhanh trên 4G yếu**:
   - Áp dụng **Network-First có giới hạn chờ 1,2 giây rồi tự rơi về Cache** cho `index.html`, `styles.css`, `app.js`, `books-library.json` (luôn nhận bản cập nhật mới nhất khi có mạng, nhưng nếu sóng 4G chập chờn hoặc mất mạng sẽ bật ra ngay từ Cache).
   - Áp dụng **Cache-First** cho nhóm ảnh biểu tượng (`icon.svg`, `icon-192.png`, `icon-512.png`).
   - Mỗi lần nâng cấp lớn, tăng mã `CACHE_NAME` trong `sw.js` (VD: `sach-tinh-hoa-drxh-v2026.12.15`).

---

## 3. Quy Trình Kiểm Chuẩn & Xuất Bản Nhanh

1. Chạy kiểm chuẩn cục bộ (CPU-only, nhấn `Ctrl + Shift + Q` để dừng khẩn cấp):
   ```powershell
   python 1214_Sach_Tinh_Hoa_V01_Verify.py
   ```
2. Xác nhận cả 5 dòng `[PASS]` (Dung lượng lõi < 300 KB, 100% Zero-API-Key, 12/12 sách tinh hoa UTF-8, PWA manifest/SW, Sao lưu an toàn).
3. Nhấp đúp **`Xuat_Ban_App_Sach_Tinh_Hoa.bat`** để tự động đẩy mã nguồn lên nhánh `main` của kho `NguyenXuanHanhDr/tro-ly-doc-nghe-sach-tinh-hoa` và kích hoạt GitHub Pages.
