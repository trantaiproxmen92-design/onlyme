package com.vieoffine.standalone.engine;

import ai.onnxruntime.*;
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
 * Silero VAD v5 ONNX chạy thuần Java 17 + ONNX Runtime CPU (tham khảo SoundText SileroOnnxVad & StreamingVadSegmenter).
 * Phân biệt chính xác tiếng nói người với nhạc nền / tạp âm để cắt mốc phụ đề SRT sắc nét.
 */
@Service
public class SileroVadOnnxEngine {

    private static final Logger log = LoggerFactory.getLogger(SileroVadOnnxEngine.class);

    public static final int SAMPLE_RATE = 16_000;
    private static final int WINDOW_SAMPLES = 512;  // 32 ms
    private static final int CONTEXT_SAMPLES = 64;  // 4 ms
    private static final int INPUT_SAMPLES = WINDOW_SAMPLES + CONTEXT_SAMPLES; // 576

    private final String configuredSttDir;
    private final Object lock = new Object();

    private OrtEnvironment env;
    private OrtSession session;

    public SileroVadOnnxEngine(@Value("${vieoffine.soundtext.dir:models/soundtext}") String configuredSttDir) {
        this.configuredSttDir = configuredSttDir;
    }

    @PostConstruct
    public void init() {
        try {
            Path dir = ModelPathResolver.resolveDir(configuredSttDir, "SOUNDTEXT_MODELS_DIR", "models/soundtext", "silero_vad.onnx");
            if (dir == null) {
                log.info("Không tìm thấy silero_vad.onnx — sẽ dùng Energy VAD dự phòng.");
                return;
            }
            Path modelPath = dir.resolve("silero_vad.onnx");
            if (!Files.isRegularFile(modelPath)) return;

            this.env = OrtEnvironment.getEnvironment();
            OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
            opts.setIntraOpNumThreads(1);
            opts.setInterOpNumThreads(1);
            opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
            this.session = env.createSession(modelPath.toString(), opts);
            log.info("✓ Đã nạp thành công AI Silero VAD v5 ONNX từ {}", modelPath);
        } catch (Exception e) {
            log.warn("Không thể nạp Silero VAD ONNX: {}", e.getMessage());
            closeQuietly();
        }
    }

    @PreDestroy
    public void destroy() {
        closeQuietly();
    }

    private void closeQuietly() {
        try { if (session != null) session.close(); } catch (Exception ignored) {}
        session = null;
    }

    public boolean isAvailable() {
        return session != null;
    }

    /**
     * Cắt toàn bộ các đoạn có tiếng nói người trong PCM 16 kHz bằng mạng nơ-ron Silero VAD
     * với ngưỡng trễ (hysteresis 0.45 / 0.30), pre-roll 320ms, post-roll 220ms và tự chia câu dài <= 11s tại điểm ít lời nhất.
     */
    public List<int[]> detectSpeechSlices(float[] pcm16k) throws OrtException {
        if (!isAvailable() || pcm16k == null || pcm16k.length < WINDOW_SAMPLES) {
            return Collections.emptyList();
        }

        int numFrames = pcm16k.length / WINDOW_SAMPLES;
        float[] probs = new float[numFrames];

        synchronized (lock) {
            float[] state = new float[2 * 1 * 128];
            float[] context = new float[CONTEXT_SAMPLES];
            float[] inputBuf = new float[INPUT_SAMPLES];

            try (OnnxTensor srTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{SAMPLE_RATE}), new long[]{})) {
                for (int f = 0; f < numFrames; f++) {
                    System.arraycopy(context, 0, inputBuf, 0, CONTEXT_SAMPLES);
                    System.arraycopy(pcm16k, f * WINDOW_SAMPLES, inputBuf, CONTEXT_SAMPLES, WINDOW_SAMPLES);

                    Map<String, OnnxTensor> inputs = new HashMap<>(4);
                    try (OnnxTensor inTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(inputBuf), new long[]{1, INPUT_SAMPLES});
                         OnnxTensor stTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(state), new long[]{2, 1, 128})) {
                        inputs.put("input", inTensor);
                        inputs.put("state", stTensor);
                        inputs.put("sr", srTensor);

                        try (OrtSession.Result res = session.run(inputs)) {
                            FloatBuffer outProb = ((OnnxTensor) res.get(0)).getFloatBuffer();
                            probs[f] = outProb.get(0);
                            FloatBuffer outState = ((OnnxTensor) res.get(1)).getFloatBuffer();
                            outState.get(state);
                        }
                    }

                    System.arraycopy(inputBuf, INPUT_SAMPLES - CONTEXT_SAMPLES, context, 0, CONTEXT_SAMPLES);
                }
            }
        }

        // Hysteresis segmentation (tham khảo SoundText StreamingVadSegmenter)
        final float threshOn = 0.45f;
        final float threshOff = 0.30f;
        final int minSilenceFrames = Math.round(520f / 32f); // ~16 frames = 512ms
        final int minSpeechFrames = Math.round(260f / 32f);  // ~8 frames = 256ms
        final int preRollFrames = Math.round(280f / 32f);    // ~9 frames = 288ms
        final int postRollFrames = Math.round(200f / 32f);   // ~6 frames = 192ms
        final int maxSegFrames = Math.round(11_000f / 32f);  // ~11 giây
        final int minSplitFrames = Math.round(5_500f / 32f); // ~5.5 giây

        List<int[]> rawRanges = new ArrayList<>();
        boolean triggered = false;
        int startFrame = 0;
        int silenceCount = 0;

        for (int f = 0; f < numFrames; f++) {
            float p = probs[f];
            if (!triggered) {
                if (p >= threshOn) {
                    triggered = true;
                    startFrame = Math.max(0, f - preRollFrames);
                    silenceCount = 0;
                }
            } else {
                if (p < threshOff) {
                    silenceCount++;
                    if (silenceCount >= minSilenceFrames) {
                        int endFrame = Math.min(numFrames, f - silenceCount + postRollFrames);
                        if (endFrame - startFrame >= minSpeechFrames) {
                            rawRanges.add(new int[]{startFrame, endFrame});
                        }
                        triggered = false;
                        silenceCount = 0;
                    }
                } else {
                    silenceCount = 0;
                }
            }
        }
        if (triggered) {
            int endFrame = numFrames;
            if (endFrame - startFrame >= minSpeechFrames) {
                rawRanges.add(new int[]{startFrame, endFrame});
            }
        }

        // Gộp các đoạn cách nhau < 300ms
        int mergeGapFrames = Math.round(300f / 32f);
        List<int[]> merged = new ArrayList<>();
        for (int[] r : rawRanges) {
            if (!merged.isEmpty() && r[0] - merged.get(merged.size() - 1)[1] <= mergeGapFrames) {
                merged.get(merged.size() - 1)[1] = r[1];
            } else {
                merged.add(new int[]{r[0], r[1]});
            }
        }

        // Chia các đoạn quá dài (> 11s) tại khung có xác suất tiếng nói thấp nhất (khoảng nghỉ tự nhiên giữa 2 câu)
        List<int[]> slices = new ArrayList<>();
        for (int[] r : merged) {
            int cur = r[0];
            while (r[1] - cur > maxSegFrames) {
                int s0 = cur + minSplitFrames;
                int s1 = Math.min(r[1] - minSpeechFrames, cur + maxSegFrames);
                int bestF = s1;
                float bestProb = Float.MAX_VALUE;
                for (int k = s0; k <= s1; k++) {
                    if (probs[k] < bestProb) {
                        bestProb = probs[k];
                        bestF = k;
                    }
                }
                slices.add(new int[]{cur * WINDOW_SAMPLES, Math.min(pcm16k.length, bestF * WINDOW_SAMPLES)});
                cur = bestF;
            }
            if (r[1] - cur >= minSpeechFrames) {
                slices.add(new int[]{cur * WINDOW_SAMPLES, Math.min(pcm16k.length, r[1] * WINDOW_SAMPLES)});
            }
        }
        return slices;
    }
}
