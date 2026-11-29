package com.vieoffine.standalone.engine;

import ai.onnxruntime.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.ByteBuffer;
import java.nio.FloatBuffer;
import java.nio.LongBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Engine OmniVoice 100% THUẦN JAVA 17 + ONNX Runtime (chạy độc lập, song song với VieOffineOnnxEngine).
 *
 * Chạy trực tiếp mô hình gốc k2-fsa/OmniVoice (Qwen3 28-layer Masked Diffusion Language Model
 * 8 codebooks + HiggsAudioV2Tokenizer 24 kHz 25 Hz) từ thư mục nội bộ:
 *   models/omnivoice/
 *     - omnivoice_backbone.onnx  (INT8 Qwen3 28-layer Masked Diffusion LLM)
 *     - higgs_encode.onnx        (HiggsAudioV2 Audio Tokenizer Encoder 24 kHz -> 8xT)
 *     - higgs_decode.onnx        (HiggsAudioV2 Audio Tokenizer Decoder 8xT -> 24 kHz)
 *     - tokenizer.json           (Qwen3 ByteLevel BPE 151,676 tokens + special tokens)
 *     - lang_id_name_map.tsv     (647 ngôn ngữ ISO)
 *     - config.json
 *
 * Không phụ thuộc vào D:\Project\OmniVoice, không cần Python và không dùng lại VieOffineOnnxEngine.
 */
@Service
public class OmniVoiceDesignEngine {

    private static final Logger log = LoggerFactory.getLogger(OmniVoiceDesignEngine.class);

    public static final int SAMPLE_RATE = 24_000;
    public static final int FRAME_RATE = 25;
    public static final int HOP_LENGTH = 960; // 24000 / 25
    public static final int NUM_CODEBOOKS = 8;
    public static final int AUDIO_VOCAB_SIZE = 1025;
    public static final int AUDIO_MASK_ID = 1024;

    private static final double T_SHIFT = 0.1;
    private static final double LAYER_PENALTY_FACTOR = 5.0;
    private static final double POSITION_TEMPERATURE = 5.0;

    private static final Pattern NONVERBAL_PATTERN = Pattern.compile(
            "\\[(laughter|sigh|confirmation-en|question-en|question-ah|question-oh|"
                    + "question-ei|question-yi|surprise-ah|surprise-oh|surprise-wa|"
                    + "surprise-yo|dissatisfaction-hnn)\\]"
    );

    public static final List<String> SUPPORTED_TAGS = List.of(
            "[laughter]",
            "[sigh]",
            "[confirmation-en]",
            "[question-en]",
            "[question-ah]",
            "[question-oh]",
            "[question-ei]",
            "[question-yi]",
            "[surprise-ah]",
            "[surprise-oh]",
            "[surprise-wa]",
            "[surprise-yo]",
            "[dissatisfaction-hnn]"
    );

    public record VoiceDesignParams(
            String text,
            String language,
            String gender,
            String age,
            String pitch,
            String style,
            String enAccent,
            String zhDialect,
            String instruct,
            double speed,
            Double durationSec,
            int numStep,
            double guidanceScale,
            boolean denoise,
            boolean preprocessPrompt,
            boolean postprocessOutput
    ) {}

    public record OmniVoiceSynthesisResult(
            byte[] wavBytes,
            int sampleRate,
            double durationSec,
            long elapsedMs,
            String instructPrompt,
            String baseVoiceSummary,
            String autoRefText,
            String detectedLanguage,
            float[] speakerEmb,
            long[][] refCodes
    ) {}

    private final VieOffineOnnxEngine vieEngine;
    private final SoundTextAsrEngine soundTextEngine;
    private final ObjectMapper objectMapper;
    private final OnnxHardwareManager hardwareManager;
    private final String configuredOmniVoiceModelDir;
    private final int ortThreads;

    private final Object inferLock = new Object();
    private Path resolvedOmniVoiceDir;
    private Path backbonePath;
    private Path decodePath;
    private OrtEnvironment env;
    private OrtSession.SessionOptions ortOpts;
    private final List<OrtSession.SessionOptions> sessionOptsList = new ArrayList<>();
    private OrtSession sessBackbone;
    private OrtSession sessHiggsDecode;
    private OrtSession sessHiggsEncode; // Lazy-load khi dùng Voice Clone để tiết kiệm 624 MB RAM lúc khởi động
    private SimpleBpeTokenizer omniTokenizer;

    private final Map<String, String> langNameToIso = new LinkedHashMap<>();
    private final Set<String> langIsoSet = new HashSet<>();
    private volatile boolean ready = false;
    private volatile String initError = null;

    public OmniVoiceDesignEngine(
            VieOffineOnnxEngine vieEngine,
            SoundTextAsrEngine soundTextEngine,
            ObjectMapper objectMapper,
            OnnxHardwareManager hardwareManager,
            @Value("${vieoffine.omnivoice.dir:models/omnivoice}") String configuredOmniVoiceModelDir,
            @Value("${vieoffine.ort.threads:4}") int ortThreads
    ) {
        this.vieEngine = vieEngine;
        this.soundTextEngine = soundTextEngine;
        this.objectMapper = objectMapper;
        this.hardwareManager = hardwareManager;
        this.configuredOmniVoiceModelDir = configuredOmniVoiceModelDir;
        this.ortThreads = ortThreads;
    }

    @PostConstruct
    public void init() {
        resolvedOmniVoiceDir = Path.of(
                (configuredOmniVoiceModelDir == null || configuredOmniVoiceModelDir.isBlank())
                        ? "models/omnivoice"
                        : configuredOmniVoiceModelDir
        ).toAbsolutePath();

        loadLanguageMap();

        this.backbonePath = resolvedOmniVoiceDir.resolve("omnivoice_backbone.onnx");
        this.decodePath = resolvedOmniVoiceDir.resolve("higgs_decode.onnx");
        Path tokPath = resolvedOmniVoiceDir.resolve("tokenizer.json");

        if (!Files.isRegularFile(backbonePath) || !Files.isRegularFile(decodePath) || !Files.isRegularFile(tokPath)) {
            initError = "Thiếu file ONNX OmniVoice trong " + resolvedOmniVoiceDir;
            log.warn("⚠️ {}", initError);
            return;
        }

        // Nạp model trên luồng nền để không làm chậm thời gian khởi động Tomcat
        Thread loader = new Thread(() -> {
            long t0 = System.currentTimeMillis();
            try {
                log.info("📦 Đang nạp OmniVoice ONNX Engine độc lập từ {} ...", resolvedOmniVoiceDir);
                SimpleBpeTokenizer tok = SimpleBpeTokenizer.fromFile(tokPath, objectMapper);
                synchronized (inferLock) {
                    this.omniTokenizer = tok;
                    this.env = OrtEnvironment.getEnvironment();
                    loadModelSessionsLocked();
                    this.ready = true;
                    this.initError = null;
                }
                log.info("✅ OmniVoice ONNX Engine (k2-fsa/OmniVoice FP16 + HiggsAudioV2 24kHz) sẵn sàng trong {}ms ({}, {} ngôn ngữ)!",
                        System.currentTimeMillis() - t0, hardwareManager.getActiveDevice("omnivoice"), langNameToIso.size());
            } catch (Exception e) {
                initError = "Lỗi nạp OmniVoice ONNX: " + e.getMessage();
                log.error("❌ {}", initError, e);
            }
        }, "omnivoice-onnx-loader");
        loader.setDaemon(true);
        loader.start();
    }

    private void loadModelSessionsLocked() throws Exception {
        int threads = ortThreads > 0 ? ortThreads : Math.max(2, Math.min(8, Runtime.getRuntime().availableProcessors() / 2));
        OnnxHardwareManager.SessionBundle bBack = hardwareManager.createSession(env, backbonePath, threads, "omnivoice", true);
        OnnxHardwareManager.SessionBundle bDec = hardwareManager.isDirectMlAvailable()
                ? hardwareManager.createCpuSession(env, decodePath, threads, true)
                : hardwareManager.createSession(env, decodePath, threads, "omnivoice", true);
        this.sessBackbone = bBack.session();
        this.sessHiggsDecode = bDec.session();
        this.ortOpts = bBack.options();
        sessionOptsList.add(bBack.options());
        sessionOptsList.add(bDec.options());
    }

    public void reloadSessions() throws Exception {
        if (backbonePath == null || decodePath == null || !Files.isRegularFile(backbonePath)) return;
        synchronized (inferLock) {
            closeSessionsLocked();
            if (this.env == null) this.env = OrtEnvironment.getEnvironment();
            loadModelSessionsLocked();
            this.ready = true;
            this.initError = null;
        }
    }

    private void closeSessionsLocked() {
        closeQuietly(sessBackbone);
        closeQuietly(sessHiggsDecode);
        closeQuietly(sessHiggsEncode);
        sessBackbone = null;
        sessHiggsDecode = null;
        sessHiggsEncode = null;
        for (OrtSession.SessionOptions o : sessionOptsList) {
            closeQuietly(o);
        }
        sessionOptsList.clear();
        ortOpts = null;
    }

    @PreDestroy
    public void close() {
        synchronized (inferLock) {
            closeSessionsLocked();
        }
    }

    private static void closeQuietly(AutoCloseable c) {
        if (c != null) {
            try { c.close(); } catch (Exception ignored) {}
        }
    }

    private void loadLanguageMap() {
        langNameToIso.clear();
        langIsoSet.clear();
        Path tsv = resolvedOmniVoiceDir.resolve("lang_id_name_map.tsv");
        if (!Files.isRegularFile(tsv)) return;
        try {
            for (String line : Files.readAllLines(tsv, StandardCharsets.UTF_8)) {
                String t = line.trim();
                if (t.isEmpty() || t.startsWith("#")) continue;
                String[] parts = t.split("\t");
                if (parts.length >= 2) {
                    String iso = parts[0].trim();
                    String name = parts[1].trim().toLowerCase(Locale.ROOT);
                    langNameToIso.put(name, iso);
                    langIsoSet.add(iso);
                }
            }
        } catch (Exception e) {
            log.warn("Không đọc được lang_id_name_map.tsv: {}", e.getMessage());
        }
    }

    private void ensureReady() {
        if (ready && sessBackbone != null && sessHiggsDecode != null && omniTokenizer != null) {
            return;
        }
        if (initError != null) {
            throw new IllegalStateException(initError);
        }
        // Chờ tối đa 30 giây nếu luồng nạp nền đang chạy
        long deadline = System.currentTimeMillis() + 30_000L;
        while (!ready && initError == null && System.currentTimeMillis() < deadline) {
            try { Thread.sleep(200); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
        }
        if (!ready) {
            throw new IllegalStateException(initError != null ? initError : "OmniVoice ONNX Engine đang khởi tạo, vui lòng thử lại sau vài giây.");
        }
    }

    private void ensureHiggsEncodeLoaded() throws Exception {
        if (sessHiggsEncode != null) return;
        Path encPath = resolvedOmniVoiceDir.resolve("higgs_encode.onnx");
        if (!Files.isRegularFile(encPath)) {
            throw new IllegalStateException("Không tìm thấy higgs_encode.onnx trong " + resolvedOmniVoiceDir);
        }
        log.info("📦 Đang nạp HiggsAudioV2 Encoder (higgs_encode.onnx) cho OmniVoice Voice Clone...");
        int threads = ortThreads > 0 ? ortThreads : Math.max(2, Math.min(8, Runtime.getRuntime().availableProcessors() / 2));
        OnnxHardwareManager.SessionBundle b = hardwareManager.isDirectMlAvailable()
                ? hardwareManager.createCpuSession(env, encPath, threads, true)
                : hardwareManager.createSession(env, encPath, threads, "omnivoice", true);
        sessHiggsEncode = b.session();
        sessionOptsList.add(b.options());
        log.info("✅ Đã nạp HiggsAudioV2 Encoder sẵn sàng ({})!", b.activeDevice());
    }

    public Map<String, Object> getStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("engine", "OmniVoice ONNX Pure Java 17 (k2-fsa/OmniVoice FP16 + HiggsAudioV2 24kHz)");
        m.put("modelDir", resolvedOmniVoiceDir != null ? resolvedOmniVoiceDir.toString() : "models/omnivoice");
        m.put("languageCount", Math.max(600, langNameToIso.size()));
        m.put("supportedTags", SUPPORTED_TAGS);
        m.put("sampleRate", SAMPLE_RATE);
        m.put("ready", ready);
        m.put("activeDevice", hardwareManager.getActiveDevice("omnivoice"));
        m.put("gpuEnabled", hardwareManager.isGpuEnabled("omnivoice"));
        m.put("error", initError != null ? initError : "");
        return m;
    }

    /**
     * Ghép 6 thuộc tính thiết kế giọng thành chuỗi instruct chuẩn OmniVoice.
     */
    public static String buildInstruct(
            String gender,
            String age,
            String pitch,
            String style,
            String enAccent,
            String zhDialect,
            String extraInstruct
    ) {
        List<String> tokens = new ArrayList<>();
        addIfNotAuto(tokens, gender);
        addIfNotAuto(tokens, age);
        addIfNotAuto(tokens, pitch);
        addIfNotAuto(tokens, style);
        addIfNotAuto(tokens, enAccent);
        addIfNotAuto(tokens, zhDialect);
        if (extraInstruct != null && !extraInstruct.isBlank()) {
            for (String part : extraInstruct.split("[,，]")) {
                String p = part.trim();
                if (!p.isEmpty() && !"auto".equalsIgnoreCase(p)) {
                    tokens.add(p);
                }
            }
        }
        boolean hasZh = tokens.stream().anyMatch(s -> s.codePoints().anyMatch(cp -> cp >= 0x4E00 && cp <= 0x9FFF));
        return String.join(hasZh ? "，" : ", ", tokens);
    }

    private static void addIfNotAuto(List<String> list, String val) {
        if (val == null) return;
        String clean = val.trim();
        if (!clean.isEmpty() && !"auto".equalsIgnoreCase(clean)) {
            if (clean.codePoints().anyMatch(cp -> cp >= 0x4E00 && cp <= 0x9FFF)) {
                list.add(clean);
            } else {
                list.add(clean.toLowerCase(Locale.ROOT));
            }
        }
    }

    private String resolveLanguageIso(String langInput) {
        if (langInput == null || langInput.isBlank() || "Auto".equalsIgnoreCase(langInput.trim()) || "None".equalsIgnoreCase(langInput.trim())) {
            return null;
        }
        String raw = langInput.trim();
        if (langIsoSet.contains(raw)) return raw;
        String lower = raw.toLowerCase(Locale.ROOT);
        if (langNameToIso.containsKey(lower)) return langNameToIso.get(lower);
        return switch (lower) {
            case "vietnamese" -> "vi";
            case "english" -> "en";
            case "chinese" -> "zh";
            case "japanese" -> "ja";
            case "korean" -> "ko";
            case "french" -> "fr";
            case "german" -> "de";
            case "spanish" -> "es";
            default -> null;
        };
    }

    /**
     * Tổng hợp giọng nói từ chế độ Thiết kế giọng nói (Voice Design) bằng OmniVoice ONNX Engine độc lập.
     */
    public OmniVoiceSynthesisResult synthesizeDesign(VoiceDesignParams params) throws Exception {
        ensureReady();
        long t0 = System.currentTimeMillis();
        if (params.text() == null || params.text().isBlank()) {
            throw new IllegalArgumentException("Vui lòng nhập nội dung văn bản cần đọc.");
        }

        String instruct = buildInstruct(
                params.gender(), params.age(), params.pitch(),
                params.style(), params.enAccent(), params.zhDialect(), params.instruct()
        );
        String langIso = resolveLanguageIso(params.language());

        int targetLen = estimateTargetTokens(params.text(), null, null, params.speed(), params.durationSec());
        int numStep = Math.max(4, Math.min(64, params.numStep()));
        double guidanceScale = Math.max(0.0, Math.min(4.0, params.guidanceScale()));

        long[][] generatedCodes;
        float[] pcm24k;
        synchronized (inferLock) {
            generatedCodes = generateIterative(
                    params.text().trim(),
                    targetLen,
                    null,
                    null,
                    langIso,
                    instruct.isEmpty() ? null : instruct,
                    params.denoise(),
                    numStep,
                    guidanceScale
            );
            pcm24k = decodeHiggsTokens(generatedCodes);
        }

        pcm24k = postProcessOmniVoiceAudio(pcm24k, null, params.postprocessOutput());
        byte[] wavBytes = WavEncoder.encodePcm16(pcm24k, SAMPLE_RATE);
        double durSec = Math.round((pcm24k.length / (double) SAMPLE_RATE) * 100.0) / 100.0;

        // Trích xuất thêm vector giọng để người dùng có thể bấm "Lưu vào máy" dùng cho các tab khác
        float[] spkEmb = null;
        long[][] vieRefCodes = null;
        try {
            if (durSec >= 1.2 && vieEngine != null) {
                VieOffineOnnxEngine.EnrolledVoice enrolled = vieEngine.enrollVoice(wavBytes, false);
                spkEmb = enrolled.speakerEmb();
                vieRefCodes = enrolled.refCodes();
            }
        } catch (Exception ignored) {}

        String summary = String.format(Locale.US,
                "OmniVoice ONNX Java 17 (k2-fsa/OmniVoice FP16 + HiggsAudioV2 · 24 kHz · %d steps · CFG %.1f)",
                numStep, guidanceScale);

        return new OmniVoiceSynthesisResult(
                wavBytes,
                SAMPLE_RATE,
                durSec,
                System.currentTimeMillis() - t0,
                instruct.isEmpty() ? "Tự động (Auto)" : instruct,
                summary,
                null,
                langIso != null ? langIso : "auto",
                spkEmb,
                vieRefCodes
        );
    }

    /**
     * Tổng hợp giọng nói từ chế độ Nhân bản giọng nói (Voice Clone) bằng OmniVoice ONNX Engine độc lập.
     */
    public OmniVoiceSynthesisResult synthesizeClone(
            byte[] refAudioBytes,
            String refText,
            VoiceDesignParams params
    ) throws Exception {
        ensureReady();
        long t0 = System.currentTimeMillis();
        if (params.text() == null || params.text().isBlank()) {
            throw new IllegalArgumentException("Vui lòng nhập văn bản cần đọc.");
        }
        if (refAudioBytes == null || refAudioBytes.length == 0) {
            throw new IllegalArgumentException("Vui lòng tải lên hoặc thu âm giọng mẫu (3–10 giây).");
        }

        String langIso = resolveLanguageIso(params.language());

        // 1. Tự động nhận diện nội dung giọng mẫu bằng SoundText ASR (ONNX) nếu để trống refText
        String finalRefText = (refText != null) ? refText.trim() : "";
        if (finalRefText.isEmpty() && soundTextEngine != null && soundTextEngine.isAvailable()) {
            try {
                String asrLang = "en".equals(langIso) ? "en" : ("vi".equals(langIso) ? "vi" : "auto");
                SoundTextAsrEngine.RealtimeChunkResult asr = soundTextEngine.transcribeRealtimeChunk(
                        refAudioBytes, asrLang, true, false
                );
                if (asr != null && asr.text() != null && !asr.text().isBlank()) {
                    finalRefText = asr.text().trim();
                }
            } catch (Exception e) {
                log.warn("Không tự nhận diện được ref_text của giọng mẫu: {}", e.getMessage());
            }
        }
        if (params.preprocessPrompt() && !finalRefText.isEmpty()) {
            char last = finalRefText.charAt(finalRefText.length() - 1);
            if (".!?。！？".indexOf(last) < 0) {
                finalRefText = finalRefText + ".";
            }
        }

        // 2. Tiền xử lý giọng mẫu 24 kHz & mã hóa thành token 8xT bằng higgs_encode.onnx
        AudioProcessor.MonoAudio decodedRef = AudioProcessor.decodeWav(refAudioBytes);
        float[] refWav24k = AudioProcessor.resample(decodedRef.samples(), decodedRef.sampleRate(), SAMPLE_RATE);
        double refRms = computeRms(refWav24k);
        if (refRms > 1e-6 && refRms < 0.1) {
            float gain = (float) (0.1 / refRms);
            for (int i = 0; i < refWav24k.length; i++) refWav24k[i] *= gain;
        }
        if (params.preprocessPrompt()) {
            refWav24k = AudioProcessor.trimAndCap(refWav24k, SAMPLE_RATE, 15.0);
        }
        int alignedLen = (refWav24k.length / HOP_LENGTH) * HOP_LENGTH;
        if (alignedLen < HOP_LENGTH) {
            throw new IllegalArgumentException("Audio giọng mẫu quá ngắn (cần dài ít nhất 2–10 giây).");
        }
        if (alignedLen != refWav24k.length) {
            refWav24k = Arrays.copyOf(refWav24k, alignedLen);
        }

        int numStep = Math.max(4, Math.min(64, params.numStep()));
        double guidanceScale = Math.max(0.0, Math.min(4.0, params.guidanceScale()));
        String instruct = (params.instruct() != null && !params.instruct().isBlank()) ? params.instruct().trim() : null;

        long[][] refCodes;
        long[][] generatedCodes;
        float[] pcm24k;
        synchronized (inferLock) {
            ensureHiggsEncodeLoaded();
            refCodes = encodeHiggsAudio(refWav24k); // [8, T_ref]
            int targetLen = estimateTargetTokens(params.text(), finalRefText, refCodes[0].length, params.speed(), params.durationSec());
            generatedCodes = generateIterative(
                    params.text().trim(),
                    targetLen,
                    finalRefText.isEmpty() ? null : finalRefText,
                    refCodes,
                    langIso,
                    instruct,
                    params.denoise(),
                    numStep,
                    guidanceScale
            );
            pcm24k = decodeHiggsTokens(generatedCodes);
        }

        pcm24k = postProcessOmniVoiceAudio(pcm24k, refRms, params.postprocessOutput());
        byte[] wavBytes = WavEncoder.encodePcm16(pcm24k, SAMPLE_RATE);
        double durSec = Math.round((pcm24k.length / (double) SAMPLE_RATE) * 100.0) / 100.0;

        float[] spkEmb = null;
        long[][] vieRefCodes = null;
        try {
            if (vieEngine != null) {
                VieOffineOnnxEngine.EnrolledVoice enrolled = vieEngine.enrollVoice(refAudioBytes, params.denoise());
                spkEmb = enrolled.speakerEmb();
                vieRefCodes = enrolled.refCodes();
            }
        } catch (Exception ignored) {}

        String summary = String.format(Locale.US,
                "OmniVoice ONNX Java 17 Clone (k2-fsa/OmniVoice FP16 + HiggsAudioV2 · 24 kHz · %d steps · CFG %.1f)",
                numStep, guidanceScale);

        return new OmniVoiceSynthesisResult(
                wavBytes,
                SAMPLE_RATE,
                durSec,
                System.currentTimeMillis() - t0,
                instruct != null ? instruct : "Nhân bản nguyên gốc (Zero-shot Clone)",
                summary,
                finalRefText,
                langIso != null ? langIso : "auto",
                spkEmb,
                vieRefCodes
        );
    }

    // =========================================================================
    // OMNIVOICE MASKED DIFFUSION ITERATIVE DECODING (PURE JAVA 17 + ONNX)
    // =========================================================================

    private long[][] generateIterative(
            String text,
            int targetLen,
            String refText,
            long[][] refAudioTokens,
            String langIso,
            String instruct,
            boolean denoise,
            int numStep,
            double guidanceScale
    ) throws OrtException {
        // 1. Style tokens: <|denoise|> + <|lang_start|>...<|lang_end|> + <|instruct_start|>...<|instruct_end|>
        StringBuilder styleSb = new StringBuilder();
        if (denoise && refAudioTokens != null) {
            styleSb.append("<|denoise|>");
        }
        styleSb.append("<|lang_start|>").append(langIso != null ? langIso : "None").append("<|lang_end|>");
        styleSb.append("<|instruct_start|>").append(instruct != null ? instruct : "None").append("<|instruct_end|>");
        long[] styleIds = omniTokenizer.encode(styleSb.toString());

        // 2. Text tokens với 13 Supported non-verbal tags tách riêng chuẩn OmniVoice
        String fullText = combineText(text, refText);
        String wrappedText = "<|text_start|>" + fullText + "<|text_end|>";
        long[] textIds = tokenizeWithNonverbalTags(wrappedText);

        int refLen = (refAudioTokens != null && refAudioTokens.length == NUM_CODEBOOKS) ? refAudioTokens[0].length : 0;
        int prefixLen = styleIds.length + textIds.length;
        int cLen = prefixLen + refLen + targetLen;
        int uLen = targetLen;
        boolean useCfg = guidanceScale > 0.01;
        int batchSize = useCfg ? 2 : 1;

        long[] batchInputIds = new long[batchSize * NUM_CODEBOOKS * cLen];
        Arrays.fill(batchInputIds, AUDIO_MASK_ID);
        byte[] batchAudioMask = new byte[batchSize * cLen];
        byte[] batchAttnMask = new byte[batchSize * cLen * cLen];

        // Fill Cond (batch 0)
        for (int c = 0; c < NUM_CODEBOOKS; c++) {
            int rowOff = c * cLen;
            System.arraycopy(styleIds, 0, batchInputIds, rowOff, styleIds.length);
            System.arraycopy(textIds, 0, batchInputIds, rowOff + styleIds.length, textIds.length);
            if (refLen > 0) {
                System.arraycopy(refAudioTokens[c], 0, batchInputIds, rowOff + prefixLen, refLen);
            }
            // target tokens [prefixLen + refLen .. cLen) đã là AUDIO_MASK_ID (1024)
        }
        for (int pos = prefixLen; pos < cLen; pos++) {
            batchAudioMask[pos] = 1;
        }
        Arrays.fill(batchAttnMask, 0, cLen * cLen, (byte) 1);

        // Fill Uncond (batch 1) nếu dùng CFG
        if (useCfg) {
            int b1AudioOff = cLen;
            for (int pos = 0; pos < uLen; pos++) {
                batchAudioMask[b1AudioOff + pos] = 1;
            }
            int b1AttnOff = cLen * cLen;
            for (int q = 0; q < uLen; q++) {
                int qOff = b1AttnOff + q * cLen;
                for (int k = 0; k < uLen; k++) {
                    batchAttnMask[qOff + k] = 1;
                }
            }
            for (int p = uLen; p < cLen; p++) {
                batchAttnMask[b1AttnOff + p * cLen + p] = 1;
            }
        }

        // Lịch trình unmask từng bước theo t_shift = 0.1
        double[] timesteps = new double[numStep + 1];
        for (int s = 0; s <= numStep; s++) {
            double t = s / (double) numStep;
            timesteps[s] = T_SHIFT * t / (1.0 + (T_SHIFT - 1.0) * t);
        }
        int totalMask = targetLen * NUM_CODEBOOKS;
        int rem = totalMask;
        int[] schedule = new int[numStep];
        for (int step = 0; step < numStep; step++) {
            int k = (step == numStep - 1)
                    ? rem
                    : Math.min((int) Math.ceil(totalMask * (timesteps[step + 1] - timesteps[step])), rem);
            schedule[step] = k;
            rem -= k;
        }

        long[][] tokens = new long[NUM_CODEBOOKS][targetLen];
        for (int c = 0; c < NUM_CODEBOOKS; c++) {
            Arrays.fill(tokens[c], AUDIO_MASK_ID);
        }

        Random rng = new Random();
        int targetStartInCond = cLen - targetLen;

        // N-step Masked Diffusion loop
        for (int step = 0; step < numStep; step++) {
            int kUnmask = schedule[step];
            if (kUnmask <= 0) continue;

            float[] logitsFlat;
            try (OnnxTensor idsTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(batchInputIds), new long[]{batchSize, NUM_CODEBOOKS, cLen});
                 OnnxTensor audioMaskTensor = OnnxTensor.createTensor(env, ByteBuffer.wrap(batchAudioMask), new long[]{batchSize, cLen}, OnnxJavaType.BOOL);
                 OnnxTensor attnMaskTensor = OnnxTensor.createTensor(env, ByteBuffer.wrap(batchAttnMask), new long[]{batchSize, 1, cLen, cLen}, OnnxJavaType.BOOL);
                 OrtSession.Result res = sessBackbone.run(Map.of(
                         "input_ids", idsTensor,
                         "audio_mask", audioMaskTensor,
                         "attention_mask", attnMaskTensor
                 ))) {
                FloatBuffer fb = ((OnnxTensor) res.get(0)).getFloatBuffer();
                logitsFlat = new float[fb.remaining()];
                fb.get(logitsFlat);
            }

            // Tính predToken và score cho mọi (c, t) trong [8, targetLen]
            int gridSize = NUM_CODEBOOKS * targetLen;
            int[] predTokens = new int[gridSize];
            double[] scores = new double[gridSize];
            double[] cLp = new double[AUDIO_VOCAB_SIZE];
            double[] uLp = new double[AUDIO_VOCAB_SIZE];
            double[] combLp = new double[AUDIO_VOCAB_SIZE];

            int batchStride = NUM_CODEBOOKS * cLen * AUDIO_VOCAB_SIZE;
            int layerStride = cLen * AUDIO_VOCAB_SIZE;

            for (int c = 0; c < NUM_CODEBOOKS; c++) {
                double layerPenalty = c * LAYER_PENALTY_FACTOR;
                for (int t = 0; t < targetLen; t++) {
                    int flatIdx = c * targetLen + t;
                    if (tokens[c][t] != AUDIO_MASK_ID) {
                        scores[flatIdx] = Double.NEGATIVE_INFINITY;
                        continue;
                    }

                    int cOff = c * layerStride + (targetStartInCond + t) * AUDIO_VOCAB_SIZE;
                    logSoftmax(logitsFlat, cOff, AUDIO_VOCAB_SIZE, cLp);

                    double[] activeLp;
                    if (useCfg) {
                        int uOff = batchStride + c * layerStride + t * AUDIO_VOCAB_SIZE;
                        logSoftmax(logitsFlat, uOff, AUDIO_VOCAB_SIZE, uLp);
                        for (int v = 0; v < AUDIO_VOCAB_SIZE; v++) {
                            combLp[v] = cLp[v] + guidanceScale * (cLp[v] - uLp[v]);
                        }
                        logSoftmaxInPlace(combLp, AUDIO_VOCAB_SIZE);
                        activeLp = combLp;
                    } else {
                        activeLp = cLp;
                    }

                    // Cấm chọn lại token MASK (1024)
                    activeLp[AUDIO_MASK_ID] = Double.NEGATIVE_INFINITY;

                    int bestTok = 0;
                    double bestLogProb = Double.NEGATIVE_INFINITY;
                    for (int v = 0; v < AUDIO_MASK_ID; v++) {
                        if (activeLp[v] > bestLogProb) {
                            bestLogProb = activeLp[v];
                            bestTok = v;
                        }
                    }

                    double uRand = rng.nextDouble();
                    double gumbel = -Math.log(-Math.log(uRand + 1e-10) + 1e-10);
                    predTokens[flatIdx] = bestTok;
                    scores[flatIdx] = (bestLogProb - layerPenalty) / POSITION_TEMPERATURE + gumbel;
                }
            }

            // Chọn top-k vị trí có score cao nhất để unmask ở bước này
            Integer[] order = new Integer[gridSize];
            for (int i = 0; i < gridSize; i++) order[i] = i;
            Arrays.sort(order, (a, b) -> Double.compare(scores[b], scores[a]));

            int actualUnmask = Math.min(kUnmask, gridSize);
            for (int j = 0; j < actualUnmask; j++) {
                int idx = order[j];
                if (scores[idx] == Double.NEGATIVE_INFINITY) break;
                int c = idx / targetLen;
                int t = idx % targetLen;
                long tokVal = predTokens[idx];
                tokens[c][t] = tokVal;

                // Cập nhật trực tiếp vào Cond (batch 0) và Uncond (batch 1)
                batchInputIds[c * cLen + targetStartInCond + t] = tokVal;
                if (useCfg) {
                    batchInputIds[NUM_CODEBOOKS * cLen + c * cLen + t] = tokVal;
                }
            }
        }

        // Đảm bảo không còn token nào bằng AUDIO_MASK_ID (1024) trước khi đưa vào Higgs Decoder
        for (int c = 0; c < NUM_CODEBOOKS; c++) {
            for (int t = 0; t < targetLen; t++) {
                if (tokens[c][t] >= AUDIO_MASK_ID || tokens[c][t] < 0) {
                    tokens[c][t] = 0;
                }
            }
        }
        return tokens;
    }

    private long[][] encodeHiggsAudio(float[] wav24k) throws OrtException {
        try (OnnxTensor wavTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(wav24k), new long[]{1, 1, wav24k.length});
             OrtSession.Result res = sessHiggsEncode.run(Map.of("waveform", wavTensor))) {
            OnnxTensor outTensor = (OnnxTensor) res.get(0);
            long[] shape = outTensor.getInfo().getShape(); // [1, 8, T]
            int cDim = (int) shape[1];
            int tDim = (int) shape[2];
            LongBuffer lb = outTensor.getLongBuffer();
            long[][] codes = new long[cDim][tDim];
            for (int c = 0; c < cDim; c++) {
                for (int t = 0; t < tDim; t++) {
                    codes[c][t] = lb.get(c * tDim + t);
                }
            }
            return codes;
        }
    }

    private float[] decodeHiggsTokens(long[][] tokens) throws OrtException {
        int cDim = tokens.length;
        int tDim = tokens[0].length;
        long[] flat = new long[cDim * tDim];
        for (int c = 0; c < cDim; c++) {
            System.arraycopy(tokens[c], 0, flat, c * tDim, tDim);
        }
        try (OnnxTensor codesTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(flat), new long[]{1, cDim, tDim});
             OrtSession.Result res = sessHiggsDecode.run(Map.of("audio_codes", codesTensor))) {
            OnnxTensor outTensor = (OnnxTensor) res.get(0);
            FloatBuffer fb = outTensor.getFloatBuffer();
            float[] pcm = new float[fb.remaining()];
            fb.get(pcm);
            return pcm;
        }
    }

    private long[] tokenizeWithNonverbalTags(String text) {
        List<Long> all = new ArrayList<>();
        Matcher m = NONVERBAL_PATTERN.matcher(text);
        int lastEnd = 0;
        while (m.find()) {
            if (m.start() > lastEnd) {
                for (long id : omniTokenizer.encode(text.substring(lastEnd, m.start()))) {
                    all.add(id);
                }
            }
            for (long id : omniTokenizer.encode(m.group())) {
                all.add(id);
            }
            lastEnd = m.end();
        }
        if (lastEnd < text.length()) {
            for (long id : omniTokenizer.encode(text.substring(lastEnd))) {
                all.add(id);
            }
        }
        long[] arr = new long[all.size()];
        for (int i = 0; i < all.size(); i++) arr[i] = all.get(i);
        return arr;
    }

    private static String combineText(String text, String refText) {
        String full = (refText != null && !refText.isBlank())
                ? (refText.trim() + " " + text.trim())
                : text.trim();
        full = full.replaceAll("[\\r\\n]+", "")
                .replace('\uFF08', '(')
                .replace('\uFF09', ')')
                .replaceAll("[ \\t]+", " ");
        return full;
    }

    private static int estimateTargetTokens(String text, String refText, Integer numRefTokens, double speed, Double fixedDurationSec) {
        if (fixedDurationSec != null && fixedDurationSec > 0.2) {
            return Math.max(15, Math.min(750, (int) Math.round(fixedDurationSec * FRAME_RATE)));
        }
        String rText = (refText == null || refText.isBlank() || numRefTokens == null || numRefTokens <= 0)
                ? "Nice to meet you."
                : refText;
        int rTok = (refText == null || refText.isBlank() || numRefTokens == null || numRefTokens <= 0)
                ? 25
                : numRefTokens;

        double wTarget = phoneticWeight(text);
        double wRef = Math.max(1.0, phoneticWeight(rText));
        double est = (wTarget / wRef) * rTok;
        if (speed > 0.1 && Math.abs(speed - 1.0) > 1e-3) {
            est = est / speed;
        }
        return Math.max(18, Math.min(600, (int) Math.round(est)));
    }

    private static double phoneticWeight(String text) {
        if (text == null || text.isEmpty()) return 1.0;
        double sum = 0.0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            int type = Character.getType(c);
            if (type == Character.NON_SPACING_MARK || type == Character.COMBINING_SPACING_MARK) {
                continue;
            }
            if (Character.isWhitespace(c)) {
                sum += 0.2;
            } else if (Character.isDigit(c)) {
                sum += 3.5;
            } else if (c >= 0x4E00 && c <= 0x9FFF) {
                sum += 3.0;
            } else if (c >= 0xAC00 && c <= 0xD7AF) {
                sum += 2.5;
            } else if (c >= 0x3040 && c <= 0x30FF) {
                sum += 2.2;
            } else if (".,!?;:…-—()[]\"'".indexOf(c) >= 0) {
                sum += 0.5;
            } else {
                sum += 1.0;
            }
        }
        return Math.max(1.0, sum);
    }

    private static void logSoftmax(float[] src, int offset, int len, double[] dst) {
        double max = Double.NEGATIVE_INFINITY;
        for (int i = 0; i < len; i++) {
            double v = src[offset + i];
            if (v > max) max = v;
        }
        double sumExp = 0.0;
        for (int i = 0; i < len; i++) {
            sumExp += Math.exp(src[offset + i] - max);
        }
        double logZ = max + Math.log(sumExp);
        for (int i = 0; i < len; i++) {
            dst[i] = src[offset + i] - logZ;
        }
    }

    private static void logSoftmaxInPlace(double[] arr, int len) {
        double max = Double.NEGATIVE_INFINITY;
        for (int i = 0; i < len; i++) {
            if (arr[i] > max) max = arr[i];
        }
        double sumExp = 0.0;
        for (int i = 0; i < len; i++) {
            sumExp += Math.exp(arr[i] - max);
        }
        double logZ = max + Math.log(sumExp);
        for (int i = 0; i < len; i++) {
            arr[i] -= logZ;
        }
    }

    private static double computeRms(float[] pcm) {
        if (pcm == null || pcm.length == 0) return 0.0;
        double sum = 0.0;
        for (float v : pcm) sum += (double) v * v;
        return Math.sqrt(sum / pcm.length);
    }

    private static float[] postProcessOmniVoiceAudio(float[] pcm24k, Double refRms, boolean postprocessOutput) {
        if (pcm24k == null || pcm24k.length == 0) return pcm24k;
        float[] out = postprocessOutput ? AudioProcessor.trimAndCap(pcm24k, SAMPLE_RATE, 60.0) : Arrays.copyOf(pcm24k, pcm24k.length);
        if (out.length == 0) out = Arrays.copyOf(pcm24k, pcm24k.length);

        if (refRms != null && refRms > 1e-6 && refRms < 0.1) {
            float g = (float) (refRms / 0.1);
            for (int i = 0; i < out.length; i++) out[i] *= g;
        } else {
            float peak = 1e-6f;
            for (float v : out) {
                float a = Math.abs(v);
                if (a > peak) peak = a;
            }
            if (peak > 1e-5f) {
                float g = 0.88f / peak;
                for (int i = 0; i < out.length; i++) out[i] *= g;
            }
        }

        int fadeLen = Math.min(out.length / 8, (SAMPLE_RATE * 10) / 1000); // 10ms fade nhẹ tránh làm mờ chữ đầu
        for (int i = 0; i < fadeLen; i++) {
            float gain = (float) (0.5 * (1.0 - Math.cos(Math.PI * i / fadeLen)));
            out[i] *= gain;
            out[out.length - 1 - i] *= gain;
        }

        int leadPad = (SAMPLE_RATE * 120) / 1000; // 120ms đệm đầu tránh bị nuốt chữ đầu khi phát
        int tailPad = (SAMPLE_RATE * 80) / 1000;
        float[] padded = new float[leadPad + out.length + tailPad];
        System.arraycopy(out, 0, padded, leadPad, out.length);
        return padded;
    }
}
