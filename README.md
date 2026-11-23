# VieOffine-TTS v3 Turbo — 100% Standalone Java 17 Web

Ứng dụng web **thuần Java 17 (Spring Boot + ONNX Runtime)** hỗ trợ đầy đủ **tổng hợp giọng nói (25 giọng mặc định + giọng tự lưu)** và **clone giọng nói mới từ file `.wav`** — chạy hoàn toàn **offline**, **không cần Python hay VieOffine-TTS**.

## Cấu trúc gọn nhẹ (Offline-ready)
```
vieoffine-java17-standalone/
├── models/
│   ├── vieneu/          # VieOffine-TTS v3 Turbo ONNX + speaker_encoder.onnx + heads.npz + tokenizer
│   └── codec/           # MOSS Audio Codec encode/decode ONNX
├── src/                 # Mã nguồn Java 17 + 25 giọng mặc định (voices_v3_turbo.json)
└── pom.xml
```

## Cách chạy (Offline)
```powershell
cd C:\Users\thanh\.gemini\antigravity\scratch\vieoffine-java17-standalone
mvn -o spring-boot:run
```
Hoặc đóng gói thành 1 file `.jar` duy nhất:
```powershell
mvn -o clean package
java -jar target\vieoffine-java17-standalone-1.0.0.jar
```

Sau đó mở trình duyệt tại: **http://localhost:8080**
