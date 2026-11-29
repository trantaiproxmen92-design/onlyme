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

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;
import java.nio.LongBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Engine nhận diện giọng nói chuẩn SoundText (thuần Java 17 + ONNX Runtime CPU, siêu tốc cho Realtime & Video):
 *  - Tiếng Việt            : Gipformer 1.5 65M RNN-T INT8 (encoder + decoder + joiner, ~150ms/câu)
 *  - Anh / Nhật / Trung / Hàn / Auto : SenseVoiceSmall INT8 CTC (~120ms/câu, 1 pass không lặp decoder)
 *  - Tách câu chuẩn xác    : Silero VAD v5 ONNX
 *  - Phân biệt người nói   : ECAPA-TDNN speaker_encoder.onnx (S1, S2, S3...)
 *  - Dịch sang Tiếng Việt  : OpusMT Anh→Việt 100% Offline + Google Translate cho Nhật/Trung/Hàn khi có mạng
 */
@Service
public class SoundTextAsrEngine {

    private static final Logger log = LoggerFactory.getLogger(SoundTextAsrEngine.class);

    public static final int SAMPLE_RATE = 16_000;
    private static final char SPIECE_UNDER = '\u2581';
    private static final Pattern SV_TAG_RE = Pattern.compile("<\\|([^|]+)\\|>");

    public record TranscriptSegment(int startMs, int endMs, String speaker, String text, String viText) {}

    public record TranscriptResult(
            String text,
            String viText,
            String detectedLanguage,
            List<TranscriptSegment> segments,
            double durationSec,
            long elapsedMs,
            String engine,
            boolean usedSileroVad,
            boolean usedDenoiser,
            int speakerCount
    ) {}

    public record RealtimeChunkResult(
            String text,
            String viText,
            String detectedLanguage,
            boolean isFinal,
            long elapsedMs,
            String engine
    ) {}

    private final String configuredDir;
    private final int ortThreads;
    private final SileroVadOnnxEngine sileroVad;
    private final OpusMtOnnxEngine opusMtEngine;
    private final DenoiserOnnxEngine denoiserEngine;
    private final VieOffineOnnxEngine speakerEngine;
    private final OnnxHardwareManager hardwareManager;
    private final ObjectMapper mapper = new ObjectMapper();
    private volatile HttpClient httpClient;

    private HttpClient getHttpClient() {
        HttpClient c = this.httpClient;
        if (c == null) {
            c = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
            this.httpClient = c;
        }
        return c;
    }

    private final Object gipLock = new Object();
    private final Object svLock = new Object();

    private OrtEnvironment env;
    private final List<OrtSession.SessionOptions> gipOptsList = new ArrayList<>();
    private final List<OrtSession.SessionOptions> svOptsList = new ArrayList<>();

    // 1. Gipformer 65M RNN-T (Vietnamese)
    private OrtSession gipEncoder;
    private OrtSession gipDecoder;
    private OrtSession gipJoiner;
    private String[] gipTokens;
    private int gipContextSize = 2;

    // 2. SenseVoiceSmall INT8 CTC (Auto / EN / JA / ZH / KO / YUE)
    private OrtSession svSession;
    private String[] svTokens;
    private float[] svNegMean;
    private float[] svInvStddev;
    private int svLfrM = 7;
    private int svLfrN = 6;
    private int svWithItn = 14;
    private int svWithoutItn = 15;
    private final Map<String, Integer> svLangIds = new HashMap<>();

    public SoundTextAsrEngine(
            @Value("${vieoffine.soundtext.dir:models/soundtext}") String configuredDir,
            @Value("${vieoffine.ort.threads:4}") int ortThreads,
            SileroVadOnnxEngine sileroVad,
            OpusMtOnnxEngine opusMtEngine,
            DenoiserOnnxEngine denoiserEngine,
            VieOffineOnnxEngine speakerEngine,
            OnnxHardwareManager hardwareManager
    ) {
        this.configuredDir = configuredDir;
        this.ortThreads = ortThreads;
        this.sileroVad = sileroVad;
        this.opusMtEngine = opusMtEngine;
        this.denoiserEngine = denoiserEngine;
        this.speakerEngine = speakerEngine;
        this.hardwareManager = hardwareManager;
    }

    @PostConstruct
    public void init() {
        this.env = OrtEnvironment.getEnvironment();
        loadGipformer();
        loadSenseVoice();
    }

    public void reloadSessions() {
        synchronized (gipLock) {
            closeGipformer();
            loadGipformer();
        }
        synchronized (svLock) {
            closeSenseVoice();
            loadSenseVoice();
        }
    }

    private void loadGipformer() {
        try {
            Path dir = ModelPathResolver.resolveDir(
                    configuredDir + "/gipformer", "SOUNDTEXT_GIPFORMER_DIR", "models/soundtext/gipformer", "encoder.int8.onnx");
            if (dir == null) {
                log.warn("Không tìm thấy Gipformer tại models/soundtext/gipformer");
                return;
            }
            Path enc = dir.resolve("encoder.int8.onnx");
            Path dec = dir.resolve("decoder.int8.onnx");
            Path joi = dir.resolve("joiner.int8.onnx");
            Path tok = dir.resolve("tokens.txt");
            if (!Files.isRegularFile(enc) || !Files.isRegularFile(dec) || !Files.isRegularFile(joi) || !Files.isRegularFile(tok)) {
                return;
            }
            this.gipTokens = loadTokensTxt(tok);

            int threads = Math.max(1, ortThreads);
            OnnxHardwareManager.SessionBundle bEnc = hardwareManager.createSession(env, enc, threads, "stt", false);
            OnnxHardwareManager.SessionBundle bDec = hardwareManager.createSession(env, dec, threads, "stt", false);
            OnnxHardwareManager.SessionBundle bJoi = hardwareManager.createSession(env, joi, threads, "stt", false);

            this.gipEncoder = bEnc.session();
            this.gipDecoder = bDec.session();
            this.gipJoiner = bJoi.session();
            gipOptsList.add(bEnc.options());
            gipOptsList.add(bDec.options());
            gipOptsList.add(bJoi.options());

            String ctxMeta = gipDecoder.getMetadata().getCustomMetadata().get("context_size");
            if (ctxMeta != null) this.gipContextSize = Integer.parseInt(ctxMeta.trim());

            log.info("✓ Đã nạp thành công SoundText Gipformer 1.5 65M RNN-T (Tiếng Việt siêu tốc, {} tokens, {}) từ {}",
                    gipTokens.length, hardwareManager.getActiveDevice("stt"), dir);
        } catch (Exception e) {
            log.warn("Không thể nạp Gipformer: {}", e.getMessage());
            closeGipformer();
        }
    }

    private void loadSenseVoice() {
        try {
            Path dir = ModelPathResolver.resolveDir(
                    configuredDir + "/sensevoice", "SOUNDTEXT_SENSEVOICE_DIR", "models/soundtext/sensevoice", "model.int8.onnx");
            if (dir == null) {
                log.warn("Không tìm thấy SenseVoiceSmall tại models/soundtext/sensevoice");
                return;
            }
            Path model = dir.resolve("model.int8.onnx");
            Path tok = dir.resolve("tokens.txt");
            if (!Files.isRegularFile(model) || !Files.isRegularFile(tok)) return;

            this.svTokens = loadTokensTxt(tok);

            int threads = Math.max(1, ortThreads);
            OnnxHardwareManager.SessionBundle bSv = hardwareManager.createSession(env, model, threads, "stt", false);
            this.svSession = bSv.session();
            svOptsList.add(bSv.options());
            Map<String, String> meta = svSession.getMetadata().getCustomMetadata();
            this.svNegMean = parseFloatCsv(meta.get("neg_mean"));
            this.svInvStddev = parseFloatCsv(meta.get("inv_stddev"));
            if (meta.containsKey("lfr_window_size")) this.svLfrM = Integer.parseInt(meta.get("lfr_window_size").trim());
            if (meta.containsKey("lfr_window_shift")) this.svLfrN = Integer.parseInt(meta.get("lfr_window_shift").trim());
            if (meta.containsKey("with_itn")) this.svWithItn = Integer.parseInt(meta.get("with_itn").trim());
            if (meta.containsKey("without_itn")) this.svWithoutItn = Integer.parseInt(meta.get("without_itn").trim());

            svLangIds.put("auto", Integer.parseInt(meta.getOrDefault("lang_auto", "0")));
            svLangIds.put("zh", Integer.parseInt(meta.getOrDefault("lang_zh", "3")));
            svLangIds.put("en", Integer.parseInt(meta.getOrDefault("lang_en", "4")));
            svLangIds.put("yue", Integer.parseInt(meta.getOrDefault("lang_yue", "7")));
            svLangIds.put("ja", Integer.parseInt(meta.getOrDefault("lang_ja", "11")));
            svLangIds.put("ko", Integer.parseInt(meta.getOrDefault("lang_ko", "12")));

            log.info("✓ Đã nạp thành công SoundText SenseVoiceSmall INT8 CTC (Anh/Nhật/Trung/Hàn, {} tokens, {}) từ {}",
                    svTokens.length, hardwareManager.getActiveDevice("stt"), dir);
        } catch (Exception e) {
            log.warn("Không thể nạp SenseVoiceSmall: {}", e.getMessage());
            closeSenseVoice();
        }
    }

    @PreDestroy
    public void destroy() {
        closeGipformer();
        closeSenseVoice();
    }

    private void closeGipformer() {
        try { if (gipEncoder != null) gipEncoder.close(); } catch (Exception ignored) {}
        try { if (gipDecoder != null) gipDecoder.close(); } catch (Exception ignored) {}
        try { if (gipJoiner != null) gipJoiner.close(); } catch (Exception ignored) {}
        gipEncoder = null; gipDecoder = null; gipJoiner = null;
        for (OrtSession.SessionOptions o : gipOptsList) {
            try { if (o != null) o.close(); } catch (Exception ignored) {}
        }
        gipOptsList.clear();
    }

    private void closeSenseVoice() {
        try { if (svSession != null) svSession.close(); } catch (Exception ignored) {}
        svSession = null;
        for (OrtSession.SessionOptions o : svOptsList) {
            try { if (o != null) o.close(); } catch (Exception ignored) {}
        }
        svOptsList.clear();
    }

    public boolean isGipformerAvailable() {
        return gipEncoder != null && gipDecoder != null && gipJoiner != null && gipTokens != null;
    }

    public boolean isSenseVoiceAvailable() {
        return svSession != null && svTokens != null && svNegMean != null && svInvStddev != null;
    }

    public boolean isAvailable() {
        return isGipformerAvailable() || isSenseVoiceAvailable();
    }

    public boolean isSileroVadAvailable() {
        return sileroVad != null && sileroVad.isAvailable();
    }

    public boolean isTranslateAvailable() {
        return opusMtEngine != null && opusMtEngine.isAvailable();
    }

    public String getEngineSummary() {
        List<String> parts = new ArrayList<>();
        if (isSileroVadAvailable()) parts.add("Silero VAD v5");
        if (isGipformerAvailable()) parts.add("Gipformer-65M (Việt)");
        if (isSenseVoiceAvailable()) parts.add("SenseVoiceSmall (Anh/Nhật/Trung/Hàn)");
        if (isTranslateAvailable()) parts.add("OpusMT Dịch VI");
        return String.join(" + ", parts);
    }

    // ==================== 1. REALTIME STREAMING CHUNK (~100-250ms, trễ 1-2s giống SoundText) ====================

    public RealtimeChunkResult transcribeRealtimeChunk(
            byte[] wavBytes,
            String language,
            boolean isFinal,
            boolean translateToVi
    ) throws Exception {
        long t0 = System.currentTimeMillis();
        AudioProcessor.MonoAudio decoded = AudioProcessor.decodeWav(wavBytes);
        float[] pcm16k = AudioProcessor.resample(decoded.samples(), decoded.sampleRate(), SAMPLE_RATE);
        if (pcm16k.length < 1600) {
            return new RealtimeChunkResult("", "", normalizeLang(language), isFinal, System.currentTimeMillis() - t0, "SoundText");
        }

        String reqLang = normalizeLang(language);
        String text;
        String detLang;
        String engineName;

        if ("vi".equals(reqLang) && isGipformerAvailable()) {
            text = decodeGipformer(pcm16k, isFinal);
            detLang = "vi";
            engineName = "Gipformer-65M";
        } else if (isSenseVoiceAvailable()) {
            SenseVoiceOut sv = decodeSenseVoice(pcm16k, reqLang, isFinal);
            text = sv.text();
            detLang = sv.language();
            engineName = "SenseVoiceSmall";
        } else if (isGipformerAvailable()) {
            text = decodeGipformer(pcm16k, isFinal);
            detLang = "vi";
            engineName = "Gipformer-65M";
        } else {
            throw new IllegalStateException("Chưa nạp mô hình nhận diện giọng nói SoundText.");
        }

        String viText = "";
        if (!text.isEmpty()) {
            if ("vi".equals(detLang)) {
                viText = text;
            } else if (translateToVi && (isFinal || "en".equals(detLang))) {
                // Với partial Tiếng Anh: OpusMT siêu nhanh (~60ms) nên dịch luôn ngay lúc đang nói!
                viText = translateToVietnamese(text, detLang);
            }
        }

        return new RealtimeChunkResult(text, viText, detLang, isFinal, System.currentTimeMillis() - t0, engineName);
    }

    // ==================== 2. TRÍCH XUẤT CHỮ TRONG VIDEO / AUDIO (SILERO VAD + SOUNDTEXT ASR) ====================

    public TranscriptResult transcribeVideoOrAudio(
            byte[] wavBytes,
            String language,
            boolean translateToVi,
            boolean denoise,
            boolean diarize
    ) throws Exception {
        if (!isAvailable()) {
            throw new IllegalStateException("Chưa nạp mô hình SoundText ASR.");
        }
        long t0 = System.currentTimeMillis();
        AudioProcessor.MonoAudio decoded = AudioProcessor.decodeWav(wavBytes);

        boolean usedDenoiser = false;
        float[] pcm16k;
        if (denoise && denoiserEngine != null && denoiserEngine.isAvailable()) {
            try {
                float[] pcm48k = AudioProcessor.resample(decoded.samples(), decoded.sampleRate(), DenoiserOnnxEngine.SAMPLE_RATE);
                float[] clean48k = denoiserEngine.denoise48k(pcm48k);
                pcm16k = AudioProcessor.resample(clean48k, DenoiserOnnxEngine.SAMPLE_RATE, SAMPLE_RATE);
                usedDenoiser = true;
            } catch (Exception e) {
                log.warn("Denoiser lỗi trước STT, dùng audio gốc: {}", e.getMessage());
                pcm16k = AudioProcessor.resample(decoded.samples(), decoded.sampleRate(), SAMPLE_RATE);
            }
        } else {
            pcm16k = AudioProcessor.resample(decoded.samples(), decoded.sampleRate(), SAMPLE_RATE);
        }
        double durationSec = (double) pcm16k.length / SAMPLE_RATE;

        // Cắt các đoạn tiếng nói bằng Silero VAD v5 (bỏ qua nhạc nền / tiếng ồn video!)
        boolean usedSilero = false;
        List<int[]> slices = null;
        if (isSileroVadAvailable()) {
            try {
                slices = sileroVad.detectSpeechSlices(pcm16k);
                usedSilero = true;
            } catch (Exception e) {
                log.warn("Silero VAD lỗi, dùng fallback: {}", e.getMessage());
            }
        }
        if (slices == null || slices.isEmpty()) {
            slices = fallbackSlices(pcm16k);
        }

        String reqLang = normalizeLang(language);
        boolean useGipformer = "vi".equals(reqLang) && isGipformerAvailable();
        if (!useGipformer && !isSenseVoiceAvailable()) {
            useGipformer = true;
        }

        List<TranscriptSegment> segments = new ArrayList<>();
        List<float[]> speakerCentroids = new ArrayList<>();
        List<Integer> speakerCounts = new ArrayList<>();
        Map<String, Integer> langVotes = new HashMap<>();

        for (int[] slice : slices) {
            int s0 = Math.max(0, slice[0] - (int) (SAMPLE_RATE * 0.10));
            int s1 = Math.min(pcm16k.length, slice[1] + (int) (SAMPLE_RATE * 0.10));
            if (s1 - s0 < SAMPLE_RATE / 5) continue;

            float[] chunk = Arrays.copyOfRange(pcm16k, s0, s1);
            int startMs = (int) Math.round(slice[0] * 1000.0 / SAMPLE_RATE);
            int endMs = (int) Math.round(slice[1] * 1000.0 / SAMPLE_RATE);

            String origText;
            String segLang;
            if (useGipformer) {
                origText = decodeGipformer(chunk, true);
                segLang = "vi";
            } else {
                SenseVoiceOut sv = decodeSenseVoice(chunk, reqLang, true);
                origText = sv.text();
                segLang = sv.language();
            }
            if (origText.isEmpty()) continue;
            langVotes.merge(segLang, 1, Integer::sum);

            String viText = "";
            if ("vi".equals(segLang)) {
                viText = origText;
            } else if (translateToVi) {
                viText = translateToVietnamese(origText, segLang);
            }

            String speaker = "";
            if (diarize && speakerEngine != null && chunk.length >= SAMPLE_RATE / 2) {
                try {
                    float[] emb = speakerEngine.extractSpeakerEmbedding16k(chunk);
                    if (emb != null) {
                        speaker = assignSpeaker(emb, speakerCentroids, speakerCounts, 0.60f);
                    }
                } catch (Exception ignored) {}
            }

            segments.add(new TranscriptSegment(startMs, Math.max(startMs + 250, endMs), speaker, origText, viText));
        }

        String dominantLang = langVotes.entrySet().stream()
                .max(Map.Entry.comparingByValue())
                .map(Map.Entry::getKey)
                .orElse(useGipformer ? "vi" : ("auto".equals(reqLang) ? "en" : reqLang));

        StringBuilder origAll = new StringBuilder();
        StringBuilder viAll = new StringBuilder();
        for (int i = 0; i < segments.size(); i++) {
            if (i > 0) {
                origAll.append('\n');
                viAll.append('\n');
            }
            origAll.append(segments.get(i).text());
            viAll.append(segments.get(i).viText());
        }

        List<String> tags = new ArrayList<>();
        if (usedSilero) tags.add("Silero VAD v5");
        if (usedDenoiser) tags.add("AI Denoiser");
        tags.add(useGipformer ? "Gipformer-65M (Việt)" : "SenseVoiceSmall (Đa ngôn ngữ)");
        if (!"vi".equals(dominantLang) && translateToVi) tags.add("Dịch VI");

        return new TranscriptResult(
                origAll.toString(),
                viAll.toString(),
                dominantLang,
                segments,
                Math.round(durationSec * 100.0) / 100.0,
                System.currentTimeMillis() - t0,
                String.join(" + ", tags),
                usedSilero,
                usedDenoiser,
                speakerCentroids.size()
        );
    }

    // ==================== GIPFORMER 1.5 65M RNN-T DECODER (VIETNAMESE) ====================

    public String decodeGipformer(float[] pcm16k, boolean isFinal) throws OrtException {
        if (!isGipformerAvailable() || pcm16k == null || pcm16k.length < 800) return "";

        // Thêm 0.3s khoảng lặng cuối (chuẩn sherpa-onnx Zipformer để không bị cụt âm tiết cuối)
        int tailPad = (int) (SAMPLE_RATE * 0.30);
        float[] padded = new float[pcm16k.length + tailPad];
        System.arraycopy(pcm16k, 0, padded, 0, pcm16k.length);

        float[][] fbank = KaldiFbank.extractCustom(padded, 1.0f, true, false);
        int tFrames = fbank.length;
        if (tFrames < 4) return "";

        float[] flatFbank = new float[tFrames * 80];
        for (int i = 0; i < tFrames; i++) {
            System.arraycopy(fbank[i], 0, flatFbank, i * 80, 80);
        }

        List<Integer> emitted = new ArrayList<>();
        synchronized (gipLock) {
            try (OnnxTensor xTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(flatFbank), new long[]{1, tFrames, 80});
                 OnnxTensor xLensTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{tFrames}), new long[]{1})) {

                Map<String, OnnxTensor> encIn = new HashMap<>(2);
                encIn.put("x", xTensor);
                encIn.put("x_lens", xLensTensor);

                try (OrtSession.Result encRes = gipEncoder.run(encIn)) {
                    float[][][] encOut = (float[][][]) encRes.get(0).getValue(); // [1, T_out, 512]
                    long[] outLens = (long[]) encRes.get(1).getValue();
                    int tOut = (int) Math.min(encOut[0].length, outLens[0]);

                    long[] ctx = new long[gipContextSize]; // [0, 0] (blank=0)
                    float[] decOut = runGipDecoder(ctx);

                    for (int t = 0; t < tOut; t++) {
                        float[] encFrame = encOut[0][t];
                        for (int sym = 0; sym < 6; sym++) {
                            int y = runGipJoinerArgmax(encFrame, decOut);
                            if (y == 0) break; // <blk> -> sang khung thời gian kế tiếp
                            emitted.add(y);
                            if (gipContextSize >= 2) {
                                System.arraycopy(ctx, 1, ctx, 0, gipContextSize - 1);
                            }
                            ctx[gipContextSize - 1] = y;
                            decOut = runGipDecoder(ctx);
                        }
                    }
                }
            }
        }

        StringBuilder sb = new StringBuilder();
        for (int id : emitted) {
            if (id > 2 && id < gipTokens.length) {
                sb.append(gipTokens[id]);
            }
        }
        String raw = sb.toString().replace(SPIECE_UNDER, ' ').trim();
        return SttTextCleaner.clean(raw, "vi", isFinal);
    }

    private float[] runGipDecoder(long[] ctx) throws OrtException {
        try (OnnxTensor yTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(ctx), new long[]{1, ctx.length});
             OrtSession.Result res = gipDecoder.run(Collections.singletonMap("y", yTensor))) {
            float[][] out = (float[][]) res.get(0).getValue();
            return out[0];
        }
    }

    private int runGipJoinerArgmax(float[] encFrame, float[] decOut) throws OrtException {
        try (OnnxTensor eT = OnnxTensor.createTensor(env, FloatBuffer.wrap(encFrame), new long[]{1, encFrame.length});
             OnnxTensor dT = OnnxTensor.createTensor(env, FloatBuffer.wrap(decOut), new long[]{1, decOut.length})) {
            Map<String, OnnxTensor> in = new HashMap<>(2);
            in.put("encoder_out", eT);
            in.put("decoder_out", dT);
            try (OrtSession.Result res = gipJoiner.run(in)) {
                float[][] logits = (float[][]) res.get(0).getValue();
                float[] row = logits[0];
                int best = 0;
                float bestVal = row[0];
                for (int i = 1; i < row.length; i++) {
                    if (row[i] > bestVal) {
                        bestVal = row[i];
                        best = i;
                    }
                }
                return best;
            }
        }
    }

    // ==================== SENSEVOICESMALL INT8 CTC DECODER (AUTO / EN / JA / ZH / KO) ====================

    private record SenseVoiceOut(String text, String language) {}

    public SenseVoiceOut decodeSenseVoice(float[] pcm16k, String reqLang, boolean isFinal) throws OrtException {
        if (!isSenseVoiceAvailable() || pcm16k == null || pcm16k.length < 800) {
            return new SenseVoiceOut("", "en");
        }

        // SenseVoice dùng Hamming window, scale 32768 (normalize_samples=0), không mean-norm -> LFR-7 + CMVN
        float[][] fbank = KaldiFbank.extractCustom(pcm16k, 32768.0f, false, false);
        int T = fbank.length;
        int leftPad = (svLfrM - 1) / 2; // 3
        int tLfr = (int) Math.ceil((double) T / svLfrN);
        int featDim = svLfrM * 80; // 560

        float[] lfrFlat = new float[tLfr * featDim];
        for (int i = 0; i < tLfr; i++) {
            int baseOut = i * featDim;
            for (int k = 0; k < svLfrM; k++) {
                int rawIdx = i * svLfrN + k - leftPad;
                int clamped = Math.max(0, Math.min(T - 1, rawIdx));
                float[] srcFrame = fbank[clamped];
                int dimOff = k * 80;
                for (int d = 0; d < 80; d++) {
                    int idx560 = dimOff + d;
                    lfrFlat[baseOut + idx560] = (srcFrame[d] + svNegMean[idx560]) * svInvStddev[idx560];
                }
            }
        }

        int langId = svLangIds.getOrDefault(reqLang, svLangIds.getOrDefault("auto", 0));
        int normId = isFinal ? svWithItn : svWithoutItn;

        List<Integer> tokenIds = new ArrayList<>();
        String detectedLang = "auto".equals(reqLang) ? "en" : reqLang;
        boolean isNoSpeech = false;

        synchronized (svLock) {
            try (OnnxTensor xTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(lfrFlat), new long[]{1, tLfr, featDim});
                 OnnxTensor xLenTensor = OnnxTensor.createTensor(env, IntBuffer.wrap(new int[]{tLfr}), new long[]{1});
                 OnnxTensor langTensor = OnnxTensor.createTensor(env, IntBuffer.wrap(new int[]{langId}), new long[]{1});
                 OnnxTensor normTensor = OnnxTensor.createTensor(env, IntBuffer.wrap(new int[]{normId}), new long[]{1})) {

                Map<String, OnnxTensor> in = new HashMap<>(4);
                in.put("x", xTensor);
                in.put("x_length", xLenTensor);
                in.put("language", langTensor);
                in.put("text_norm", normTensor);

                try (OrtSession.Result res = svSession.run(in)) {
                    float[][][] logits = (float[][][]) res.get(0).getValue(); // [1, T_out, 25055]
                    float[][] seq = logits[0];

                    // Frame 0 chứa thẻ ngôn ngữ (<|en|>, <|ja|>, <|zh|>, <|ko|>, <|nospeech|>)
                    if (seq.length > 0) {
                        int tok0 = argmaxRow(seq[0]);
                        if (tok0 >= 0 && tok0 < svTokens.length) {
                            String t0Str = svTokens[tok0];
                            Matcher m = SV_TAG_RE.matcher(t0Str);
                            if (m.find()) {
                                String tag = m.group(1).toLowerCase(Locale.ROOT);
                                if ("nospeech".equals(tag)) {
                                    isNoSpeech = true;
                                } else if ("auto".equals(reqLang) && svLangIds.containsKey(tag)) {
                                    detectedLang = tag;
                                }
                            }
                        }
                    }

                    // CTC collapse từ frame 4 trở đi (frame 0..3 là language/emotion/event/itn)
                    if (!isNoSpeech) {
                        int prev = -1;
                        int startF = Math.min(4, seq.length);
                        for (int t = startF; t < seq.length; t++) {
                            int id = argmaxRow(seq[t]);
                            if (id != 0 && id != prev) {
                                tokenIds.add(id);
                            }
                            prev = id;
                        }
                    }
                }
            }
        }

        if (isNoSpeech || tokenIds.isEmpty()) {
            return new SenseVoiceOut("", detectedLang);
        }

        StringBuilder sb = new StringBuilder();
        for (int id : tokenIds) {
            if (id > 0 && id < svTokens.length) {
                String piece = svTokens[id];
                if (piece.startsWith("<|") && piece.endsWith("|>")) continue;
                sb.append(piece);
            }
        }
        String raw = SV_TAG_RE.matcher(sb.toString()).replaceAll("")
                .replace(SPIECE_UNDER, ' ')
                .trim();
        return new SenseVoiceOut(SttTextCleaner.clean(raw, detectedLang, isFinal), detectedLang);
    }

    private static int argmaxRow(float[] row) {
        int best = 0;
        float bestVal = row[0];
        for (int i = 1; i < row.length; i++) {
            if (row[i] > bestVal) {
                bestVal = row[i];
                best = i;
            }
        }
        return best;
    }

    // ==================== DỊCH SANG TIẾNG VIỆT (OFFLINE OPUSMT + ONLINE FALLBACK CHO JA/ZH/KO) ====================

    public String translateToVietnamese(String text, String lang) {
        if (text == null || text.isBlank()) return "";
        if ("vi".equalsIgnoreCase(lang)) return text;
        if ("en".equalsIgnoreCase(lang) && isTranslateAvailable()) {
            String vi = opusMtEngine.translateEnToVi(text);
            if (!vi.isBlank()) return SttTextCleaner.clean(vi, "vi", true);
        }
        // Với Nhật / Trung / Hàn (hoặc fallback): gọi Google Translate miễn phí nếu có mạng
        try {
            String sl = (lang == null || lang.isBlank() || "auto".equals(lang)) ? "auto" : lang;
            String encoded = URLEncoder.encode(text, StandardCharsets.UTF_8);
            String url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" + sl + "&tl=vi&dt=t&q=" + encoded;
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(4))
                    .header("User-Agent", "Mozilla/5.0")
                    .GET()
                    .build();
            HttpResponse<String> resp = getHttpClient().send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (resp.statusCode() == 200) {
                JsonNode arr = mapper.readTree(resp.body());
                JsonNode sents = arr.get(0);
                StringBuilder sb = new StringBuilder();
                if (sents != null && sents.isArray()) {
                    for (JsonNode part : sents) {
                        if (part.isArray() && part.size() > 0 && part.get(0).isTextual()) {
                            sb.append(part.get(0).asText());
                        }
                    }
                }
                String out = sb.toString().trim();
                if (!out.isEmpty()) return SttTextCleaner.clean(out, "vi", true);
            }
        } catch (Exception ignored) {}
        return "";
    }

    // ==================== TIỆN ÍCH ====================

    private static String normalizeLang(String lang) {
        if (lang == null || lang.isBlank()) return "vi";
        String low = lang.trim().toLowerCase(Locale.ROOT);
        if ("auto".equals(low)) return "auto";
        int dash = low.indexOf('-');
        if (dash > 0) low = low.substring(0, dash);
        return switch (low) {
            case "vi", "vn", "vie" -> "vi";
            case "en", "eng" -> "en";
            case "ja", "jp", "jpn" -> "ja";
            case "zh", "cn", "cmn" -> "zh";
            case "ko", "kr", "kor" -> "ko";
            case "yue" -> "yue";
            default -> "auto";
        };
    }

    private static String[] loadTokensTxt(Path path) throws Exception {
        List<String> lines = Files.readAllLines(path, StandardCharsets.UTF_8);
        int maxId = lines.size();
        Map<Integer, String> map = new HashMap<>(lines.size() * 2);
        for (String line : lines) {
            if (line == null || line.isEmpty()) continue;
            int lastSpace = line.lastIndexOf(' ');
            if (lastSpace <= 0) continue;
            String tok = line.substring(0, lastSpace);
            int id = Integer.parseInt(line.substring(lastSpace + 1).trim());
            map.put(id, tok);
            if (id > maxId) maxId = id;
        }
        String[] arr = new String[maxId + 1];
        for (Map.Entry<Integer, String> e : map.entrySet()) {
            arr[e.getKey()] = e.getValue();
        }
        return arr;
    }

    private static float[] parseFloatCsv(String csv) {
        if (csv == null || csv.isBlank()) return null;
        String[] parts = csv.split(",");
        float[] out = new float[parts.length];
        for (int i = 0; i < parts.length; i++) {
            out[i] = Float.parseFloat(parts[i].trim());
        }
        return out;
    }

    private static List<int[]> fallbackSlices(float[] pcm) {
        List<int[]> res = new ArrayList<>();
        int step = SAMPLE_RATE * 10;
        for (int s = 0; s < pcm.length; s += step) {
            res.add(new int[]{s, Math.min(pcm.length, s + step)});
        }
        return res;
    }

    private static String assignSpeaker(float[] rawEmb, List<float[]> centroids, List<Integer> counts, float threshold) {
        double sum = 0.0;
        for (float x : rawEmb) sum += (double) x * x;
        if (sum < 1e-12) return "";
        float inv = (float) (1.0 / Math.sqrt(sum));
        float[] norm = new float[rawEmb.length];
        for (int i = 0; i < rawEmb.length; i++) norm[i] = rawEmb[i] * inv;

        int bestIdx = -1;
        float bestSim = -1f;
        for (int i = 0; i < centroids.size(); i++) {
            float[] c = centroids.get(i);
            float sim = 0f;
            for (int k = 0; k < norm.length; k++) sim += norm[k] * c[k];
            if (sim > bestSim) { bestSim = sim; bestIdx = i; }
        }
        if (bestIdx >= 0 && bestSim >= threshold) {
            int cnt = counts.get(bestIdx);
            float[] c = centroids.get(bestIdx);
            double nsum = 0.0;
            float[] upd = new float[c.length];
            for (int k = 0; k < c.length; k++) {
                upd[k] = (c[k] * cnt + norm[k]) / (cnt + 1);
                nsum += (double) upd[k] * upd[k];
            }
            float uinv = (float) (1.0 / Math.sqrt(Math.max(1e-12, nsum)));
            for (int k = 0; k < upd.length; k++) upd[k] *= uinv;
            centroids.set(bestIdx, upd);
            counts.set(bestIdx, cnt + 1);
            return "S" + (bestIdx + 1);
        }
        if (centroids.size() < 8) {
            centroids.add(norm);
            counts.add(1);
            return "S" + centroids.size();
        }
        return bestIdx >= 0 ? ("S" + (bestIdx + 1)) : "S1";
    }
}
