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
import java.nio.LongBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.stream.Stream;

/**
 * Engine suy luận Piper VITS ONNX viết thuần Java 17.
 * Tự động quét mọi cặp *.onnx + *.onnx.json trong thư mục models/piper/.
 * Xuất sóng âm đã resample về 48 kHz để trộn mượt với giọng VieOffine trong Hội thoại & SRT.
 */
@Service
public class PiperOnnxEngine {

    private static final Logger log = LoggerFactory.getLogger(PiperOnnxEngine.class);
    private static final int TARGET_SAMPLE_RATE = 48_000;

    public record PiperVoiceInfo(
            String id,
            String displayName,
            String description,
            String modelKey,
            int speakerId
    ) {}

    private static final class LoadedPiperModel {
        final String modelKey;
        final OrtSession session;
        final int sampleRate;
        final int numSpeakers;
        final float noiseScale;
        final float lengthScale;
        final float noiseW;
        final Map<String, int[]> phonemeIdMap;
        final boolean hasSidInput;

        LoadedPiperModel(
                String modelKey,
                OrtSession session,
                int sampleRate,
                int numSpeakers,
                float noiseScale,
                float lengthScale,
                float noiseW,
                Map<String, int[]> phonemeIdMap
        ) {
            this.modelKey = modelKey;
            this.session = session;
            this.sampleRate = sampleRate;
            this.numSpeakers = numSpeakers;
            this.noiseScale = noiseScale;
            this.lengthScale = lengthScale;
            this.noiseW = noiseW;
            this.phonemeIdMap = phonemeIdMap;
            this.hasSidInput = session.getInputNames().contains("sid");
        }
    }

    private final ObjectMapper objectMapper;
    private final SeaG2pDictionary g2pDictionary;
    private final String piperDirConfig;
    private final int ortThreads;
    private final Object inferLock = new Object();

    private OrtEnvironment env;
    private final Map<String, LoadedPiperModel> models = new LinkedHashMap<>();
    private final Map<String, PiperVoiceInfo> voices = new LinkedHashMap<>();

    public PiperOnnxEngine(
            ObjectMapper objectMapper,
            SeaG2pDictionary g2pDictionary,
            @Value("${vieoffine.piper.dir:models/piper}") String piperDirConfig,
            @Value("${vieoffine.ort.threads:4}") int ortThreads
    ) {
        this.objectMapper = objectMapper;
        this.g2pDictionary = g2pDictionary;
        this.piperDirConfig = piperDirConfig;
        this.ortThreads = ortThreads;
    }

    @PostConstruct
    public void init() {
        reload();
    }

    public void reload() {
        synchronized (inferLock) {
            close();
            models.clear();
            voices.clear();

            Path dir = ModelPathResolver.resolveDir(piperDirConfig, "VIEOFFINE_PIPER_DIR", "models/piper", null);
            if (dir == null || !Files.isDirectory(dir)) {
                log.info("Không tìm thấy thư mục Piper models ({}), bỏ qua Piper engine.", piperDirConfig);
                return;
            }
            try {
                env = OrtEnvironment.getEnvironment();
                OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
                opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
                opts.setInterOpNumThreads(1);
                opts.setIntraOpNumThreads(Math.max(1, ortThreads));
                opts.addConfigEntry("session.intra_op.allow_spinning", "0");

                try (Stream<Path> files = Files.list(dir)) {
                    List<Path> onnxFiles = files
                            .filter(p -> p.getFileName().toString().endsWith(".onnx"))
                            .sorted()
                            .toList();

                    for (Path onnxPath : onnxFiles) {
                        Path jsonPath = Path.of(onnxPath.toString() + ".json");
                        if (!Files.isRegularFile(jsonPath)) {
                            log.warn("Bỏ qua {} vì thiếu file cấu hình .onnx.json", onnxPath.getFileName());
                            continue;
                        }
                        loadPiperModel(onnxPath, jsonPath, opts);
                    }
                }
                if (!voices.isEmpty()) {
                    log.info("⚡ Đã nạp {} giọng Piper ONNX từ {}", voices.size(), dir);
                }
            } catch (Exception e) {
                log.error("Lỗi khởi tạo Piper ONNX engine: {}", e.getMessage());
            }
        }
    }

    private void loadPiperModel(Path onnxPath, Path jsonPath, OrtSession.SessionOptions opts) throws Exception {
        String filename = onnxPath.getFileName().toString();
        String modelKey = filename.substring(0, filename.length() - 5); // bỏ .onnx

        JsonNode cfg = objectMapper.readTree(jsonPath.toFile());
        int sr = cfg.path("audio").path("sample_rate").asInt(22050);
        int numSpeakers = cfg.path("num_speakers").asInt(1);
        float noiseScale = (float) cfg.path("inference").path("noise_scale").asDouble(0.667);
        float lengthScale = (float) cfg.path("inference").path("length_scale").asDouble(1.0);
        float noiseW = (float) cfg.path("inference").path("noise_w").asDouble(0.8);

        Map<String, int[]> idMap = new HashMap<>();
        JsonNode mapNode = cfg.path("phoneme_id_map");
        Iterator<Map.Entry<String, JsonNode>> fields = mapNode.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> e = fields.next();
            JsonNode arr = e.getValue();
            int[] ids = new int[arr.size()];
            for (int i = 0; i < arr.size(); i++) {
                ids[i] = arr.get(i).asInt();
            }
            idMap.put(e.getKey(), ids);
        }

        OrtSession session = env.createSession(onnxPath.toString(), opts);
        LoadedPiperModel model = new LoadedPiperModel(
                modelKey, session, sr, numSpeakers, noiseScale, lengthScale, noiseW, idMap
        );
        models.put(modelKey, model);

        String lowerKey = modelKey.toLowerCase(Locale.ROOT);
        String shortLabel;
        if (lowerKey.contains("ngocngan")) {
            shortLabel = "Ngọc Ngạn (Piper)";
        } else if (lowerKey.contains("vn_cake")) {
            shortLabel = "VN Cake (Piper)";
        } else if (lowerKey.contains("csa")) {
            shortLabel = "Piper CSA";
        } else {
            shortLabel = "Piper " + modelKey;
        }
        JsonNode spkMap = cfg.path("speaker_id_map");
        if (spkMap.isObject() && !spkMap.isEmpty()) {
            List<Map.Entry<String, Integer>> spks = new ArrayList<>();
            Iterator<Map.Entry<String, JsonNode>> it = spkMap.fields();
            while (it.hasNext()) {
                Map.Entry<String, JsonNode> e = it.next();
                spks.add(Map.entry(e.getKey(), e.getValue().asInt()));
            }
            spks.sort(Comparator.comparingInt(Map.Entry::getValue));
            for (Map.Entry<String, Integer> spk : spks) {
                int sid = spk.getValue();
                String voiceId = "piper:" + modelKey + ":" + sid;
                String display = shortLabel + " #" + spk.getKey();
                voices.put(voiceId, new PiperVoiceInfo(
                        voiceId, display, "Piper VITS · Siêu nhanh (" + sr + "Hz)", modelKey, sid
                ));
            }
        } else {
            String voiceId = "piper:" + modelKey + ":0";
            voices.put(voiceId, new PiperVoiceInfo(
                    voiceId, shortLabel, "Piper VITS · Siêu nhanh (" + sr + "Hz)", modelKey, 0
            ));
        }
    }

    @PreDestroy
    public void close() {
        for (LoadedPiperModel m : models.values()) {
            try {
                m.session.close();
            } catch (Exception ignored) {
            }
        }
    }

    public boolean supportsVoice(String voiceId) {
        return voiceId != null && voices.containsKey(voiceId);
    }

    public List<PiperVoiceInfo> listVoices() {
        return new ArrayList<>(voices.values());
    }

    public byte[] synthesizeWav(String text, String voiceId) throws OrtException {
        PiperVoiceInfo info = voices.get(voiceId);
        if (info == null) {
            throw new IllegalArgumentException("Không tìm thấy giọng Piper: " + voiceId);
        }
        LoadedPiperModel model = models.get(info.modelKey());
        List<String> chunks = VietnameseG2p.splitChunks(text, 240);
        if (chunks.isEmpty()) {
            throw new IllegalArgumentException("Văn bản trống.");
        }

        List<float[]> parts = new ArrayList<>();
        int gapSamples = (int) (TARGET_SAMPLE_RATE * 0.15);
        int leadPadSamples = (int) (TARGET_SAMPLE_RATE * 0.12); // 120ms leading silence prevents audio device / browser wake-up clipping
        int tailPadSamples = (int) (TARGET_SAMPLE_RATE * 0.08); // 80ms trailing silence prevents abrupt tail cutoff

        synchronized (inferLock) {
            for (int i = 0; i < chunks.size(); i++) {
                String phonemes = VietnameseG2p.phonemize(chunks.get(i), g2pDictionary);
                if (phonemes.isBlank()) continue;
                float[] wavNative = inferSingle(model, phonemes, info.speakerId());
                if (wavNative.length > 0) {
                    float[] wav48k = AudioProcessor.resample(wavNative, model.sampleRate, TARGET_SAMPLE_RATE);
                    parts.add(wav48k);
                }
            }
        }

        int totalSamples = leadPadSamples + tailPadSamples;
        for (int i = 0; i < parts.size(); i++) {
            totalSamples += parts.get(i).length;
            if (i + 1 < parts.size()) {
                totalSamples += gapSamples;
            }
        }

        float[] joined = new float[totalSamples];
        int offset = leadPadSamples;
        for (int i = 0; i < parts.size(); i++) {
            float[] p = parts.get(i);
            System.arraycopy(p, 0, joined, offset, p.length);
            offset += p.length;
            if (i + 1 < parts.size()) {
                offset += gapSamples;
            }
        }
        return WavEncoder.encodePcm16(joined, TARGET_SAMPLE_RATE);
    }

    private float[] inferSingle(LoadedPiperModel model, String phonemes, int speakerId) throws OrtException {
        long[] ids = encodePhonemesToIds(model.phonemeIdMap, phonemes);
        if (ids.length <= 2) {
            return new float[0];
        }

        Map<String, OnnxTensor> feed = new HashMap<>();
        OnnxTensor inputTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(ids), new long[]{1, ids.length});
        OnnxTensor lenTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{ids.length}), new long[]{1});
        OnnxTensor scalesTensor = OnnxTensor.createTensor(
                env,
                FloatBuffer.wrap(new float[]{model.noiseScale, model.lengthScale, model.noiseW}),
                new long[]{3}
        );
        OnnxTensor sidTensor = null;

        feed.put("input", inputTensor);
        feed.put("input_lengths", lenTensor);
        feed.put("scales", scalesTensor);
        if (model.hasSidInput) {
            sidTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{speakerId}), new long[]{1});
            feed.put("sid", sidTensor);
        }

        try (OrtSession.Result res = model.session.run(feed)) {
            OnnxTensor outTensor = (OnnxTensor) res.get(0);
            FloatBuffer fb = outTensor.getFloatBuffer();
            float[] wav = new float[fb.remaining()];
            fb.get(wav);
            return wav;
        } finally {
            inputTensor.close();
            lenTensor.close();
            scalesTensor.close();
            if (sidTensor != null) {
                sidTensor.close();
            }
        }
    }

    private static long[] encodePhonemesToIds(Map<String, int[]> idMap, String phonemes) {
        int padId = idMap.getOrDefault("_", new int[]{0})[0];
        int bosId = idMap.getOrDefault("^", new int[]{1})[0];
        int eosId = idMap.getOrDefault("$", new int[]{2})[0];

        List<Long> out = new ArrayList<>(phonemes.length() * 2 + 4);
        out.add((long) bosId);
        out.add((long) padId);

        for (int i = 0; i < phonemes.length(); i++) {
            String ch = String.valueOf(phonemes.charAt(i));
            int[] mapped = idMap.get(ch);
            if (mapped != null) {
                for (int id : mapped) {
                    out.add((long) id);
                    out.add((long) padId);
                }
            }
        }
        out.add((long) eosId);

        long[] arr = new long[out.size()];
        for (int i = 0; i < out.size(); i++) {
            arr[i] = out.get(i);
        }
        return arr;
    }
}
