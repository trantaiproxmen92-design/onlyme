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

import java.nio.FloatBuffer;
import java.nio.LongBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

/**
 * Engine dịch máy AI 100% Offline (Anh → Việt) chạy thuần Java 17 + ONNX Runtime CPU
 * sử dụng mô hình Helsinki-NLP/opus-mt-en-vi (MarianMT quantized int8, SentencePiece Unigram).
 */
@Service
public class OpusMtOnnxEngine {

    private static final Logger log = LoggerFactory.getLogger(OpusMtOnnxEngine.class);

    private static final int NUM_LAYERS = 6;
    private static final int NUM_HEADS = 8;
    private static final int HEAD_DIM = 64;
    private static final int EOS_ID = 0;
    private static final int UNK_ID = 1;
    private static final int PAD_ID = 53684;
    private static final int DECODER_START_ID = 53684;
    private static final int MAX_NEW_TOKENS = 180;
    private static final char SPIECE_UNDER = '\u2581';

    private record PieceScore(int id, double score) {}

    private final String configuredDir;
    private final int ortThreads;
    private final OnnxHardwareManager hardwareManager;
    private final ObjectMapper mapper = new ObjectMapper();
    private final Object lock = new Object();

    private OrtEnvironment env;
    private OrtSession encoderSession;
    private OrtSession decoderSession;
    private OrtSession.SessionOptions encOpts;
    private OrtSession.SessionOptions decOpts;
    private Path encPath;
    private Path decPath;

    private String[] idToPiece;
    private Map<String, PieceScore> pieceToScore;
    private int maxPieceLen = 1;

    public OpusMtOnnxEngine(
            OnnxHardwareManager hardwareManager,
            @Value("${vieoffine.translate.dir:models/translate}") String configuredDir,
            @Value("${vieoffine.ort.threads:4}") int ortThreads
    ) {
        this.hardwareManager = hardwareManager;
        this.configuredDir = configuredDir;
        this.ortThreads = ortThreads;
    }

    @PostConstruct
    public void init() {
        try {
            Path dir = ModelPathResolver.resolveDir(
                    configuredDir, "VIENEU_TRANSLATE_DIR", "models/translate", "encoder_model_quantized.onnx");
            if (dir == null) {
                log.info("Không tìm thấy model dịch Offline (models/translate) — dịch AI Offline tạm ẩn.");
                return;
            }
            this.encPath = dir.resolve("encoder_model_quantized.onnx");
            this.decPath = dir.resolve("decoder_model_merged_quantized.onnx");
            Path tokPath = dir.resolve("tokenizer.json");
            if (!Files.isRegularFile(encPath) || !Files.isRegularFile(decPath) || !Files.isRegularFile(tokPath)) {
                log.warn("Thiếu file model dịch trong {}", dir);
                return;
            }

            loadUnigramTokenizer(tokPath);

            this.env = OrtEnvironment.getEnvironment();
            loadSessions();
            log.info("✓ Đã nạp thành công AI Dịch Anh→Việt 100% Offline (opus-mt-en-vi ONNX) từ {} ({})",
                    dir, hardwareManager.getActiveDevice("translate"));
        } catch (Exception e) {
            log.warn("Không thể nạp OpusMtOnnxEngine: {}", e.getMessage());
            closeQuietly();
        }
    }

    private void loadSessions() throws Exception {
        if (encPath == null || decPath == null || env == null) return;
        int threads = Math.max(1, ortThreads);
        OnnxHardwareManager.SessionBundle bEnc = hardwareManager.createSession(env, encPath, threads, "translate", false);
        this.encoderSession = bEnc.session();
        this.encOpts = bEnc.options();
        OnnxHardwareManager.SessionBundle bDec = hardwareManager.createSession(env, decPath, threads, "translate", false);
        this.decoderSession = bDec.session();
        this.decOpts = bDec.options();
    }

    public void reloadSessions() throws Exception {
        synchronized (lock) {
            closeQuietly();
            if (encPath != null && decPath != null && env != null) {
                loadSessions();
            }
        }
    }

    @PreDestroy
    public void destroy() {
        closeQuietly();
    }

    private void closeQuietly() {
        try { if (encoderSession != null) encoderSession.close(); } catch (Exception ignored) {}
        try { if (decoderSession != null) decoderSession.close(); } catch (Exception ignored) {}
        try { if (encOpts != null) encOpts.close(); } catch (Exception ignored) {}
        try { if (decOpts != null) decOpts.close(); } catch (Exception ignored) {}
        encoderSession = null;
        decoderSession = null;
        encOpts = null;
        decOpts = null;
    }

    public boolean isAvailable() {
        return encoderSession != null && decoderSession != null && idToPiece != null;
    }

    /**
     * Dịch một đoạn văn bản Tiếng Anh sang Tiếng Việt 100% Offline.
     */
    public String translateEnToVi(String text) {
        if (!isAvailable() || text == null || text.isBlank()) return "";
        String cleaned = text.trim();
        if (cleaned.isEmpty()) return "";

        synchronized (lock) {
            try {
                // Nếu câu quá dài (> 220 ký tự), tách nhẹ theo câu để dịch chính xác hơn
                if (cleaned.length() <= 220) {
                    return translateSingleSentence(cleaned);
                }
                String[] parts = cleaned.split("(?<=[.!?])\\s+");
                StringBuilder sb = new StringBuilder();
                for (String p : parts) {
                    String t = p.trim();
                    if (t.isEmpty()) continue;
                    String vi = translateSingleSentence(t);
                    if (!vi.isEmpty()) {
                        if (sb.length() > 0) sb.append(' ');
                        sb.append(vi);
                    }
                }
                return sb.toString().trim();
            } catch (Exception e) {
                log.warn("Lỗi dịch Offline opus-mt-en-vi: {}", e.getMessage());
                return "";
            }
        }
    }

    private String translateSingleSentence(String sentence) throws OrtException {
        long[] inputIds = encodeSentencePiece(sentence);
        if (inputIds.length <= 1) return "";
        long[] attnMask = new long[inputIds.length];
        Arrays.fill(attnMask, 1L);

        try (OnnxTensor idsTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(inputIds), new long[]{1, inputIds.length});
             OnnxTensor maskTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(attnMask), new long[]{1, attnMask.length})) {

            Map<String, OnnxTensor> encInputs = new HashMap<>(2);
            encInputs.put("input_ids", idsTensor);
            encInputs.put("attention_mask", maskTensor);

            try (OrtSession.Result encOut = encoderSession.run(encInputs)) {
                OnnxTensor encHidden = (OnnxTensor) encOut.get(0);
                return runDecoder(encHidden, maskTensor);
            }
        }
    }

    private String runDecoder(OnnxTensor encHidden, OnnxTensor encMask) throws OrtException {
        List<Integer> generated = new ArrayList<>();
        OrtSession.Result step0Result = null;
        OrtSession.Result prevStepResult = null;
        OnnxTensor emptyKv = null;
        OnnxTensor falseBranch = null;
        OnnxTensor trueBranch = null;

        try {
            emptyKv = OnnxTensor.createTensor(env, FloatBuffer.allocate(0), new long[]{1, NUM_HEADS, 0, HEAD_DIM});
            falseBranch = OnnxTensor.createTensor(env, new boolean[]{false});
            trueBranch = OnnxTensor.createTensor(env, new boolean[]{true});

            // Step 0: decoder_start_token_id = 53684
            Map<String, OnnxTensor> inputs0 = new HashMap<>(32);
            try (OnnxTensor decId0 = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{DECODER_START_ID}), new long[]{1, 1})) {
                inputs0.put("encoder_attention_mask", encMask);
                inputs0.put("input_ids", decId0);
                inputs0.put("encoder_hidden_states", encHidden);
                inputs0.put("use_cache_branch", falseBranch);
                for (int l = 0; l < NUM_LAYERS; l++) {
                    inputs0.put("past_key_values." + l + ".decoder.key", emptyKv);
                    inputs0.put("past_key_values." + l + ".decoder.value", emptyKv);
                    inputs0.put("past_key_values." + l + ".encoder.key", emptyKv);
                    inputs0.put("past_key_values." + l + ".encoder.value", emptyKv);
                }
                step0Result = decoderSession.run(inputs0);
            }

            OnnxTensor[] encKeys = new OnnxTensor[NUM_LAYERS];
            OnnxTensor[] encVals = new OnnxTensor[NUM_LAYERS];
            OnnxTensor[] decKeys = new OnnxTensor[NUM_LAYERS];
            OnnxTensor[] decVals = new OnnxTensor[NUM_LAYERS];
            for (int l = 0; l < NUM_LAYERS; l++) {
                decKeys[l] = (OnnxTensor) step0Result.get("present." + l + ".decoder.key").orElseThrow();
                decVals[l] = (OnnxTensor) step0Result.get("present." + l + ".decoder.value").orElseThrow();
                encKeys[l] = (OnnxTensor) step0Result.get("present." + l + ".encoder.key").orElseThrow();
                encVals[l] = (OnnxTensor) step0Result.get("present." + l + ".encoder.value").orElseThrow();
            }

            float[][][] logits0 = (float[][][]) step0Result.get(0).getValue();
            int nextToken = argmaxToken(logits0[0][0]);

            for (int step = 0; step < MAX_NEW_TOKENS; step++) {
                if (nextToken == EOS_ID || nextToken < 0) break;
                generated.add(nextToken);
                if (isRepeating(generated)) break;

                Map<String, OnnxTensor> inputs = new HashMap<>(32);
                OrtSession.Result curResult;
                try (OnnxTensor decId = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{nextToken}), new long[]{1, 1})) {
                    inputs.put("encoder_attention_mask", encMask);
                    inputs.put("input_ids", decId);
                    inputs.put("encoder_hidden_states", encHidden);
                    inputs.put("use_cache_branch", trueBranch);
                    for (int l = 0; l < NUM_LAYERS; l++) {
                        inputs.put("past_key_values." + l + ".decoder.key", decKeys[l]);
                        inputs.put("past_key_values." + l + ".decoder.value", decVals[l]);
                        inputs.put("past_key_values." + l + ".encoder.key", encKeys[l]);
                        inputs.put("past_key_values." + l + ".encoder.value", encVals[l]);
                    }
                    curResult = decoderSession.run(inputs);
                }

                if (prevStepResult != null) prevStepResult.close();
                prevStepResult = curResult;

                for (int l = 0; l < NUM_LAYERS; l++) {
                    decKeys[l] = (OnnxTensor) curResult.get("present." + l + ".decoder.key").orElseThrow();
                    decVals[l] = (OnnxTensor) curResult.get("present." + l + ".decoder.value").orElseThrow();
                }
                float[][][] logits = (float[][][]) curResult.get(0).getValue();
                nextToken = argmaxToken(logits[0][0]);
            }
        } finally {
            if (prevStepResult != null) prevStepResult.close();
            if (step0Result != null) step0Result.close();
            if (emptyKv != null) emptyKv.close();
            if (falseBranch != null) falseBranch.close();
            if (trueBranch != null) trueBranch.close();
        }

        return decodePieces(generated);
    }

    private static int argmaxToken(float[] logits) {
        int best = EOS_ID;
        float bestVal = Float.NEGATIVE_INFINITY;
        for (int i = 0; i < logits.length; i++) {
            if (i == PAD_ID) continue; // bad_words_ids = [53684]
            if (logits[i] > bestVal) {
                bestVal = logits[i];
                best = i;
            }
        }
        return best;
    }

    private static boolean isRepeating(List<Integer> tokens) {
        int n = tokens.size();
        if (n < 12) return false;
        for (int pat = 1; pat <= 4; pat++) {
            if (n < pat * 4) continue;
            boolean same = true;
            for (int r = 1; r < 4 && same; r++) {
                for (int k = 0; k < pat; k++) {
                    if (!Objects.equals(tokens.get(n - 1 - k), tokens.get(n - 1 - r * pat - k))) {
                        same = false;
                        break;
                    }
                }
            }
            if (same) return true;
        }
        return false;
    }

    // ==================== SENTENCEPIECE UNIGRAM TOKENIZER (VITERBI DP) ====================

    private void loadUnigramTokenizer(Path tokPath) throws Exception {
        JsonNode root = mapper.readTree(tokPath.toFile());
        JsonNode vocab = root.path("model").path("vocab");
        int n = vocab.size();
        this.idToPiece = new String[n];
        this.pieceToScore = new HashMap<>(n * 2);
        int maxL = 1;
        for (int i = 0; i < n; i++) {
            JsonNode pair = vocab.get(i);
            String piece = pair.get(0).asText();
            double score = pair.get(1).asDouble(-10.0);
            idToPiece[i] = piece;
            // Tránh ghi đè piece đặc biệt
            if (i != EOS_ID && i != UNK_ID && i != PAD_ID && !piece.isEmpty()) {
                pieceToScore.putIfAbsent(piece, new PieceScore(i, score));
                if (piece.length() > maxL) maxL = piece.length();
            }
        }
        this.maxPieceLen = Math.min(32, maxL);
    }

    private long[] encodeSentencePiece(String text) {
        String[] words = text.trim().split("\\s+");
        List<Long> ids = new ArrayList<>(words.length * 2 + 2);
        for (String w : words) {
            if (w.isEmpty()) continue;
            String s = SPIECE_UNDER + w;
            viterbiEncodeWord(s, ids);
            if (ids.size() >= 480) break;
        }
        ids.add((long) EOS_ID);
        long[] out = new long[ids.size()];
        for (int i = 0; i < ids.size(); i++) out[i] = ids.get(i);
        return out;
    }

    private void viterbiEncodeWord(String s, List<Long> out) {
        int n = s.length();
        double[] bestScore = new double[n + 1];
        int[] bestPrev = new int[n + 1];
        int[] bestToken = new int[n + 1];
        Arrays.fill(bestScore, Double.NEGATIVE_INFINITY);
        bestScore[0] = 0.0;

        for (int i = 0; i < n; i++) {
            if (bestScore[i] == Double.NEGATIVE_INFINITY) continue;
            int maxEnd = Math.min(n, i + maxPieceLen);
            boolean matchedAny = false;
            for (int j = i + 1; j <= maxEnd; j++) {
                PieceScore ps = pieceToScore.get(s.substring(i, j));
                if (ps != null) {
                    matchedAny = true;
                    double cand = bestScore[i] + ps.score();
                    if (cand > bestScore[j]) {
                        bestScore[j] = cand;
                        bestPrev[j] = i;
                        bestToken[j] = ps.id();
                    }
                }
            }
            if (!matchedAny) {
                // Fallback <unk> cho 1 ký tự
                double cand = bestScore[i] - 25.0;
                if (cand > bestScore[i + 1]) {
                    bestScore[i + 1] = cand;
                    bestPrev[i + 1] = i;
                    bestToken[i + 1] = UNK_ID;
                }
            }
        }

        List<Integer> rev = new ArrayList<>();
        int cur = n;
        while (cur > 0) {
            rev.add(bestToken[cur]);
            cur = bestPrev[cur];
        }
        for (int i = rev.size() - 1; i >= 0; i--) {
            out.add((long) rev.get(i));
        }
    }

    private String decodePieces(List<Integer> tokenIds) {
        StringBuilder sb = new StringBuilder();
        for (int id : tokenIds) {
            if (id <= 1 || id == PAD_ID || id >= idToPiece.length) continue;
            String p = idToPiece[id];
            if (p != null) sb.append(p);
        }
        return sb.toString()
                .replace(SPIECE_UNDER, ' ')
                .replaceAll("\\s+", " ")
                .trim();
    }
}
