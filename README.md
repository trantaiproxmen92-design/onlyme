# ☯ Tiên Âm Các — VieOffine TTS Studio (Java 17 Standalone)

![Java](https://img.shields.io/badge/Java-17-orange?logo=openjdk)
![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.3.5-brightgreen?logo=springboot)
![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-1.20.0-blue)
![Packaging](https://img.shields.io/badge/Packaging-WAR-informational)
![Offline](https://img.shields.io/badge/Runtime-100%25%20Pure%20Java%20%7C%20No%20Python-success)

**Tiên Âm Các (`tthc-tts`)** là nền tảng Web xử lý giọng nói AI **thuần Java 17 (Spring Boot + ONNX Runtime)**, chạy **độc lập hoàn toàn (không cần Python)**, tích hợp song song nhiều engine AI tổng hợp giọng nói (TTS), thiết kế & nhân bản giọng nói (Voice Design / Voice Clone), nhận dạng giọng nói (ASR), khử nhiễu AI, dịch thuật offline và quản lý đọc/nghe truyện EPUB.

---

## ✨ Tính năng chính (9 phân hệ)

| # | Phân hệ | Mô tả |
| :-: | :--- | :--- |
| 1 | **🎙️ Đọc văn bản** | Tổng hợp giọng nói tiếng Việt tốc độ cao với **VieOffine-TTS v3 Turbo**, **Piper VITS**, tùy chỉnh tốc độ, giọng mặc định và giọng tự clone. |
| 2 | **💬 Hội thoại** | Dựng kịch bản hội thoại nhiều nhân vật, gán giọng riêng theo từng vai và chèn hiệu ứng âm thanh nền (`SoundEffectSynthesizer`). |
| 3 | **🎬 Phụ đề SRT** | Nhập file `.srt` để lồng tiếng tự động khớp mốc thời gian từng dòng phụ đề. |
| 4 | **📜 Truyện & EPUB** | Quản lý thư viện truyện lưu trên **Oracle Database**, hỗ trợ cào truyện (`ScraperService`), nhập/xuất file `.epub` (`EpubParser` / `EpubGenerator`). |
| 5 | **🎧 Đọc & Nghe truyện** | Trình đọc truyện kết hợp nghe audio từng đoạn, **tự động nạp trước liên tục (continuous prefetch)** các đoạn kế tiếp và lưu đệm WAV ngay trên trình duyệt (IndexedDB). |
| 6 | **✂️ Tách giọng nói** | Phát hiện và tách đoạn lời nói chính xác bằng **Silero VAD** ONNX. |
| 7 | **📝 Giọng nói → Văn bản (STT)** | Nhận dạng giọng nói offline bằng **Gipformer / SenseVoice**, tự làm sạch văn bản (`SttTextCleaner`) và dịch tự động bằng **Opus-MT** ONNX. |
| 8 | **🎨 Thiết kế giọng (OmniVoice)** | Engine **k2-fsa/OmniVoice (FP16)** + **HiggsAudioV2 24kHz** chạy song song độc lập bằng Java 17 ONNX: hỗ trợ **Voice Design** (giới tính, độ tuổi, cao độ, phong cách, 647 ngôn ngữ), **Voice Clone** từ audio mẫu và **13 thẻ biểu cảm** (`[laughter]`, `[sigh]`, `[confirmation-en]`, `[question-en]`, `[question-ah]`, `[question-oh]`, `[question-ei]`, `[question-yi]`, `[surprise-ah]`, `[surprise-oh]`, `[surprise-wa]`, `[surprise-yo]`, `[dissatisfaction-hnn]`). |
| 9 | **🧬 Giọng & Tẩy tạp AI** | Nhân bản giọng nói mới từ file `.wav`, lọc tạp âm bằng **Denoiser ONNX**, quản lý danh sách giọng người dùng và dọn dẹp cache WAV. |

---

## 🧠 Kiến trúc AI Engine (100% Pure Java 17 + ONNX Runtime)

Toàn bộ mô hình chạy trực tiếp trong JVM thông qua `com.microsoft.onnxruntime:onnxruntime:1.20.0`, không gọi subprocess Python hay dịch vụ bên ngoài:

| Engine Java | Mô hình ONNX | Chức năng |
| :--- | :--- | :--- |
| `VieOffineOnnxEngine` | `models/vieoffine/*` + `models/codec/*` | VieOffine-TTS v3 Turbo (prefill, cached decode, speaker encoder, MOSS Audio Codec) |
| `OmniVoiceDesignEngine` | `models/omnivoice/*` | k2-fsa/OmniVoice FP16 Masked Diffusion + HiggsAudioV2 24kHz encode/decode |
| `PiperOnnxEngine` | `models/piper/*` + `models/g2p/sea_g2p.bin` | Piper VITS siêu nhanh (`ngocngan3701`, `vn_cake`) kèm G2P tiếng Việt |
| `SoundTextAsrEngine` | `models/soundtext/gipformer`, `sensevoice` | Nhận dạng giọng nói (ASR) đa ngôn ngữ & tiếng Việt |
| `SileroVadOnnxEngine` | `models/soundtext/silero_vad.onnx` | Voice Activity Detection (tách đoạn lời nói) |
| `DenoiserOnnxEngine` | `models/vieoffine/denoiser.onnx` | Khử nhiễu / tẩy tạp âm giọng nói |
| `OpusMtOnnxEngine` | `models/translate/*` | Dịch thuật máy offline (Encoder/Decoder ONNX quantized) |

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
├── src/main/
│   ├── java/com/vieoffine/standalone/
│   │   ├── auth/            # Xác thực người dùng & Session Interceptor
│   │   ├── controller/      # REST API & Thymeleaf View Controllers
│   │   ├── db/              # JPA Entities & Repositories (Oracle DB)
│   │   └── engine/          # Toàn bộ ONNX AI Engines, G2P, Audio & EPUB processors
│   └── resources/
│       ├── application.properties
│       ├── templates/       # Giao diện Thymeleaf (index + các tab fragments)
│       └── static/          # CSS, JS, tài nguyên tĩnh
├── .env                     # Biến môi trường cục bộ (không commit lên Git)
├── .gitattributes           # Cấu hình Git LFS cho các file model nhị phân (*.onnx, *.data, *.npz, *.bin)
└── pom.xml                  # Cấu hình Maven WAR (Spring Boot 3.3.5, Java 17)
```

---

## ⚙️ Yêu cầu hệ thống

- **JDK:** Java 17+
- **Build tool:** Apache Maven 3.9+
- **Git LFS:** Bắt buộc để tải đầy đủ các tệp mô hình `*.onnx`, `*.data`, `*.npz`, `*.bin`
- **Cơ sở dữ liệu:** Oracle Database (lưu trữ truyện & chương)
- **RAM khuyến nghị:** Tối thiểu 8 GB (khuyến nghị 16 GB khi chạy song song VieOffine + OmniVoice FP16)

---

## 🔧 Cấu hình môi trường (`.env`)

Ứng dụng tự nạp tệp `.env` ở thư mục gốc (`spring.config.import=optional:file:.env[.properties]`). Tạo file `.env` với các thông số sau:

```properties
# Kết nối Oracle Database
ORACLE_DB_URL=jdbc:oracle:thin:@<host>:<port>/<service_name>
ORACLE_DB_USERNAME=<db_user>
ORACLE_DB_PASSWORD=<db_password>

# Endpoint xác thực đăng nhập (tùy chọn)
AUTH_LOGIN_INTERNAL_URL=https://internal-auth-endpoint/login
AUTH_LOGIN_INTERNET_URL=https://internet-auth-endpoint/login
AUTH_LOGIN_TIMEOUT_SECONDS=8
```

Các tham số model và hiệu năng trong [`application.properties`](src/main/resources/application.properties):
- `server.port=8080`
- `server.servlet.context-path=/tthc-tts`
- `vieoffine.ort.threads=4` (số luồng CPU cho ONNX Runtime)

---

## 🚀 Hướng dẫn Build & Chạy ứng dụng

### 1. Tải mã nguồn & mô hình (Git LFS)
```powershell
git lfs install
git clone https://github.com/trantaiproxmen92-design/onlyme.git
cd onlyme
git lfs pull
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
*(Có thể triển khai trực tiếp file `target/tthc-tts-0.0.1-SNAPSHOT.war` lên Apache Tomcat ngoài.)*

### 4. Truy cập ứng dụng
Mở trình duyệt tại:
```text
http://localhost:8080/tthc-tts
```

---

## 📝 Ghi chú vận hành

- **Git LFS:** Toàn bộ trọng số ONNX lớn được quản lý qua Git LFS (`.gitattributes`). Không commit `.env` và thư mục `target/`.
- **Upload dung lượng lớn:** Cấu hình mặc định hỗ trợ tải lên file audio/EPUB tới `300MB`.
- **Cache âm thanh trình duyệt:** Tab **Đọc & Nghe truyện** lưu WAV đã tổng hợp vào IndexedDB của trình duyệt để phát lại tức thì; có thể xóa cache trực tiếp trong tab **🧬 Giọng & Tẩy tạp AI**.
