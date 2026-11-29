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

import java.io.IOException;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;
import java.nio.LongBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.stream.Stream;

/**
 * Engine suy luận VieOffine-TTS v3 Turbo viết 100% bằng Java 17 + ONNX Runtime.
 * Không cần Python hay tiến trình VieOffine chạy nền.
 */
@Service
public class VieOffineOnnxEngine {

    private static final Logger log = LoggerFactory.getLogger(VieOffineOnnxEngine.class);
    private static final int SAMPLE_RATE = 48_000;
    private static final int CODEC_SAMPLES_PER_FRAME = 3_840;
    private static final double MAX_REF_SECONDS = 8.0;
    private static final int DEFAULT_REP_WINDOW = 64;

    public record EnrolledVoice(float[] speakerEmb, long[][] refCodes) {}

    private final ObjectMapper objectMapper;
    private final SeaG2pDictionary g2pDictionary;
    private final DenoiserOnnxEngine denoiserEngine;
    private final String configuredOnnxDir;
    private final String configuredCodecDir;
    private final int ortThreads;
    private final OnnxHardwareManager hardwareManager;
    private final Object inferLock = new Object();

    private OrtEnvironment env;
    private OrtSession.SessionOptions ortOpts;
    private final List<OrtSession.SessionOptions> sessionOptsList = new ArrayList<>();
    private OrtSession sessPre;
    private OrtSession sessDec;
    private OrtSession sessAc;
    private OrtSession sessCodecDec;
    private OrtSession sessSpeakerEnc;
    private OrtSession sessCodecEnc;
    private SimpleBpeTokenizer tokenizer;

    private int nVq;
    private int hidden;
    private int numLayers;
    private int localLayers;
    private int localHeads;
    private int localHeadDim;
    private int audioPad;
    private int tps;
    private int tpe;
    private int sgs;
    private int eosSpeech;
    private int refSlot;
    private int defaultStyleId;
    private final Map<String, Integer> styleTokenIds = new HashMap<>();
    private int textVocab;
    private int audioVocab;
    private int spkDim;

    private float[] textEmb;     // [textVocab * hidden]
    private float[] audioEmb;    // [nVq * audioVocab * hidden]
    private float[] xvecW;       // [hidden * spkDim]
    private float[] xvecB;       // [hidden]
    private float[] xvecLnW;     // [hidden]
    private float[] xvecLnB;     // [hidden]
    private float xvecLnEps;

    private Path resolvedOnnxDir;
    private Path resolvedCodecDir;

    public VieOffineOnnxEngine(
            ObjectMapper objectMapper,
            SeaG2pDictionary g2pDictionary,
            DenoiserOnnxEngine denoiserEngine,
            OnnxHardwareManager hardwareManager,
            @Value("${vieoffine.onnx.dir:}") String configuredOnnxDir,
            @Value("${vieoffine.codec.dir:}") String configuredCodecDir,
            @Value("${vieoffine.ort.threads:4}") int ortThreads
    ) {
        this.objectMapper = objectMapper;
        this.g2pDictionary = g2pDictionary;
        this.denoiserEngine = denoiserEngine;
        this.hardwareManager = hardwareManager;
        this.configuredOnnxDir = configuredOnnxDir;
        this.configuredCodecDir = configuredCodecDir;
        this.ortThreads = ortThreads;
    }

    @PostConstruct
    public void init() throws Exception {
        resolvedOnnxDir = resolveModelDir(
                configuredOnnxDir,
                "VIENEU_ONNX_DIR",
                "models--pnnbao-ump--VieOffine-TTS-v3-Turbo",
                "vieneu_prefill.onnx"
        );
        resolvedCodecDir = resolveModelDir(
                configuredCodecDir,
                "VIENEU_CODEC_DIR",
                "models--OpenMOSS-Team--MOSS-Audio-Tokenizer-Nano-ONNX",
                "moss_audio_tokenizer_decode_full.onnx"
        );

        log.info("📦 VieOffine ONNX dir : {}", resolvedOnnxDir);
        log.info("📦 MOSS Codec dir  : {}", resolvedCodecDir);

        // 1. Config
        JsonNode cfg = objectMapper.readTree(resolvedOnnxDir.resolve("config.json").toFile());
        nVq = cfg.get("n_vq").asInt(16);
        hidden = cfg.get("hidden_size").asInt(768);
        numLayers = cfg.get("num_hidden_layers").asInt(12);
        localLayers = cfg.path("local_num_hidden_layers").asInt(1);
        localHeads = cfg.path("local_num_attention_heads").asInt(8);
        localHeadDim = hidden / localHeads;
        audioPad = cfg.get("audio_pad_token_id").asInt(1024);
        tps = cfg.get("text_prompt_start_token_id").asInt(3);
        tpe = cfg.get("text_prompt_end_token_id").asInt(4);
        sgs = cfg.get("speech_generation_start_token_id").asInt(5);
        eosSpeech = cfg.get("speech_generation_end_token_id").asInt(6);
        refSlot = cfg.get("audio_ref_slot_token_id").asInt(7);
        defaultStyleId = cfg.path("default_style_token_id").asInt(16);
        styleTokenIds.clear();
        JsonNode stylesNode = cfg.path("style_labels");
        if (stylesNode.isObject()) {
            stylesNode.fields().forEachRemaining(e -> styleTokenIds.put(e.getKey().toLowerCase(Locale.ROOT), e.getValue().asInt(defaultStyleId)));
        }
        styleTokenIds.putIfAbsent("tu_nhien", defaultStyleId);
        styleTokenIds.putIfAbsent("tin_tuc", cfg.path("style_1_token_id").asInt(17));
        styleTokenIds.putIfAbsent("doc_truyen", cfg.path("style_2_token_id").asInt(18));
        textVocab = cfg.get("text_vocab_size").asInt(419);
        audioVocab = cfg.path("audio_vocab_size").asInt(1024);
        spkDim = cfg.path("speaker_embedding_dim").asInt(192);

        // 2. Heads & embeddings (.npz)
        Map<String, NpzReader.NpyFloatArray> npz = NpzReader.load(resolvedOnnxDir.resolve("vieneu_v3_heads.npz"));
        textEmb = npz.get("text_emb").data();
        audioEmb = npz.get("audio_emb").data();
        xvecW = npz.get("xvec_w").data();
        xvecB = npz.get("xvec_b").data();
        xvecLnW = npz.get("xvec_ln_w").data();
        xvecLnB = npz.get("xvec_ln_b").data();
        xvecLnEps = npz.get("xvec_ln_eps").data()[0];

        // 3. Tokenizer (thuần Java 17 đọc tokenizer.json — không cần native libtokenizers.so)
        tokenizer = SimpleBpeTokenizer.fromFile(resolvedOnnxDir.resolve("tokenizer.json"), objectMapper);

        // 4. ONNX Runtime Sessions
        env = OrtEnvironment.getEnvironment();
        loadCoreSessionsLocked();

        log.info("✅ VieOffine-TTS v3 Turbo Standalone Java 17 Engine sẵn sàng ({})!", hardwareManager.getActiveDevice("vieoffine"));
    }

    private void loadCoreSessionsLocked() throws Exception {
        int threads = ortThreads > 0 ? ortThreads : Math.max(1, Math.min(8, Runtime.getRuntime().availableProcessors() / 2));
        OnnxHardwareManager.SessionBundle bPre = hardwareManager.createSession(env, resolvedOnnxDir.resolve("vieneu_prefill.onnx"), threads, "vieoffine", true);
        OnnxHardwareManager.SessionBundle bDec = hardwareManager.createSession(env, resolvedOnnxDir.resolve("vieneu_decode_step.onnx"), threads, "vieoffine", true);
        OnnxHardwareManager.SessionBundle bAc  = hardwareManager.createSession(env, resolvedOnnxDir.resolve("vieneu_acoustic_cached.onnx"), threads, "vieoffine", true);
        OnnxHardwareManager.SessionBundle bCod = hardwareManager.createSession(env, resolvedCodecDir.resolve("moss_audio_tokenizer_decode_full.onnx"), threads, "vieoffine", true);
        sessPre = bPre.session();
        sessDec = bDec.session();
        sessAc = bAc.session();
        sessCodecDec = bCod.session();
        ortOpts = bPre.options();
        sessionOptsList.add(bPre.options());
        sessionOptsList.add(bDec.options());
        sessionOptsList.add(bAc.options());
        sessionOptsList.add(bCod.options());
    }

    public void reloadSessions() throws Exception {
        if (resolvedOnnxDir == null || resolvedCodecDir == null || env == null) return;
        synchronized (inferLock) {
            closeSessionsLocked();
            loadCoreSessionsLocked();
        }
    }

    private void closeSessionsLocked() {
        closeQuietly(sessPre);
        closeQuietly(sessDec);
        closeQuietly(sessAc);
        closeQuietly(sessCodecDec);
        closeQuietly(sessSpeakerEnc);
        closeQuietly(sessCodecEnc);
        sessPre = null;
        sessDec = null;
        sessAc = null;
        sessCodecDec = null;
        sessSpeakerEnc = null;
        sessCodecEnc = null;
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
            try {
                c.close();
            } catch (Exception ignored) {
            }
        }
    }

    public Map<String, Object> info() {
        return Map.of(
                "engine", "Java 17 + ONNX Runtime (Standalone, không cần Python)",
                "sampleRate", SAMPLE_RATE,
                "onnxDir", String.valueOf(resolvedOnnxDir),
                "codecDir", String.valueOf(resolvedCodecDir),
                "activeDevice", hardwareManager.getActiveDevice("vieoffine"),
                "gpuEnabled", hardwareManager.isGpuEnabled("vieoffine")
        );
    }

    /**
     * Clone giọng nói từ file WAV: trích xuất speaker_emb (192-d) và ref_codes (T x 16) hoàn toàn bằng Java 17 + ONNX.
     */
    public EnrolledVoice enrollVoice(byte[] wavBytes) throws Exception {
        return enrollVoice(wavBytes, true);
    }

    public EnrolledVoice enrollVoice(byte[] wavBytes, boolean denoise) throws Exception {
        AudioProcessor.MonoAudio decoded = AudioProcessor.decodeWav(wavBytes);
        float[] trimmed = AudioProcessor.trimAndCap(decoded.samples(), decoded.sampleRate(), MAX_REF_SECONDS);
        if (trimmed.length < decoded.sampleRate() / 2) {
            throw new IllegalArgumentException("Audio mẫu quá ngắn (nên dài từ 3 đến 8 giây).");
        }

        float[] wav48k = AudioProcessor.resample(trimmed, decoded.sampleRate(), SAMPLE_RATE);
        if (denoise && denoiserEngine != null && denoiserEngine.isAvailable()) {
            try {
                wav48k = denoiserEngine.denoise48k(wav48k);
            } catch (Exception e) {
                log.warn("Lỗi lọc tạp âm AI khi clone giọng (dùng audio gốc): {}", e.getMessage());
            }
        }
        float[] wav16k = AudioProcessor.resample(wav48k, SAMPLE_RATE, 16_000);

        synchronized (inferLock) {
            float[] speakerEmb = extractSpeakerEmbedding(wav16k);
            long[][] refCodes = encodeRefCodes(wav48k);
            return new EnrolledVoice(speakerEmb, refCodes);
        }
    }

    /**
     * Trích xuất vector đặc trưng giọng nói 192 chiều (ECAPA-TDNN) từ PCM 16 kHz để phân biệt người nói (Speaker Diarization).
     */
    public float[] extractSpeakerEmbedding16k(float[] wav16k) throws OrtException {
        if (wav16k == null || wav16k.length < 4800) {
            return null;
        }
        synchronized (inferLock) {
            return extractSpeakerEmbedding(wav16k);
        }
    }

    private float[] extractSpeakerEmbedding(float[] wav16k) throws OrtException {
        if (sessSpeakerEnc == null) {
            Path spkPath = resolvedOnnxDir.resolve("speaker_encoder.onnx");
            if (!Files.isRegularFile(spkPath)) {
                spkPath = resolvedOnnxDir.getParent().resolve("speaker_encoder.onnx");
            }
            if (!Files.isRegularFile(spkPath)) {
                throw new IllegalStateException("Không tìm thấy speaker_encoder.onnx trong " + resolvedOnnxDir);
            }
            try {
                int threads = ortThreads > 0 ? ortThreads : Math.max(1, Math.min(8, Runtime.getRuntime().availableProcessors() / 2));
                OnnxHardwareManager.SessionBundle b = hardwareManager.createSession(env, spkPath, threads, "vieoffine", true);
                sessSpeakerEnc = b.session();
                sessionOptsList.add(b.options());
            } catch (OrtException oe) {
                throw oe;
            } catch (Exception ex) {
                throw new IllegalStateException("Không nạp được speaker_encoder.onnx: " + ex.getMessage(), ex);
            }
        }

        float[][] fbank = KaldiFbank.extract(wav16k); // [T, 80]
        int t = fbank.length;
        float[] flat = new float[t * 80];
        for (int i = 0; i < t; i++) {
            System.arraycopy(fbank[i], 0, flat, i * 80, 80);
        }

        String inputName = sessSpeakerEnc.getInputNames().iterator().next();
        try (OnnxTensor inTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(flat), new long[]{1, t, 80});
             OrtSession.Result res = sessSpeakerEnc.run(Collections.singletonMap(inputName, inTensor))) {
            FloatBuffer fb = ((OnnxTensor) res.get(0)).getFloatBuffer();
            float[] emb = new float[spkDim];
            fb.get(emb);
            return emb;
        }
    }

    private long[][] encodeRefCodes(float[] wav48k) throws OrtException {
        if (sessCodecEnc == null) {
            Path encPath = resolvedCodecDir.resolve("moss_audio_tokenizer_encode.onnx");
            if (!Files.isRegularFile(encPath)) {
                throw new IllegalStateException("Không tìm thấy moss_audio_tokenizer_encode.onnx trong " + resolvedCodecDir);
            }
            try {
                int threads = ortThreads > 0 ? ortThreads : Math.max(1, Math.min(8, Runtime.getRuntime().availableProcessors() / 2));
                OnnxHardwareManager.SessionBundle b = hardwareManager.createSession(env, encPath, threads, "vieoffine", true);
                sessCodecEnc = b.session();
                sessionOptsList.add(b.options());
            } catch (OrtException oe) {
                throw oe;
            } catch (Exception ex) {
                throw new IllegalStateException("Không nạp được moss_audio_tokenizer_encode.onnx: " + ex.getMessage(), ex);
            }
        }

        int nFrames = Math.max(1, (wav48k.length + CODEC_SAMPLES_PER_FRAME - 1) / CODEC_SAMPLES_PER_FRAME);
        int paddedLen = nFrames * CODEC_SAMPLES_PER_FRAME;
        float[] stereo = new float[2 * paddedLen];
        System.arraycopy(wav48k, 0, stereo, 0, wav48k.length);
        System.arraycopy(wav48k, 0, stereo, paddedLen, wav48k.length);

        try (OnnxTensor wavTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(stereo), new long[]{1, 2, paddedLen});
             OnnxTensor lenTensor = OnnxTensor.createTensor(env, IntBuffer.wrap(new int[]{paddedLen}), new long[]{1});
             OrtSession.Result res = sessCodecEnc.run(Map.of(
                     "waveform", wavTensor,
                     "input_lengths", lenTensor
             ))) {
            OnnxTensor outTensor = (OnnxTensor) res.get(0);
            long[] shape = outTensor.getInfo().getShape(); // [1, T_out, n_vq]
            int cols = (int) shape[2];
            int takeFrames = Math.min(nFrames, (int) shape[1]);
            long[][] codes = new long[takeFrames][cols];

            if (outTensor.getInfo().type == OnnxJavaType.INT64) {
                LongBuffer lb = outTensor.getLongBuffer();
                for (int i = 0; i < takeFrames; i++) {
                    for (int c = 0; c < cols; c++) {
                        codes[i][c] = lb.get(i * cols + c);
                    }
                }
            } else {
                IntBuffer ib = outTensor.getIntBuffer();
                for (int i = 0; i < takeFrames; i++) {
                    for (int c = 0; c < cols; c++) {
                        codes[i][c] = ib.get(i * cols + c);
                    }
                }
            }
            return codes;
        }
    }

    public int resolveStyleTokenId(String style) {
        if (style == null || style.isBlank()) return defaultStyleId;
        String key = style.trim().toLowerCase(Locale.ROOT);
        if (styleTokenIds.containsKey(key)) return styleTokenIds.get(key);
        return switch (key) {
            case "tin_tuc", "trang_trong" -> styleTokenIds.getOrDefault("tin_tuc", 17);
            case "doc_truyen", "ke_chuyen", "buon_cham", "kich_tinh", "thi_tham" -> styleTokenIds.getOrDefault("doc_truyen", 18);
            default -> styleTokenIds.getOrDefault("tu_nhien", defaultStyleId);
        };
    }

    public byte[] synthesizeWav(
            String text,
            UserVoicesRepository.SavedVoice voice,
            double temperature,
            int topK,
            double topP
    ) throws OrtException {
        return synthesizeWav(text, voice, temperature, topK, topP, "tu_nhien");
    }

    public byte[] synthesizeWav(
            String text,
            UserVoicesRepository.SavedVoice voice,
            double temperature,
            int topK,
            double topP,
            String style
    ) throws OrtException {
        List<String> chunks = VietnameseG2p.splitChunks(text, 220);
        if (chunks.isEmpty()) {
            throw new IllegalArgumentException("Văn bản trống.");
        }

        int styleTokenId = resolveStyleTokenId(style);
        List<float[]> wavParts = new ArrayList<>();
        int totalSamples = 0;
        int gapSamples = (int) (SAMPLE_RATE * 0.15);

        synchronized (inferLock) {
            float[] anchor = computeSpeakerAnchor(voice.speakerEmb());
            for (int i = 0; i < chunks.size(); i++) {
                String phonemes = VietnameseG2p.phonemize(chunks.get(i), g2pDictionary);
                if (phonemes.isBlank()) continue;
                log.debug("Chunk {} phonemes (style={}): {}", i, styleTokenId, phonemes);
                float[] wav = inferSingleChunk(phonemes, voice.refCodes(), anchor, temperature, topK, topP, styleTokenId);
                if (wav.length > 0) {
                    wavParts.add(wav);
                    totalSamples += wav.length;
                    if (i + 1 < chunks.size()) {
                        totalSamples += gapSamples;
                    }
                }
            }
        }

        int leadPadSamples = (int) (SAMPLE_RATE * 0.12); // 120ms đệm đầu tránh nuốt chữ đầu khi phát
        int tailPadSamples = (int) (SAMPLE_RATE * 0.08); // 80ms đệm cuối tránh cắt cụt đuôi
        float[] joined = new float[leadPadSamples + totalSamples + tailPadSamples];
        int offset = leadPadSamples;
        for (int i = 0; i < wavParts.size(); i++) {
            float[] part = wavParts.get(i);
            System.arraycopy(part, 0, joined, offset, part.length);
            offset += part.length;
            if (i + 1 < wavParts.size()) {
                offset += gapSamples;
            }
        }
        return WavEncoder.encodePcm16(joined, SAMPLE_RATE);
    }

    private float[] inferSingleChunk(
            String phonemes,
            long[][] refCodes,
            float[] anchor,
            double temperature,
            int topK,
            double topP,
            int styleTokenId
    ) throws OrtException {
        int maxNewFrames = Math.min(300, Math.max(40, phonemes.length() * 2 + 24));
        long[][] rows = buildPromptRows(phonemes, refCodes, styleTokenId);
        int tPrompt = rows.length;
        float[] promptEmbeds = embedRows(rows, anchor);

        Random rng = new Random();
        List<int[]> frames = new ArrayList<>();
        Deque<Integer>[] repHist = createRepHistory();

        OrtSession.Result prevResult = null;
        try {
            // 1. Prefill
            try (OnnxTensor promptTensor = OnnxTensor.createTensor(
                    env, FloatBuffer.wrap(promptEmbeds), new long[]{1, tPrompt, hidden})) {
                prevResult = sessPre.run(Collections.singletonMap("inputs_embeds", promptTensor));
            }

            float[] h = extractLastHidden((OnnxTensor) prevResult.get(0), tPrompt);

            // 2. Autoregressive frame loop
            for (int t = 0; t < maxNewFrames; t++) {
                AcousticStepResult step = runAcousticFrame(h, temperature, topK, topP, 1.2, repHist, rng);
                frames.add(step.codes);
                if (step.eos) {
                    break;
                }

                long[][] slot = new long[1][nVq + 1];
                slot[0][0] = sgs;
                for (int ch = 0; ch < nVq; ch++) {
                    slot[0][ch + 1] = step.codes[ch];
                }
                float[] stepEmbed = embedRows(slot, anchor);

                Map<String, OnnxTensor> feed = new HashMap<>(2 + numLayers * 2);
                OnnxTensor embTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(stepEmbed), new long[]{1, 1, hidden});
                OnnxTensor posTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{tPrompt + t}), new long[]{1, 1});
                feed.put("inputs_embeds", embTensor);
                feed.put("position_ids", posTensor);
                for (int i = 0; i < numLayers; i++) {
                    feed.put("past_k_" + i, (OnnxTensor) prevResult.get(1 + i));
                    feed.put("past_v_" + i, (OnnxTensor) prevResult.get(1 + numLayers + i));
                }

                OrtSession.Result nextResult;
                try {
                    nextResult = sessDec.run(feed);
                } finally {
                    embTensor.close();
                    posTensor.close();
                }
                prevResult.close();
                prevResult = nextResult;
                h = extractFirstHidden((OnnxTensor) prevResult.get(0));
            }
        } finally {
            if (prevResult != null) {
                prevResult.close();
            }
        }

        if (frames.isEmpty()) {
            return new float[0];
        }
        return decodeCodecFrames(frames);
    }

    private record AcousticStepResult(int[] codes, boolean eos) {}

    private AcousticStepResult runAcousticFrame(
            float[] h,
            double temperature,
            int topK,
            double topP,
            double repPen,
            Deque<Integer>[] repHist,
            Random rng
    ) throws OrtException {
        int[] codes = new int[nVq];
        float[] tok0 = new float[2 * hidden];
        System.arraycopy(h, 0, tok0, 0, hidden);
        System.arraycopy(textEmb, sgs * hidden, tok0, hidden, hidden);

        OrtSession.Result acRes = null;
        try {
            Map<String, OnnxTensor> feed = new HashMap<>();
            OnnxTensor tokTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(tok0), new long[]{1, 2, hidden});
            OnnxTensor posTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{0L, 1L}), new long[]{1, 2});
            OnnxTensor emptyPast = OnnxTensor.createTensor(env, FloatBuffer.allocate(0), new long[]{1, localHeads, 0, localHeadDim});
            feed.put("token_emb", tokTensor);
            feed.put("position_ids", posTensor);
            for (int i = 0; i < localLayers; i++) {
                feed.put("past_k_" + i, emptyPast);
                feed.put("past_v_" + i, emptyPast);
            }
            try {
                acRes = sessAc.run(feed);
            } finally {
                tokTensor.close();
                posTensor.close();
                emptyPast.close();
            }

            FloatBuffer hb = ((OnnxTensor) acRes.get(0)).getFloatBuffer();
            float[] slot0 = new float[hidden];
            float[] slot1 = new float[hidden];
            hb.position(0);
            hb.get(slot0, 0, hidden);
            hb.get(slot1, 0, hidden);

            // Check EOS from slot0 @ text_emb.T
            boolean eos = argmaxMatVec(slot0, textEmb, textVocab) == eosSpeech;

            // Channel 0
            codes[0] = sampleAudioChannel(0, slot1, temperature, topK, topP, repPen, repHist[0], rng);

            // Channels 1..nVq-1
            for (int ch = 1; ch < nVq; ch++) {
                float[] prevAudioVec = new float[hidden];
                int base = ((ch - 1) * audioVocab + codes[ch - 1]) * hidden;
                System.arraycopy(audioEmb, base, prevAudioVec, 0, hidden);

                Map<String, OnnxTensor> stepFeed = new HashMap<>();
                OnnxTensor stepTok = OnnxTensor.createTensor(env, FloatBuffer.wrap(prevAudioVec), new long[]{1, 1, hidden});
                OnnxTensor stepPos = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{ch + 1L}), new long[]{1, 1});
                stepFeed.put("token_emb", stepTok);
                stepFeed.put("position_ids", stepPos);
                for (int i = 0; i < localLayers; i++) {
                    stepFeed.put("past_k_" + i, (OnnxTensor) acRes.get(1 + i));
                    stepFeed.put("past_v_" + i, (OnnxTensor) acRes.get(1 + localLayers + i));
                }

                OrtSession.Result nextAc;
                try {
                    nextAc = sessAc.run(stepFeed);
                } finally {
                    stepTok.close();
                    stepPos.close();
                }
                acRes.close();
                acRes = nextAc;

                float[] vec = extractFirstHidden((OnnxTensor) acRes.get(0));
                codes[ch] = sampleAudioChannel(ch, vec, temperature, topK, topP, repPen, repHist[ch], rng);
            }
            return new AcousticStepResult(codes, eos);
        } finally {
            if (acRes != null) {
                acRes.close();
            }
        }
    }

    private float[] decodeCodecFrames(List<int[]> frames) throws OrtException {
        int t = frames.size();
        int[] flat = new int[t * nVq];
        for (int i = 0; i < t; i++) {
            System.arraycopy(frames.get(i), 0, flat, i * nVq, nVq);
        }

        try (OnnxTensor codesTensor = OnnxTensor.createTensor(env, IntBuffer.wrap(flat), new long[]{1, t, nVq});
             OnnxTensor lenTensor = OnnxTensor.createTensor(env, IntBuffer.wrap(new int[]{t}), new long[]{1});
             OrtSession.Result res = sessCodecDec.run(Map.of(
                     "audio_codes", codesTensor,
                     "audio_code_lengths", lenTensor
             ))) {
            OnnxTensor audioTensor = (OnnxTensor) res.get(0);
            long[] shape = audioTensor.getInfo().getShape(); // [1, C, N]
            int channels = (int) shape[1];
            int samples = (int) shape[2];
            FloatBuffer fb = audioTensor.getFloatBuffer();
            float[] mono = new float[samples];
            if (channels == 1) {
                fb.get(mono);
            } else {
                for (int c = 0; c < channels; c++) {
                    for (int s = 0; s < samples; s++) {
                        mono[s] += fb.get(c * samples + s);
                    }
                }
                float inv = 1.0f / channels;
                for (int s = 0; s < samples; s++) {
                    mono[s] *= inv;
                }
            }
            return mono;
        }
    }

    private float[] computeSpeakerAnchor(float[] speakerEmb) {
        if (speakerEmb == null || speakerEmb.length != spkDim) {
            throw new IllegalArgumentException("speaker_emb không hợp lệ (cần " + spkDim + " chiều).");
        }
        float[] v = new float[hidden];
        double sum = 0.0;
        for (int i = 0; i < hidden; i++) {
            float acc = xvecB[i];
            int rowOff = i * spkDim;
            for (int j = 0; j < spkDim; j++) {
                acc += xvecW[rowOff + j] * speakerEmb[j];
            }
            v[i] = acc;
            sum += acc;
        }
        double mean = sum / hidden;
        double varSum = 0.0;
        for (int i = 0; i < hidden; i++) {
            double d = v[i] - mean;
            varSum += d * d;
        }
        float invStd = (float) (1.0 / Math.sqrt(varSum / hidden + xvecLnEps));
        for (int i = 0; i < hidden; i++) {
            v[i] = ((v[i] - (float) mean) * invStd) * xvecLnW[i] + xvecLnB[i];
        }
        return v;
    }

    private long[][] buildPromptRows(String phonemes, long[][] refCodes, int styleTokenId) {
        long[] phoneIds = tokenizer.encode(phonemes);
        int textLen = phoneIds.length + 3; // [style_id, tps, ...phones..., tpe]
        int refLen = (refCodes != null) ? refCodes.length : 0;
        long[][] rows = new long[textLen + refLen][nVq + 1];

        for (long[] row : rows) {
            Arrays.fill(row, audioPad);
        }
        rows[0][0] = styleTokenId;
        rows[1][0] = tps;
        for (int i = 0; i < phoneIds.length; i++) {
            rows[2 + i][0] = phoneIds[i];
        }
        rows[2 + phoneIds.length][0] = tpe;

        if (refCodes != null) {
            for (int i = 0; i < refLen; i++) {
                rows[textLen + i][0] = refSlot;
                int copyLen = Math.min(nVq, refCodes[i].length);
                System.arraycopy(refCodes[i], 0, rows[textLen + i], 1, copyLen);
            }
        }
        return rows;
    }

    private float[] embedRows(long[][] rows, float[] anchor) {
        int t = rows.length;
        float[] out = new float[t * hidden];
        for (int i = 0; i < t; i++) {
            int outOff = i * hidden;
            int textId = (int) rows[i][0];
            int textOff = textId * hidden;
            System.arraycopy(textEmb, textOff, out, outOff, hidden);

            for (int ch = 0; ch < nVq; ch++) {
                int aid = (int) rows[i][ch + 1];
                if (aid != audioPad && aid >= 0 && aid < audioVocab) {
                    int aOff = (ch * audioVocab + aid) * hidden;
                    for (int d = 0; d < hidden; d++) {
                        out[outOff + d] += audioEmb[aOff + d];
                    }
                }
            }
            if (anchor != null) {
                for (int d = 0; d < hidden; d++) {
                    out[outOff + d] += anchor[d];
                }
            }
        }
        return out;
    }

    private int sampleAudioChannel(
            int ch,
            float[] vec,
            double temperature,
            int topK,
            double topP,
            double repPen,
            Deque<Integer> history,
            Random rng
    ) {
        float[] logits = new float[audioVocab];
        int chBase = ch * audioVocab * hidden;
        for (int v = 0; v < audioVocab; v++) {
            float dot = 0f;
            int off = chBase + v * hidden;
            for (int d = 0; d < hidden; d++) {
                dot += vec[d] * audioEmb[off + d];
            }
            logits[v] = dot;
        }

        // Repetition penalty
        if (Math.abs(repPen - 1.0) > 1e-6 && !history.isEmpty()) {
            Set<Integer> unique = new HashSet<>(history);
            float rp = (float) repPen;
            for (int idx : unique) {
                logits[idx] = logits[idx] < 0 ? logits[idx] * rp : logits[idx] / rp;
            }
        }

        int chosen;
        if (temperature <= 0.0) {
            chosen = argmax(logits);
        } else {
            float invTemp = (float) (1.0 / temperature);
            for (int v = 0; v < audioVocab; v++) {
                logits[v] *= invTemp;
            }
            Integer[] idx = new Integer[audioVocab];
            for (int v = 0; v < audioVocab; v++) idx[v] = v;
            Arrays.sort(idx, (a, b) -> Float.compare(logits[b], logits[a]));

            int k = (topK > 0 && topK < audioVocab) ? topK : audioVocab;
            float maxLogit = logits[idx[0]];
            double[] probs = new double[k];
            double sum = 0.0;
            for (int i = 0; i < k; i++) {
                double e = Math.exp(logits[idx[i]] - maxLogit);
                probs[i] = e;
                sum += e;
            }
            for (int i = 0; i < k; i++) probs[i] /= sum;

            int cut = k;
            if (topP > 0.0 && topP < 1.0) {
                double cum = 0.0;
                cut = 0;
                for (int i = 0; i < k; i++) {
                    if (cum < topP) {
                        cut++;
                        cum += probs[i];
                    } else {
                        break;
                    }
                }
                cut = Math.max(1, cut);
                double pSum = 0.0;
                for (int i = 0; i < cut; i++) pSum += probs[i];
                for (int i = 0; i < cut; i++) probs[i] /= pSum;
            }

            double r = rng.nextDouble();
            double acc = 0.0;
            chosen = idx[cut - 1];
            for (int i = 0; i < cut; i++) {
                acc += probs[i];
                if (r <= acc) {
                    chosen = idx[i];
                    break;
                }
            }
        }

        history.addLast(chosen);
        if (history.size() > DEFAULT_REP_WINDOW) {
            history.removeFirst();
        }
        return chosen;
    }

    @SuppressWarnings("unchecked")
    private Deque<Integer>[] createRepHistory() {
        Deque<Integer>[] arr = new Deque[nVq];
        for (int i = 0; i < nVq; i++) {
            arr[i] = new ArrayDeque<>(DEFAULT_REP_WINDOW + 1);
        }
        return arr;
    }

    private int argmaxMatVec(float[] vec, float[] mat, int rows) {
        int bestIdx = 0;
        float bestVal = Float.NEGATIVE_INFINITY;
        for (int r = 0; r < rows; r++) {
            float dot = 0f;
            int off = r * hidden;
            for (int d = 0; d < hidden; d++) {
                dot += vec[d] * mat[off + d];
            }
            if (dot > bestVal) {
                bestVal = dot;
                bestIdx = r;
            }
        }
        return bestIdx;
    }

    private static int argmax(float[] arr) {
        int best = 0;
        for (int i = 1; i < arr.length; i++) {
            if (arr[i] > arr[best]) best = i;
        }
        return best;
    }

    private float[] extractLastHidden(OnnxTensor tensor, int seqLen) {
        FloatBuffer fb = tensor.getFloatBuffer();
        float[] h = new float[hidden];
        fb.position((seqLen - 1) * hidden);
        fb.get(h, 0, hidden);
        return h;
    }

    private float[] extractFirstHidden(OnnxTensor tensor) {
        FloatBuffer fb = tensor.getFloatBuffer();
        float[] h = new float[hidden];
        fb.position(0);
        fb.get(h, 0, hidden);
        return h;
    }

    private Path resolveModelDir(String configured, String envVar, String hfRepoFolder, String markerFile) throws IOException {
        String sub = markerFile.contains("moss") ? "codec" : "vieoffine";
        Path local = ModelPathResolver.resolveDir(configured, envVar, "models/" + sub, markerFile);
        if (local != null) {
            return local;
        }
        Path snapshotsDir = Path.of(System.getProperty("user.home"), ".cache", "huggingface", "hub", hfRepoFolder, "snapshots");
        if (Files.isDirectory(snapshotsDir)) {
            try (Stream<Path> walk = Files.walk(snapshotsDir, 3)) {
                Optional<Path> found = walk
                        .filter(p -> Files.isRegularFile(p) && p.getFileName().toString().equals(markerFile))
                        .map(Path::getParent)
                        .findFirst();
                if (found.isPresent()) {
                    return found.get();
                }
            }
        }
        throw new IOException("Không tìm thấy " + markerFile + " trong thư mục models/" + sub + " cạnh file WAR hoặc " + snapshotsDir);
    }
}
