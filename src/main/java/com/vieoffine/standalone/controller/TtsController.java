package com.vieoffine.standalone.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.vieoffine.standalone.engine.AiScriptRewriteService;
import com.vieoffine.standalone.engine.AudioProcessor;
import com.vieoffine.standalone.engine.DenoiserOnnxEngine;
import com.vieoffine.standalone.engine.OmniVoiceDesignEngine;
import com.vieoffine.standalone.engine.OnnxHardwareManager;
import com.vieoffine.standalone.engine.OpusMtOnnxEngine;
import com.vieoffine.standalone.engine.PiperOnnxEngine;
import com.vieoffine.standalone.engine.SoundEffectSynthesizer;
import com.vieoffine.standalone.engine.SoundTextAsrEngine;
import com.vieoffine.standalone.engine.UserVoicesRepository;
import com.vieoffine.standalone.engine.VideoLinkFetcherService;
import com.vieoffine.standalone.engine.VieOffineOnnxEngine;
import com.vieoffine.standalone.engine.WavEncoder;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartFile;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api")
public class TtsController {

    public record CustomVoicePayload(
            float[] speaker_emb,
            long[][] codes
    ) {}

    public record TtsRequest(
            String text,
            String voice,
            Double temperature,
            String style,
            String engine,
            CustomVoicePayload customVoice
    ) {}

    public record VoiceItem(
            String id,
            String name,
            String description,
            String gender,
            boolean isSaved,
            Integer featured,
            String engine
    ) {}

    private final UserVoicesRepository voicesRepository;
    private final VieOffineOnnxEngine engine;
    private final PiperOnnxEngine piperEngine;
    private final DenoiserOnnxEngine denoiserEngine;
    private final SoundTextAsrEngine soundTextEngine;
    private final OpusMtOnnxEngine opusMtEngine;
    private final OmniVoiceDesignEngine omniVoiceEngine;
    private final OnnxHardwareManager hardwareManager;
    private final VideoLinkFetcherService videoLinkFetcherService;
    private final AiScriptRewriteService aiScriptRewriteService;
    private final ObjectMapper objectMapper;
    private final HttpClient sampleHttpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    public TtsController(
            UserVoicesRepository voicesRepository,
            VieOffineOnnxEngine engine,
            PiperOnnxEngine piperEngine,
            DenoiserOnnxEngine denoiserEngine,
            SoundTextAsrEngine soundTextEngine,
            OpusMtOnnxEngine opusMtEngine,
            OmniVoiceDesignEngine omniVoiceEngine,
            OnnxHardwareManager hardwareManager,
            VideoLinkFetcherService videoLinkFetcherService,
            AiScriptRewriteService aiScriptRewriteService,
            ObjectMapper objectMapper
    ) {
        this.voicesRepository = voicesRepository;
        this.engine = engine;
        this.piperEngine = piperEngine;
        this.denoiserEngine = denoiserEngine;
        this.soundTextEngine = soundTextEngine;
        this.opusMtEngine = opusMtEngine;
        this.omniVoiceEngine = omniVoiceEngine;
        this.hardwareManager = hardwareManager;
        this.videoLinkFetcherService = videoLinkFetcherService;
        this.aiScriptRewriteService = aiScriptRewriteService;
        this.objectMapper = objectMapper;
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<?> handleMaxUpload(MaxUploadSizeExceededException ex) {
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .body(Map.of("error", "File âm thanh giải mã vượt quá giới hạn tối đa 300 MB. Hãy cắt ngắn bớt video/audio rồi thử lại."));
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of(
                "status", "ok",
                "voicesFile", voicesRepository.resolveVoicesPath().toString(),
                "vieoffineVoiceCount", voicesRepository.listSummaries().size(),
                "piperVoiceCount", piperEngine.listVoices().size(),
                "denoiserAvailable", denoiserEngine.isAvailable(),
                "engine", engine.info()
        );
    }

    @GetMapping("/sfx")
    public List<SoundEffectSynthesizer.SfxMeta> listSfx() {
        return SoundEffectSynthesizer.catalog();
    }

    @GetMapping("/sfx/preview")
    public ResponseEntity<?> previewSfx(@RequestParam("tag") String tag) {
        try {
            float[] pcm = SoundEffectSynthesizer.synthesize(tag);
            byte[] wav = WavEncoder.encodePcm16(pcm, SoundEffectSynthesizer.SAMPLE_RATE);
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType("audio/wav"))
                    .body(wav);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @GetMapping("/voices")
    public List<VoiceItem> listVoices() {
        List<VoiceItem> items = new ArrayList<>();
        for (UserVoicesRepository.VoiceSummary v : voicesRepository.listSummaries()) {
            items.add(new VoiceItem(v.id(), v.id(), v.description(), v.gender(), v.isSaved(), v.featured(), "vieoffine"));
        }
        for (PiperOnnxEngine.PiperVoiceInfo p : piperEngine.listVoices()) {
            items.add(new VoiceItem(p.id(), p.displayName(), p.description(), "", false, null, "piper"));
        }
        return items;
    }

    @PostMapping("/voices/reload")
    public Map<String, Object> reloadVoices() {
        voicesRepository.reload();
        piperEngine.reload();
        List<VoiceItem> all = listVoices();
        return Map.of("count", all.size(), "voices", all);
    }

    @GetMapping("/voices/catalog")
    public ResponseEntity<?> getVoiceCatalog() {
        try {
            List<Map<String, Object>> merged = new ArrayList<>();
            loadCatalogResource("voice-catalog-v4.json", "vieoffine", merged);
            loadCatalogResource("voice-catalog-11lab.json", "11lab", merged);
            loadCatalogResource("voice-catalog-mimax.json", "mimax", merged);
            loadCatalogResource("voice-catalog-Vbee.json", "vbee", merged);
            return ResponseEntity.ok(merged);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Không đọc được danh mục giọng mẫu: " + e.getMessage()));
        }
    }

    private void loadCatalogResource(String filename, String providerKey, List<Map<String, Object>> out) {
        try {
            ClassPathResource res = new ClassPathResource(filename);
            if (!res.exists()) return;
            JsonNode root = objectMapper.readTree(res.getInputStream());
            parseCatalogJson(root, providerKey, out);
        } catch (Exception ignored) {}
    }

    private void parseCatalogJson(JsonNode root, String providerKey, List<Map<String, Object>> out) {
        if (root == null) return;
        JsonNode arr = root.isArray() ? root : (root.has("voices") ? root.path("voices") : root.path("data"));
        if (!arr.isArray()) return;
        for (JsonNode n : arr) {
            String id = firstNonBlank(n, "id", "code", "voice_id");
            String name = firstNonBlank(n, "name", "display_name", "title");
            if (name.isEmpty()) name = id;
            if (name.isEmpty()) continue;

            JsonNode labels = n.path("labels");
            String gender = firstNonBlank(n, "gender");
            if (gender.isEmpty() && labels.isObject()) gender = firstNonBlank(labels, "gender");
            gender = gender.toLowerCase();

            String region = firstNonBlank(n, "region");
            String accent = labels.isObject() ? firstNonBlank(labels, "accent") : firstNonBlank(n, "accent");
            String useCase = labels.isObject() ? firstNonBlank(labels, "use_case") : firstNonBlank(n, "use_case");
            String age = labels.isObject() ? firstNonBlank(labels, "age") : firstNonBlank(n, "age");
            String category = firstNonBlank(n, "category");

            String rawLang = firstNonBlank(n, "lang", "language", "language_code", "locale");
            if (rawLang.isEmpty() && labels.isObject()) rawLang = firstNonBlank(labels, "language", "lang");
            String lang = normalizeLangCode(rawLang, providerKey);

            String desc = firstNonBlank(n, "description");
            String sampleUrl = firstNonBlank(n, "sampleUrl", "preview_url", "demo", "audio_link", "sample_audio");
            if (sampleUrl.isEmpty()) {
                String rel = firstNonBlank(n, "sampleAudioUrl");
                if (!rel.isEmpty()) sampleUrl = "https://api.vieneu.io" + rel;
            }

            Map<String, Object> item = new java.util.LinkedHashMap<>();
            item.put("id", id.isEmpty() ? name : id);
            item.put("name", name);
            item.put("gender", gender);
            item.put("region", region);
            item.put("accent", accent);
            item.put("useCase", useCase);
            item.put("age", age);
            item.put("category", category);
            item.put("lang", lang);
            item.put("langRaw", rawLang);
            item.put("description", desc);
            item.put("provider", providerKey);
            item.put("sampleUrl", sampleUrl);
            out.add(item);
        }
    }

    @GetMapping("/voices/catalog/11labs")
    public ResponseEntity<?> getLive11LabsCatalog(
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "language", required = false) String language,
            @RequestParam(value = "gender", required = false) String gender,
            @RequestParam(value = "accent", required = false) String accent,
            @RequestParam(value = "category", required = false) String category,
            @RequestParam(value = "age", required = false) String age
    ) {
        return getLiveCatalog("elevenlabs", page, language, gender, accent, category, age);
    }

    @GetMapping("/voices/catalog/live")
    public ResponseEntity<?> getLiveCatalog(
            @RequestParam(value = "catalog", defaultValue = "elevenlabs") String catalog,
            @RequestParam(value = "page", defaultValue = "1") int page,
            @RequestParam(value = "language", required = false) String language,
            @RequestParam(value = "gender", required = false) String gender,
            @RequestParam(value = "accent", required = false) String accent,
            @RequestParam(value = "category", required = false) String category,
            @RequestParam(value = "age", required = false) String age
    ) {
        String catLower = catalog == null ? "elevenlabs" : catalog.trim().toLowerCase();
        String apiCatalog;
        String providerKey;
        String fallbackFile;
        switch (catLower) {
            case "minimax", "mimax" -> {
                apiCatalog = "minimax";
                providerKey = "mimax";
                fallbackFile = "voice-catalog-mimax.json";
            }
            case "vbee" -> {
                apiCatalog = "vbee";
                providerKey = "vbee";
                fallbackFile = "voice-catalog-Vbee.json";
            }
            default -> {
                apiCatalog = "elevenlabs";
                providerKey = "11lab";
                fallbackFile = "voice-catalog-11lab.json";
            }
        }

        int safePage = Math.max(1, page);
        StringBuilder url = new StringBuilder("https://11labs.id.vn/customer?voice_catalog=")
                .append(apiCatalog).append("&page=").append(safePage);
        appendQueryParam(url, "language", language);
        appendQueryParam(url, "gender", gender);
        appendQueryParam(url, "accent", accent);
        appendQueryParam(url, "category", category);
        appendQueryParam(url, "age", age);

        try {
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(url.toString()))
                    .timeout(Duration.ofSeconds(15))
                    .header("Accept", "application/json")
                    .header("User-Agent", "Mozilla/5.0")
                    .GET()
                    .build();
            HttpResponse<String> resp = sampleHttpClient.send(req, HttpResponse.BodyHandlers.ofString(java.nio.charset.StandardCharsets.UTF_8));
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                throw new IllegalStateException("HTTP " + resp.statusCode());
            }
            JsonNode root = objectMapper.readTree(resp.body());
            List<Map<String, Object>> voices = new ArrayList<>();
            parseCatalogJson(root, providerKey, voices);

            Map<String, Object> result = new java.util.LinkedHashMap<>();
            result.put("status", "success");
            result.put("source", "live");
            result.put("catalog", apiCatalog);
            result.put("page", root.path("page").asInt(safePage));
            result.put("hasMore", root.path("has_more").asBoolean(false));
            result.put("nextPage", root.path("next_page").isNull() ? null : root.path("next_page").asInt());
            result.put("total", root.path("total").asInt(voices.size()));
            result.put("count", voices.size());
            result.put("voices", voices);
            return ResponseEntity.ok(result);
        } catch (Exception e) {
            List<Map<String, Object>> fallback = new ArrayList<>();
            loadCatalogResource(fallbackFile, providerKey, fallback);
            Map<String, Object> result = new java.util.LinkedHashMap<>();
            result.put("status", "fallback");
            result.put("source", "local");
            result.put("catalog", apiCatalog);
            result.put("page", 1);
            result.put("hasMore", false);
            result.put("total", fallback.size());
            result.put("count", fallback.size());
            result.put("voices", fallback);
            result.put("warning", "Không kết nối được 11labs.id.vn (" + e.getMessage() + "), đang dùng danh sách offline.");
            return ResponseEntity.ok(result);
        }
    }

    private static void appendQueryParam(StringBuilder sb, String key, String val) {
        if (val == null || val.isBlank()) return;
        sb.append('&').append(key).append('=')
                .append(java.net.URLEncoder.encode(val.trim(), java.nio.charset.StandardCharsets.UTF_8));
    }

    private static String firstNonBlank(JsonNode node, String... keys) {
        if (node == null || !node.isObject()) return "";
        for (String k : keys) {
            if (node.has(k) && !node.get(k).isNull()) {
                String s = node.get(k).asText("").trim();
                if (!s.isEmpty()) return s;
            }
        }
        return "";
    }

    private static String normalizeLangCode(String raw, String providerKey) {
        if (raw == null || raw.isBlank()) {
            return "vieoffine".equals(providerKey) ? "vi" : "en";
        }
        String s = raw.trim().toLowerCase();
        if (s.equals("vi") || s.startsWith("vi-") || s.startsWith("vi_") || s.contains("viet")) return "vi";
        if (s.equals("en") || s.startsWith("en-") || s.startsWith("en_") || s.contains("english")) return "en";
        return s;
    }

    private static boolean isAllowedSampleHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase();
        return h.equals("api.vieneu.io")
                || h.equals("storage.googleapis.com")
                || h.equals("tool.thienphuads.com")
                || h.equals("api.elevenlabs.io")
                || h.endsWith(".elevenlabs.io")
                || h.equals("11labs.id.vn")
                || h.endsWith(".11labs.id.vn")
                || h.equals("vbee.vn")
                || h.endsWith(".vbee.vn")
                || h.equals("vbee.ai")
                || h.endsWith(".vbee.ai")
                || h.endsWith(".amazonaws.com")
                || h.endsWith(".cloudfront.net");
    }

    @GetMapping("/voices/catalog/sample")
    public ResponseEntity<?> proxyVoiceSample(@RequestParam("url") String url) {
        if (url == null || !url.startsWith("https://")) {
            return ResponseEntity.badRequest().body(Map.of("error", "URL audio mẫu không hợp lệ."));
        }
        try {
            URI uri = URI.create(url);
            if (!isAllowedSampleHost(uri.getHost())) {
                return ResponseEntity.badRequest().body(Map.of("error", "Host audio mẫu chưa được cho phép: " + uri.getHost()));
            }
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(uri)
                    .timeout(Duration.ofSeconds(15))
                    .header("User-Agent", "Mozilla/5.0")
                    .GET()
                    .build();
            HttpResponse<byte[]> resp = sampleHttpClient.send(req, HttpResponse.BodyHandlers.ofByteArray());
            if (resp.statusCode() < 200 || resp.statusCode() >= 300 || resp.body() == null || resp.body().length == 0) {
                return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                        .body(Map.of("error", "Không tải được audio mẫu (HTTP " + resp.statusCode() + ")."));
            }
            String ct = resp.headers().firstValue("content-type").orElse("audio/mpeg");
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType(ct))
                    .body(resp.body());
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(Map.of("error", "Lỗi tải audio mẫu từ máy chủ: " + e.getMessage()));
        }
    }

    @PostMapping(value = "/voices/clone", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> cloneVoice(
            @RequestParam("name") String name,
            @RequestParam(value = "description", required = false, defaultValue = "") String description,
            @RequestParam(value = "denoise", required = false, defaultValue = "true") boolean denoise,
            @RequestParam("file") MultipartFile file
    ) {
        String cleanName = name == null ? "" : name.trim();
        if (cleanName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Hãy đặt tên cho giọng."));
        }
        if (cleanName.length() > 40) {
            return ResponseEntity.badRequest().body(Map.of("error", "Tên giọng tối đa 40 ký tự."));
        }
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng chọn file âm thanh mẫu (.wav)."));
        }
        try {
            VieOffineOnnxEngine.EnrolledVoice enrolled = engine.enrollVoice(file.getBytes(), denoise);
            List<Double> embList = new ArrayList<>(enrolled.speakerEmb().length);
            for (float x : enrolled.speakerEmb()) {
                embList.add(Math.round(x * 1_000_000.0) / 1_000_000.0);
            }
            // Trả thẳng vector giọng cho trình duyệt lưu vào IndexedDB trên máy user (không ghi đĩa server)
            return ResponseEntity.ok(Map.of(
                    "id", cleanName,
                    "name", cleanName,
                    "description", (description == null || description.isBlank()) ? "giọng đã lưu" : description.trim(),
                    "gender", "",
                    "isSaved", true,
                    "denoised", denoise && denoiserEngine.isAvailable(),
                    "engine", "vieoffine",
                    "speaker_emb", embList,
                    "codes", enrolled.refCodes() != null ? enrolled.refCodes() : new long[0][0]
            ));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi clone giọng nói: " + e.getMessage()));
        }
    }

    @PostMapping(value = "/audio/denoise", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> denoiseAudio(@RequestParam("file") MultipartFile file) {
        if (!denoiserEngine.isAvailable()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("error", "Model lọc tạp âm AI (denoiser.onnx) chưa được nạp."));
        }
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng chọn file âm thanh cần lọc tạp âm."));
        }
        try {
            byte[] cleanWav = denoiserEngine.denoiseWav(file.getBytes());
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType("audio/wav"))
                    .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"vieoffine-denoised-48k.wav\"")
                    .body(cleanWav);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi lọc tạp âm AI: " + e.getMessage()));
        }
    }

    @PostMapping(value = "/audio/separate", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> separateVoice(
            @RequestParam("file") MultipartFile file,
            @RequestParam(value = "passes", required = false, defaultValue = "1") int passes
    ) {
        if (!denoiserEngine.isAvailable()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("error", "Model AI tách giọng (denoiser.onnx) chưa được nạp."));
        }
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng chọn file âm thanh hoặc video cần tách giọng."));
        }
        long t0 = System.currentTimeMillis();
        try {
            AudioProcessor.MonoAudio decoded = AudioProcessor.decodeWav(file.getBytes());
            float[] orig = AudioProcessor.resample(decoded.samples(), decoded.sampleRate(), DenoiserOnnxEngine.SAMPLE_RATE);
            int numPasses = Math.max(1, Math.min(2, passes));
            float[] vocals = orig;
            for (int p = 0; p < numPasses; p++) {
                vocals = denoiserEngine.denoise48k(vocals);
            }

            int len = Math.min(orig.length, vocals.length);
            float[] bg = new float[len];
            float bgPeak = 1e-6f;
            for (int i = 0; i < len; i++) {
                float d = orig[i] - vocals[i];
                bg[i] = d;
                float a = Math.abs(d);
                if (a > bgPeak) bgPeak = a;
            }
            if (bgPeak > 0.96f) {
                float g = 0.96f / bgPeak;
                for (int i = 0; i < len; i++) bg[i] *= g;
            }

            byte[] vocalsWav = WavEncoder.encodePcm16(vocals, DenoiserOnnxEngine.SAMPLE_RATE);
            byte[] bgWav = WavEncoder.encodePcm16(bg, DenoiserOnnxEngine.SAMPLE_RATE);
            double durationSec = (double) len / DenoiserOnnxEngine.SAMPLE_RATE;

            Map<String, Object> out = new java.util.LinkedHashMap<>();
            out.put("vocalsBase64", java.util.Base64.getEncoder().encodeToString(vocalsWav));
            out.put("backgroundBase64", java.util.Base64.getEncoder().encodeToString(bgWav));
            out.put("sampleRate", DenoiserOnnxEngine.SAMPLE_RATE);
            out.put("durationSec", Math.round(durationSec * 100.0) / 100.0);
            out.put("passes", numPasses);
            out.put("elapsedMs", System.currentTimeMillis() - t0);
            return ResponseEntity.ok(out);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi tách giọng nói AI: " + e.getMessage()));
        }
    }

    @GetMapping("/stt/status")
    public Map<String, Object> sttStatus() {
        return Map.of(
                "available", soundTextEngine.isAvailable(),
                "gipformerAvailable", soundTextEngine.isGipformerAvailable(),
                "senseVoiceAvailable", soundTextEngine.isSenseVoiceAvailable(),
                "sileroVadAvailable", soundTextEngine.isSileroVadAvailable(),
                "translateAvailable", soundTextEngine.isTranslateAvailable(),
                "engine", soundTextEngine.getEngineSummary()
        );
    }

    /**
     * Endpoint Realtime siêu tốc (~100-250ms, trễ 1-2s giống SoundText) cho cả Partial (đang nói) và Final (chốt câu).
     */
    @PostMapping(value = "/stt/realtime", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> transcribeRealtime(
            @RequestParam("file") MultipartFile file,
            @RequestParam(value = "language", required = false, defaultValue = "vi") String language,
            @RequestParam(value = "final", required = false, defaultValue = "true") boolean isFinal,
            @RequestParam(value = "translateToVi", required = false, defaultValue = "true") boolean translateToVi
    ) {
        if (!soundTextEngine.isAvailable()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("error", "Mô hình SoundText ASR chưa được nạp trong models/soundtext."));
        }
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Chưa có dữ liệu âm thanh."));
        }
        try {
            SoundTextAsrEngine.RealtimeChunkResult r = soundTextEngine.transcribeRealtimeChunk(
                    file.getBytes(), language, isFinal, translateToVi);
            Map<String, Object> out = new java.util.LinkedHashMap<>();
            out.put("text", r.text());
            out.put("viText", r.viText());
            out.put("detectedLanguage", r.detectedLanguage());
            out.put("isFinal", r.isFinal());
            out.put("elapsedMs", r.elapsedMs());
            out.put("engine", r.engine());
            return ResponseEntity.ok(out);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi nhận diện Realtime: " + e.getMessage()));
        }
    }

    /**
     * Endpoint trích xuất chữ trong Video / Audio (Silero VAD v5 + Gipformer-65M / SenseVoiceSmall + S1/S2 + Dịch VI).
     */
    @PostMapping(value = "/stt/video", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> transcribeVideo(
            @RequestParam("file") MultipartFile file,
            @RequestParam(value = "language", required = false, defaultValue = "vi") String language,
            @RequestParam(value = "translateToVi", required = false, defaultValue = "true") boolean translateToVi,
            @RequestParam(value = "denoise", required = false, defaultValue = "false") boolean denoise,
            @RequestParam(value = "diarize", required = false, defaultValue = "true") boolean diarize
    ) {
        if (!soundTextEngine.isAvailable()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("error", "Mô hình SoundText ASR chưa được nạp trong models/soundtext."));
        }
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng gửi file âm thanh WAV từ video/audio."));
        }
        try {
            SoundTextAsrEngine.TranscriptResult res = soundTextEngine.transcribeVideoOrAudio(
                    file.getBytes(), language, translateToVi, denoise, diarize);
            List<Map<String, Object>> segs = new ArrayList<>();
            for (SoundTextAsrEngine.TranscriptSegment s : res.segments()) {
                Map<String, Object> m = new java.util.LinkedHashMap<>();
                m.put("startMs", s.startMs());
                m.put("endMs", s.endMs());
                m.put("start", s.startMs() / 1000.0);
                m.put("end", s.endMs() / 1000.0);
                m.put("speaker", s.speaker());
                m.put("text", s.text());
                m.put("viText", s.viText());
                segs.add(m);
            }
            Map<String, Object> out = new java.util.LinkedHashMap<>();
            out.put("text", res.text());
            out.put("viText", res.viText());
            out.put("detectedLanguage", res.detectedLanguage());
            out.put("segments", segs);
            out.put("durationSec", res.durationSec());
            out.put("elapsedMs", res.elapsedMs());
            out.put("engine", res.engine());
            out.put("usedSileroVad", res.usedSileroVad());
            out.put("usedDenoiser", res.usedDenoiser());
            out.put("speakerCount", res.speakerCount());
            return ResponseEntity.ok(out);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi trích xuất chữ trong Video/Audio: " + e.getMessage()));
        }
    }

    public record TranslateBatchRequest(List<String> texts, String sourceLang, String mode) {}

    @PostMapping("/stt/translate")
    public ResponseEntity<?> translateBatch(@RequestBody TranslateBatchRequest req) {
        if (req == null || req.texts() == null || req.texts().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Không có câu nào cần dịch."));
        }
        String mode = req.mode() != null ? req.mode().trim().toLowerCase() : "offline";
        String sl = (req.sourceLang() != null && !req.sourceLang().isBlank()) ? req.sourceLang().split("-")[0] : "auto";
        List<String> translated = new ArrayList<>(req.texts().size());

        try {
            if ("online".equals(mode)) {
                for (String t : req.texts()) {
                    String s = t == null ? "" : t.trim();
                    if (s.isEmpty()) {
                        translated.add("");
                        continue;
                    }
                    translated.add(translateViaGoogleFree(s, sl));
                }
            } else {
                if (!opusMtEngine.isAvailable()) {
                    return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                            .body(Map.of("error", "Model dịch Offline (opus-mt-en-vi) chưa được nạp."));
                }
                for (String t : req.texts()) {
                    String s = t == null ? "" : t.trim();
                    translated.add(s.isEmpty() ? "" : opusMtEngine.translateEnToVi(s));
                }
            }
            return ResponseEntity.ok(Map.of("translations", translated, "mode", mode));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi dịch sang Tiếng Việt: " + e.getMessage()));
        }
    }

    private String translateViaGoogleFree(String text, String sourceLang) throws Exception {
        String encoded = java.net.URLEncoder.encode(text, StandardCharsets.UTF_8);
        String url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl="
                + (sourceLang.isBlank() ? "auto" : sourceLang) + "&tl=vi&dt=t&q=" + encoded;
        HttpRequest httpReq = HttpRequest.newBuilder()
                .uri(URI.create(url))
                .timeout(Duration.ofSeconds(15))
                .header("User-Agent", "Mozilla/5.0")
                .GET()
                .build();
        HttpResponse<String> resp = sampleHttpClient.send(httpReq, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (resp.statusCode() != 200) {
            throw new RuntimeException("Google Translate HTTP " + resp.statusCode());
        }
        JsonNode arr = objectMapper.readTree(resp.body());
        StringBuilder sb = new StringBuilder();
        JsonNode sentences = arr.get(0);
        if (sentences != null && sentences.isArray()) {
            for (JsonNode part : sentences) {
                if (part.isArray() && part.size() > 0 && part.get(0).isTextual()) {
                    sb.append(part.get(0).asText());
                }
            }
        }
        return sb.toString().trim();
    }

    @DeleteMapping("/voices/{name}")
    public ResponseEntity<?> deleteVoice(@PathVariable("name") String name) {
        try {
            voicesRepository.deleteUserVoice(name);
            return ResponseEntity.ok(Map.of("deleted", name));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi xoá giọng: " + e.getMessage()));
        }
    }

    @PostMapping("/tts")
    public ResponseEntity<?> synthesize(@RequestBody TtsRequest req) {
        if (req.text() == null || req.text().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng nhập văn bản cần đọc."));
        }
        if (req.voice() == null || req.voice().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng chọn giọng đọc."));
        }

        try {
            List<SoundEffectSynthesizer.Segment> segments = SoundEffectSynthesizer.splitSegments(req.text());
            if (segments.isEmpty()) {
                return ResponseEntity.badRequest().body(Map.of("error", "Văn bản không có nội dung hợp lệ."));
            }

            boolean useOmniVoice = "omnivoice".equalsIgnoreCase(req.engine());
            boolean isPiper = !useOmniVoice && piperEngine.supportsVoice(req.voice());
            UserVoicesRepository.SavedVoice vieVoice = null;
            if (!isPiper) {
                if (req.customVoice() != null && req.customVoice().speaker_emb() != null && req.customVoice().speaker_emb().length > 0) {
                    long[][] refCodes = (req.customVoice().codes() != null && req.customVoice().codes().length > 0)
                            ? req.customVoice().codes()
                            : null;
                    vieVoice = new UserVoicesRepository.SavedVoice(
                            req.voice(), "giọng trên máy user", "", true, null,
                            req.customVoice().speaker_emb(), refCodes
                    );
                } else {
                    Optional<UserVoicesRepository.SavedVoice> voiceOpt = voicesRepository.findById(req.voice());
                    if (voiceOpt.isEmpty() && !useOmniVoice) {
                        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                                .body(Map.of("error", "Không tìm thấy giọng '" + req.voice() + "'"));
                    }
                    vieVoice = voiceOpt.orElse(null);
                }
            }
            String styleKey = (req.style() != null && !req.style().isBlank()) ? req.style().trim().toLowerCase() : "tu_nhien";
            double baseTemp = req.temperature() != null ? req.temperature() : 0.8;
            double temp = switch (styleKey) {
                case "tin_tuc" -> Math.min(baseTemp, 0.62);
                case "buon_cham" -> Math.min(baseTemp, 0.65);
                case "thi_tham" -> Math.min(baseTemp, 0.55);
                case "vui_ve" -> Math.max(baseTemp, 0.98);
                case "kich_tinh" -> Math.max(baseTemp, 1.05);
                default -> baseTemp;
            };
            double topP = switch (styleKey) {
                case "tin_tuc", "buon_cham" -> 0.90;
                case "thi_tham" -> 0.88;
                case "vui_ve", "kich_tinh" -> 0.97;
                default -> 0.95;
            };

            List<byte[]> wavParts = new ArrayList<>(segments.size());
            for (SoundEffectSynthesizer.Segment seg : segments) {
                if (seg.isSfx()) {
                    float[] sfxPcm = SoundEffectSynthesizer.synthesize(seg.value());
                    wavParts.add(WavEncoder.encodePcm16(sfxPcm, SoundEffectSynthesizer.SAMPLE_RATE));
                } else if (useOmniVoice) {
                    String omniGender = inferOmniGender(req.voice(), vieVoice);
                    String omniStyle = switch (styleKey) {
                        case "doc_truyen" -> "storytelling";
                        case "kich_tinh" -> "dramatic";
                        case "buon_cham" -> "calm";
                        case "vui_ve" -> "cheerful";
                        case "thi_tham" -> "whisper";
                        case "tin_tuc" -> "news";
                        default -> "natural";
                    };
                    OmniVoiceDesignEngine.VoiceDesignParams params = new OmniVoiceDesignEngine.VoiceDesignParams(
                            seg.value(),
                            "vi",
                            omniGender,
                            "middle_aged",
                            "medium",
                            omniStyle,
                            "",
                            "",
                            vieVoice != null && vieVoice.description() != null ? vieVoice.description() : "",
                            1.0,
                            null,
                            20,
                            2.5,
                            false,
                            true,
                            true
                    );
                    wavParts.add(omniVoiceEngine.synthesizeDesign(params).wavBytes());
                } else {
                    byte[] speechWav = isPiper
                            ? piperEngine.synthesizeWav(seg.value(), req.voice())
                            : engine.synthesizeWav(seg.value(), vieVoice, temp, 25, topP, styleKey);
                    wavParts.add(speechWav);
                }
            }

            byte[] finalWav = SoundEffectSynthesizer.joinWavBytes(wavParts, 80);
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType("audio/wav"))
                    .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"vieoffine-standalone.wav\"")
                    .body(finalWav);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi tổng hợp giọng nói: " + e.getMessage()));
        }
    }

    private static String inferOmniGender(String voiceId, UserVoicesRepository.SavedVoice vieVoice) {
        String g = vieVoice != null && vieVoice.gender() != null ? vieVoice.gender().trim().toLowerCase() : "";
        if (g.contains("female") || g.contains("nữ") || g.contains("nu")) return "female";
        if (g.contains("male") || g.contains("nam")) return "male";
        String idLow = voiceId != null ? voiceId.toLowerCase() : "";
        if (idLow.contains("female") || idLow.contains("linh") || idLow.contains("mai") || idLow.contains("huong") || idLow.contains("ngoc")) {
            return "female";
        }
        return "male";
    }

    public record OmniVoiceDesignRequest(
            String text,
            String language,
            String gender,
            String age,
            String pitch,
            String style,
            String enAccent,
            String zhDialect,
            String instruct,
            Double speed,
            Double durationSec,
            Integer numStep,
            Double guidanceScale,
            Boolean denoise,
            Boolean preprocessPrompt,
            Boolean postprocessOutput
    ) {}

    @GetMapping("/omnivoice/status")
    public Map<String, Object> omniVoiceStatus() {
        return omniVoiceEngine.getStatus();
    }

    @PostMapping("/omnivoice/design")
    public ResponseEntity<?> omniVoiceDesign(@RequestBody OmniVoiceDesignRequest req) {
        if (req == null || req.text() == null || req.text().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "⚠️ Vui lòng nhập văn bản cần đọc trước khi tạo giọng nói."));
        }
        try {
            OmniVoiceDesignEngine.VoiceDesignParams params = new OmniVoiceDesignEngine.VoiceDesignParams(
                    req.text(),
                    req.language() != null ? req.language() : "Auto",
                    req.gender() != null ? req.gender() : "Auto",
                    req.age() != null ? req.age() : "Auto",
                    req.pitch() != null ? req.pitch() : "Auto",
                    req.style() != null ? req.style() : "Auto",
                    req.enAccent() != null ? req.enAccent() : "Auto",
                    req.zhDialect() != null ? req.zhDialect() : "Auto",
                    req.instruct() != null ? req.instruct() : "",
                    req.speed() != null ? req.speed() : 1.0,
                    (req.durationSec() != null && req.durationSec() > 0) ? req.durationSec() : null,
                    req.numStep() != null ? req.numStep() : 32,
                    req.guidanceScale() != null ? req.guidanceScale() : 2.0,
                    req.denoise() == null || req.denoise(),
                    req.preprocessPrompt() == null || req.preprocessPrompt(),
                    req.postprocessOutput() == null || req.postprocessOutput()
            );
            OmniVoiceDesignEngine.OmniVoiceSynthesisResult res = omniVoiceEngine.synthesizeDesign(params);
            return ResponseEntity.ok(buildOmniVoiceResponseMap(res));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "❌ Lỗi thiết kế giọng nói OmniVoice: " + e.getMessage()));
        }
    }

    @PostMapping(value = "/omnivoice/clone", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> omniVoiceClone(
            @RequestParam("file") MultipartFile file,
            @RequestParam("text") String text,
            @RequestParam(value = "refText", required = false, defaultValue = "") String refText,
            @RequestParam(value = "language", required = false, defaultValue = "Auto") String language,
            @RequestParam(value = "instruct", required = false, defaultValue = "") String instruct,
            @RequestParam(value = "speed", required = false, defaultValue = "1.0") double speed,
            @RequestParam(value = "durationSec", required = false) Double durationSec,
            @RequestParam(value = "numStep", required = false, defaultValue = "32") int numStep,
            @RequestParam(value = "guidanceScale", required = false, defaultValue = "2.0") double guidanceScale,
            @RequestParam(value = "denoise", required = false, defaultValue = "true") boolean denoise,
            @RequestParam(value = "preprocessPrompt", required = false, defaultValue = "true") boolean preprocessPrompt,
            @RequestParam(value = "postprocessOutput", required = false, defaultValue = "true") boolean postprocessOutput
    ) {
        if (text == null || text.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "⚠️ Vui lòng nhập văn bản cần đọc."));
        }
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "⚠️ Vui lòng tải lên hoặc ghi âm một đoạn giọng mẫu (3–10 giây)."));
        }
        try {
            OmniVoiceDesignEngine.VoiceDesignParams params = new OmniVoiceDesignEngine.VoiceDesignParams(
                    text,
                    language,
                    "Auto", "Auto", "Auto", "Auto", "Auto", "Auto",
                    instruct,
                    speed,
                    (durationSec != null && durationSec > 0) ? durationSec : null,
                    numStep,
                    guidanceScale,
                    denoise,
                    preprocessPrompt,
                    postprocessOutput
            );
            OmniVoiceDesignEngine.OmniVoiceSynthesisResult res = omniVoiceEngine.synthesizeClone(
                    file.getBytes(), refText, params
            );
            return ResponseEntity.ok(buildOmniVoiceResponseMap(res));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "❌ Lỗi nhân bản giọng nói OmniVoice: " + e.getMessage()));
        }
    }

    private Map<String, Object> buildOmniVoiceResponseMap(OmniVoiceDesignEngine.OmniVoiceSynthesisResult res) {
        List<Double> embList = new ArrayList<>();
        if (res.speakerEmb() != null) {
            for (float x : res.speakerEmb()) {
                embList.add(Math.round(x * 1_000_000.0) / 1_000_000.0);
            }
        }
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("audioBase64", java.util.Base64.getEncoder().encodeToString(res.wavBytes()));
        out.put("sampleRate", res.sampleRate());
        out.put("durationSec", res.durationSec());
        out.put("elapsedMs", res.elapsedMs());
        out.put("instructPrompt", res.instructPrompt());
        out.put("baseVoiceSummary", res.baseVoiceSummary());
        out.put("autoRefText", res.autoRefText() != null ? res.autoRefText() : "");
        out.put("detectedLanguage", res.detectedLanguage());
        out.put("speaker_emb", embList);
        out.put("codes", res.refCodes() != null ? res.refCodes() : new long[0][0]);
        return out;
    }

    // ==================== PRO VIDEO DUBBING STUDIO ENDPOINTS ====================

    public record FetchVideoLinkRequest(String url, String cookieMode) {}

    @GetMapping("/dub/status")
    public Map<String, Object> dubStudioStatus() {
        return Map.of(
                "ai", aiScriptRewriteService.status(),
                "ytDlpAvailable", videoLinkFetcherService.isYtDlpAvailable(),
                "hasCookiesFile", videoLinkFetcherService.hasCookiesFile(),
                "sttAvailable", soundTextEngine.isAvailable(),
                "denoiserAvailable", denoiserEngine.isAvailable()
        );
    }

    @PostMapping(value = "/dub/cookies", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> uploadYtDlpCookies(@RequestParam("file") MultipartFile file) {
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng chọn file cookies.txt hợp lệ."));
        }
        try {
            var savedPath = videoLinkFetcherService.saveCookiesFile(file.getBytes());
            return ResponseEntity.ok(Map.of(
                    "saved", true,
                    "hasCookiesFile", true,
                    "path", savedPath.toString()
            ));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi lưu cookies.txt: " + e.getMessage()));
        }
    }

    @PostMapping("/dub/fetch-video")
    public ResponseEntity<?> fetchVideoFromLink(@RequestBody FetchVideoLinkRequest req) {
        if (req == null || req.url() == null || req.url().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng nhập đường dẫn (URL) video cần tải."));
        }
        try {
            VideoLinkFetcherService.FetchedVideo vid = videoLinkFetcherService.fetchVideo(req.url(), req.cookieMode());
            String encName = java.net.URLEncoder.encode(vid.fileName(), StandardCharsets.UTF_8).replace("+", "%20");
            String encTitle = java.net.URLEncoder.encode(vid.title() != null ? vid.title() : vid.fileName(), StandardCharsets.UTF_8).replace("+", "%20");
            ResponseEntity.BodyBuilder builder = ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType(vid.contentType()))
                    .header("X-Video-Filename", encName)
                    .header("X-Video-Title", encTitle)
                    .header("X-Video-Resolver", vid.resolver());
            if (vid.audioToken() != null && !vid.audioToken().isBlank()) {
                builder.header("X-Separate-Audio-Token", vid.audioToken());
            }
            return builder.body(vid.bytes());
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(Map.of("error", "Không tải được video từ link: " + e.getMessage()));
        }
    }

    @GetMapping("/dub/fetched-audio/{token}")
    public ResponseEntity<?> getFetchedSeparateAudio(@PathVariable("token") String token) {
        Optional<VideoLinkFetcherService.CachedAudio> opt = videoLinkFetcherService.consumeCachedAudio(token);
        if (opt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Không tìm thấy luồng âm thanh tạm thời."));
        }
        VideoLinkFetcherService.CachedAudio audio = opt.get();
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(audio.contentType()))
                .body(audio.bytes());
    }

    @PostMapping("/dub/ai-rewrite")
    public ResponseEntity<?> rewriteDubbingScriptWithAi(@RequestBody AiScriptRewriteService.RewriteRequest req) {
        try {
            AiScriptRewriteService.RewriteResult r = aiScriptRewriteService.rewrite(req);
            return ResponseEntity.ok(Map.of(
                    "content", r.content(),
                    "cleanSrt", r.cleanSrt(),
                    "providerUsed", r.providerUsed(),
                    "modelUsed", r.modelUsed(),
                    "elapsedMs", r.elapsedMs()
            ));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(Map.of("error", "Lỗi gọi AI viết lại kịch bản: " + e.getMessage()));
        }
    }

    public record GpuToggleRequest(String engine, Boolean useGpu, Integer deviceId) {}

    @GetMapping("/hardware/status")
    public Map<String, Object> hardwareStatus() {
        return buildHardwareStatusMap();
    }

    @PostMapping("/hardware/gpu")
    public ResponseEntity<?> toggleHardwareGpu(@RequestBody GpuToggleRequest req) {
        long t0 = System.currentTimeMillis();
        if (req == null || req.engine() == null || req.engine().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Thiếu tên engine cần chuyển CPU/GPU."));
        }
        if (req.deviceId() != null && req.deviceId() >= 0) {
            hardwareManager.setGpuDeviceId(req.deviceId());
        }
        boolean wantGpu = Boolean.TRUE.equals(req.useGpu());
        List<String> targets = new ArrayList<>();
        String raw = req.engine().trim().toLowerCase(java.util.Locale.ROOT);
        if ("all".equals(raw)) {
            targets.addAll(OnnxHardwareManager.ENGINE_KEYS);
        } else {
            for (String part : raw.split(",")) {
                String k = part.trim();
                if (OnnxHardwareManager.ENGINE_KEYS.contains(k) && !targets.contains(k)) {
                    targets.add(k);
                }
            }
        }
        if (targets.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Engine không hợp lệ: " + req.engine()));
        }

        for (String key : targets) {
            hardwareManager.setGpuPreference(key, wantGpu);
            try {
                switch (key) {
                    case "omnivoice" -> omniVoiceEngine.reloadSessions();
                    case "vieoffine" -> engine.reloadSessions();
                    case "denoiser" -> denoiserEngine.reloadSessions();
                }
            } catch (Exception e) {
                hardwareManager.markSessionFailed(key, e.getMessage());
            }
        }

        Map<String, Object> res = buildHardwareStatusMap();
        res.put("elapsedMs", System.currentTimeMillis() - t0);
        return ResponseEntity.ok(res);
    }

    private Map<String, Object> buildHardwareStatusMap() {
        Map<String, Object> engines = new java.util.LinkedHashMap<>();
        engines.put("omnivoice", buildEngineHwInfo("omnivoice", "OmniVoice FP16", Boolean.TRUE.equals(omniVoiceEngine.getStatus().get("ready"))));
        engines.put("vieoffine", buildEngineHwInfo("vieoffine", "VieOffine-TTS v3", true));
        engines.put("denoiser", buildEngineHwInfo("denoiser", "Lọc tạp âm & Tách nhạc BGM", denoiserEngine.isAvailable()));

        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("gpuAvailable", hardwareManager.isGpuAvailable());
        out.put("directMlAvailable", hardwareManager.isDirectMlAvailable());
        out.put("cudaAvailable", hardwareManager.isCudaAvailable());
        out.put("gpuName", hardwareManager.getGpuName());
        out.put("gpuDeviceId", hardwareManager.getGpuDeviceId());
        out.put("availableProviders", hardwareManager.getAvailableProviders());
        out.put("cpuOnlyEngines", List.of("stt (INT8)", "translate (INT8)", "piper", "silero_vad"));
        out.put("engines", engines);
        return out;
    }

    private Map<String, Object> buildEngineHwInfo(String key, String label, boolean ready) {
        Map<String, Object> m = new java.util.LinkedHashMap<>();
        m.put("label", label);
        m.put("useGpu", hardwareManager.isGpuEnabled(key));
        m.put("activeDevice", hardwareManager.getActiveDevice(key));
        m.put("ready", ready);
        m.put("lastError", hardwareManager.getLastError(key));
        return m;
    }
}
