# ☯ Tiên Âm Các — VieOffine TTS & AI Video Dubbing Studio (Java 17 Standalone)

![Java](https://img.shields.io/badge/Java-17-orange?logo=openjdk)
![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.3.5-brightgreen?logo=springboot)
![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-1.20.0-blue)
![Packaging](https://img.shields.io/badge/Packaging-WAR-informational)
![Offline](https://img.shields.io/badge/Runtime-100%25%20Pure%20Java%20%7C%20No%20Python-success)

**Tiên Âm Các (`tthc-tts`)** là nền tảng Web xử lý giọng nói và lồng tiếng video AI **thuần Java 17 (Spring Boot + ONNX Runtime)**, chạy **độc lập hoàn toàn (không cần Python)**, tích hợp song song nhiều engine AI tổng hợp giọng nói (TTS), thiết kế & nhân bản giọng nói (Voice Design / Voice Clone), nhận dạng giọng nói (ASR), tách nhạc nền & khử nhiễu AI, dịch thuật offline, **Studio Lồng tiếng Video AI 4 bước** và quản lý đọc/nghe truyện EPUB.

---

## ✨ Tính năng chính (10 phân hệ)

| # | Phân hệ | Mô tả |
| :-: | :--- | :--- |
| 1 | **🎙️ Đọc văn bản** | Tổng hợp giọng nói tiếng Việt tốc độ cao với **VieOffine-TTS v3 Turbo**, **Piper VITS**, tùy chỉnh tốc độ, giọng mặc định và giọng tự clone. |
| 2 | **💬 Hội thoại** | Dựng kịch bản hội thoại nhiều nhân vật, gán giọng riêng theo từng vai và chèn hiệu ứng âm thanh nền (`SoundEffectSynthesizer`). |
| 3 | **🎬 Phụ đề SRT** | Nhập file `.srt` để lồng tiếng tự động khớp mốc thời gian từng dòng phụ đề. |
| 4 | **🎭 Lồng tiếng Video AI** | **Studio Lồng tiếng Video chuyên nghiệp theo 4 tab bước (`① → ④`)**: upload video hoặc tải từ link YouTube/TikTok/Bilibili/Facebook (`tools/yt-dlp.exe`), nhận dạng lời thoại tạo `.SRT`, AI viết lại kịch bản theo 16+ phong cách (Tiên hiệp, Xuyên không, Trọng sinh, Review Phim...), kéo thả timeline 3 tầng, quản lý nhân vật & thẻ lời thoại kiểu Studio, trộn 3 kênh âm thanh và xuất Video Hardsub / WAV 48kHz / SRT. |
| 5 | **📜 Truyện & EPUB** | Quản lý thư viện truyện lưu trên **Oracle Database** (khởi động chịu lỗi nếu DB offline), hỗ trợ cào truyện (`ScraperService`), nhập/xuất file `.epub` (`EpubParser` / `EpubGenerator`). |
| 6 | **🎧 Đọc & Nghe truyện** | Trình đọc truyện kết hợp nghe audio từng đoạn, **tự động nạp trước liên tục (continuous prefetch)** các đoạn kế tiếp và lưu đệm WAV ngay trên trình duyệt (IndexedDB). |
| 7 | **✂️ Tách giọng nói** | Phát hiện và tách đoạn lời nói chính xác bằng **Silero VAD** ONNX. |
| 8 | **📝 Giọng nói → Văn bản (STT)** | Nhận dạng giọng nói offline bằng **Gipformer / SenseVoice**, tự làm sạch văn bản (`SttTextCleaner`), dịch tự động bằng **Opus-MT** ONNX và chuyển thẳng kết quả sang **🎭 Lồng tiếng Video AI**. |
| 9 | **🎨 Thiết kế giọng (OmniVoice)** | Engine **k2-fsa/OmniVoice (FP16)** + **HiggsAudioV2 24kHz** chạy song song độc lập bằng Java 17 ONNX: hỗ trợ **Voice Design** (giới tính, độ tuổi, cao độ, phong cách, 647 ngôn ngữ), **Voice Clone** từ audio mẫu và **13 thẻ biểu cảm** (`[laughter]`, `[sigh]`, `[confirmation-en]`, `[question-en]`, `[question-ah]`, `[question-oh]`, `[question-ei]`, `[question-yi]`, `[surprise-ah]`, `[surprise-oh]`, `[surprise-wa]`, `[surprise-yo]`, `[dissatisfaction-hnn]`). |
| 10 | **🧬 Giọng & Tẩy tạp AI** | Nhân bản giọng nói mới từ file `.wav`, lọc tạp âm bằng **Denoiser ONNX**, quản lý danh sách giọng người dùng và dọn dẹp cache WAV. |

---

## 🎭 Quy trình Lồng tiếng Video AI (4 Bước Tab)

Giao diện tab **🎭 Lồng tiếng Video AI** được chia thành **4 bước bấm trực tiếp** giúp thao tác gọn gàng không cần cuộn trang dài:

1. **① Video & Tách SRT:**
   - Upload trực tiếp file video (`.mp4`, `.webm`, `.mkv`, `.mov`...) hoặc dán link **YouTube / TikTok / Bilibili / Facebook / link trực tiếp**.
   - Tự động phát hiện [`tools/yt-dlp.exe`](tools/yt-dlp.exe) hỗ trợ tải **DASH 2 luồng (MP4 720p + WebM/M4A audio) trong 1 lần không cần `ffmpeg`**.
   - Hỗ trợ xác thực YouTube chính thống qua file `tools/cookies.txt` (nạp trực tiếp trên UI) hoặc `--cookies-from-browser` (`firefox`, `edge`, `chrome`, `brave`).
   - Nhận dạng lời thoại tự động bằng **SoundText AI** tạo file `.SRT` kèm tùy chọn tách nhạc nền AI.
2. **② Prompt & AI Viết Lại:**
   - Chọn **16+ thể loại phong cách** (Tiên hiệp, Huyền huyễn, Xuyên không, Trọng sinh, Kiếm hiệp, Cung đấu, Review Phim, Anime, Hài hước...) + **7 tông giọng**, chỉnh sửa hướng dẫn văn phong và lưu phong cách cá nhân.
   - Xem trước Prompt trực tiếp, gọi thẳng API AI (**Gemini, DeepSeek, OpenAI, Groq, OpenRouter** hoặc **Ollama** chạy cục bộ `localhost:11434`), hoặc copy/dán nhanh với tab Gemini tích hợp.
3. **③ Timeline & Giọng Lồng:**
   - **Mixer 3 kênh thời gian thực** (Âm thanh gốc + Nhạc nền AI + Giọng lồng 48kHz).
   - **Timeline trực quan 3 tầng kéo thả tự do** (kéo ngang chỉnh thời điểm, kéo dọc đổi tầng, đặt tại con trỏ phát, thanh đo thời lượng WAV thực tế).
   - **Bảng Chi Tiết Lồng Tiếng Từng Câu kiểu Studio**: lọc nhanh theo nhân vật (`👥 Tất cả` / từng vai), gán giọng & đổi tên nhân vật, tìm kiếm, `⇄ Tìm & Thay thế`, phân trang (`50 / 100 / 200 / Tất cả`), chế độ `Đơn giản / Chi tiết`, nghe gốc / nghe giọng lồng / tạo lại từng câu / gộp câu / nhân bản câu và thanh kéo vị trí.
4. **④ Xuất Video:**
   - Xuất file phụ đề `.SRT`, xuất âm thanh lồng tiếng `.WAV 48kHz`, hoặc xuất hoàn chỉnh **Video lồng tiếng `.MP4 / .WEBM`** kèm tùy chọn gắn phụ đề cứng (Hardsub).

---

## 🧠 Kiến trúc AI Engine & Dịch vụ cốt lõi (100% Pure Java 17 + ONNX)

Toàn bộ mô hình AI chạy trực tiếp trong JVM thông qua `com.microsoft.onnxruntime:onnxruntime:1.20.0`, không gọi subprocess Python:

| Thành phần Java | Mô hình / Công cụ | Chức năng |
| :--- | :--- | :--- |
| `VieOffineOnnxEngine` | `models/vieoffine/*` + `models/codec/*` | VieOffine-TTS v3 Turbo (prefill, cached decode, speaker encoder, MOSS Audio Codec) |
| `OmniVoiceDesignEngine` | `models/omnivoice/*` | k2-fsa/OmniVoice FP16 Masked Diffusion + HiggsAudioV2 24kHz encode/decode |
| `PiperOnnxEngine` | `models/piper/*` + `models/g2p/sea_g2p.bin` | Piper VITS siêu nhanh (`ngocngan3701`, `vn_cake`) kèm G2P tiếng Việt |
| `SoundTextAsrEngine` | `models/soundtext/gipformer`, `sensevoice` | Nhận dạng giọng nói (ASR) đa ngôn ngữ & tiếng Việt |
| `SileroVadOnnxEngine` | `models/soundtext/silero_vad.onnx` | Voice Activity Detection (tách đoạn lời nói) |
| `DenoiserOnnxEngine` | `models/vieoffine/denoiser.onnx` | Khử nhiễu / tẩy tạp âm giọng nói |
| `OpusMtOnnxEngine` | `models/translate/*` | Dịch thuật máy offline (Encoder/Decoder ONNX quantized) |
| `VideoLinkFetcherService` | Pure Java 17 + `tools/yt-dlp.exe` | Tải video từ URL/YouTube DASH 2 luồng, hỗ trợ cookies xác thực |
| `AiScriptRewriteService` | REST Client (Gemini / DeepSeek / OpenAI / Groq / OpenRouter / Ollama) | Viết lại kịch bản `.SRT` giữ nguyên mốc thời gian theo phong cách tùy chọn |

### Tối ưu chất lượng âm thanh đầu ra
- Tự động đệm khoảng lặng đầu/cuối (`120 ms` đầu / `80 ms` cuối) trên tất cả engine TTS nhằm tránh hiện tượng mất chữ đầu do trình duyệt hoặc thiết bị âm thanh khởi động chậm.
- Cắt khoảng lặng thông minh ở ngưỡng `-42 dB` với biên bảo vệ `80 ms` (`AudioProcessor.trimAndCap`) và lọc ký tự đầu dòng thừa (`VietnameseG2p`), giữ trọn các phụ âm bật hơi nhẹ (`h, s, x, th, ph, kh, ch`).

---

## 📁 Cấu trúc thư mục

```text
vieneu-java17-standalone/
├── models/
│   ├── vieoffine/           # VieOffine-TTS v3 Turbo ONNX, speaker_encoder, denoiser, heads.npz
│   ├── codec/               # MOSS Audio Tokenizer encode/decode ONNX
│   ├── omnivoice/           # OmniVoice FP16 backbone + HiggsAudioV2 encode/decode + tokenizer + 647 ngôn ngữ
│   ├── piper/               # Piper VITS ONNX models & configs
│   ├── g2p/                 # Từ điển phát âm tiếng Việt (sea_g2p.bin)
│   ├── soundtext/           # Silero VAD, Gipformer, SenseVoice ASR models
│   └── translate/           # Opus-MT quantized ONNX translation models
├── tools/
│   └── yt-dlp.exe           # Công cụ tải video YouTube/TikTok/Bilibili/Facebook (quản lý qua Git LFS)
├── src/main/
│   ├── java/com/vieoffine/standalone/
│   │   ├── auth/            # Xác thực người dùng & Session Interceptor
│   │   ├── controller/      # REST API (/api/tts, /api/stt, /api/dub, /api/stories...) & View Controllers
│   │   ├── db/              # JPA Entities & Repositories (Oracle DB)
│   │   └── engine/          # Toàn bộ ONNX AI Engines, VideoLinkFetcher, AiScriptRewrite, G2P, Audio & EPUB
│   └── resources/
│       ├── application.properties
│       ├── templates/       # Giao diện Thymeleaf (index, sidebar, tab-dub, tab-stt, tab-tts...)
│       └── static/          # CSS, JS (app.js, dub-studio.js...), tài nguyên tĩnh
├── .env.example             # File cấu hình mẫu (an toàn, không chứa thông tin nhạy cảm)
├── .env                     # Biến môi trường cục bộ (gitignored, không commit lên Git)
├── .gitattributes           # Cấu hình Git LFS (*.onnx, *.data, *.npz, *.bin, *.exe)
└── pom.xml                  # Cấu hình Maven WAR (Spring Boot 3.3.5, Java 17)
```

---

## ⚙️ Yêu cầu hệ thống

- **JDK:** Java 17+
- **Build tool:** Apache Maven 3.9+
- **Git LFS:** Bắt buộc để tải đầy đủ các tệp mô hình & công cụ nhị phân (`*.onnx`, `*.data`, `*.npz`, `*.bin`, `*.exe`)
- **Cơ sở dữ liệu:** Oracle Database (chỉ cần cho phân hệ **📜 Truyện & EPUB**; ứng dụng vẫn khởi động và chạy bình thường toàn bộ TTS/STT/Lồng tiếng Video ngay cả khi không kết nối được DB)
- **RAM khuyến nghị:** Tối thiểu 8 GB (khuyến nghị 16 GB khi chạy song song VieOffine + OmniVoice FP16)

---

## 🔧 Cấu hình môi trường (`.env`)

Ứng dụng tự nạp tệp `.env` ở thư mục gốc (`spring.config.import=optional:file:.env[.properties]`). Sao chép file mẫu [`.env.example`](.env.example) thành `.env` và điền thông tin phù hợp:

```powershell
copy .env.example .env
```

Nội dung mẫu trong `.env.example`:

```properties
# Xác thực đăng nhập (Internal / Internet)
AUTH_LOGIN_INTERNAL_URL=http://<internal-host>/api/auth/login
AUTH_LOGIN_INTERNET_URL=https://<public-host>/api/auth/login
AUTH_LOGIN_TIMEOUT_SECONDS=8

# Kết nối Oracle Database (tùy chọn - phục vụ phân hệ Truyện & EPUB)
ORACLE_DB_URL=jdbc:oracle:thin:@//<db-host>:1521/<service_name>
ORACLE_DB_USERNAME=<db_username>
ORACLE_DB_PASSWORD=<db_password>

# ONNX Runtime
VIEOFFINE_ORT_THREADS=4

# AI Viết lại Kịch bản Lồng tiếng (Tùy chọn)
AI_PROVIDER=gemini
AI_API_KEY=
AI_BASE_URL=
AI_MODEL=gemini-2.5-flash
```

Các tham số mặc định trong [`application.properties`](src/main/resources/application.properties):
- `server.port=8080`
- `server.servlet.context-path=/tthc-tts`
- `vieoffine.ort.threads=4` (số luồng CPU cho ONNX Runtime)

---

## 🚀 Hướng dẫn Build & Chạy ứng dụng

### 1. Tải mã nguồn, mô hình & công cụ (Git LFS)
```powershell
git lfs install
git clone https://github.com/trantaiproxmen92-design/onlyme.git
cd onlyme
git lfs pull
copy .env.example .env
```

### 2. Chạy chế độ phát triển
```powershell
mvn -o spring-boot:run
```

### 3. Đóng gói WAR & chạy độc lập
```powershell
mvn -o clean package -DskipTests
java -jar target\tthc-tts-0.0.1-SNAPSHOT.war
```
*(Nếu cổng `8080` đang bận, có thể đổi cổng nhanh bằng tham số `--server.port=8081`. File `target/tthc-tts-0.0.1-SNAPSHOT.war` cũng có thể triển khai trực tiếp lên Apache Tomcat ngoài.)*

### 4. Truy cập ứng dụng
Mở trình duyệt tại:
```text
http://localhost:8080/tthc-tts
```

---

## 📝 Ghi chú vận hành & Bảo mật

- **Git LFS:** Toàn bộ trọng số ONNX và `tools/yt-dlp.exe` được quản lý qua Git LFS (`.gitattributes`).
- **Bảo mật dữ liệu nhạy cảm:** Các tệp `.env`, `cookies.txt`, `tools/cookies.txt` và thư mục `target/` luôn nằm trong `.gitignore` — không bao giờ bị đẩy lên Git.
- **Upload dung lượng lớn:** Cấu hình mặc định hỗ trợ tải lên file video/audio/EPUB tới `300MB`.
- **Cache âm thanh trình duyệt:** Tab **Đọc & Nghe truyện** lưu WAV đã tổng hợp vào IndexedDB của trình duyệt để phát lại tức thì; có thể xóa cache trực tiếp trong tab **🧬 Giọng & Tẩy tạp AI**.
