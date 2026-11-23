package com.vieoffine.standalone.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Repository;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

@Repository
public class UserVoicesRepository {

    private static final Logger log = LoggerFactory.getLogger(UserVoicesRepository.class);

    public record SavedVoice(
            String id,
            String description,
            String gender,
            boolean isSaved,
            Integer featured,
            float[] speakerEmb,
            long[][] refCodes
    ) {}

    public record VoiceSummary(
            String id,
            String description,
            String gender,
            boolean isSaved,
            Integer featured
    ) {}

    private final ObjectMapper objectMapper;
    private final String configuredVoicesFile;
    private final Map<String, SavedVoice> voices = new LinkedHashMap<>();

    public UserVoicesRepository(
            ObjectMapper objectMapper,
            @Value("${vieoffine.voices.file:}") String configuredVoicesFile
    ) {
        this.objectMapper = objectMapper;
        this.configuredVoicesFile = configuredVoicesFile;
    }

    public Path resolveVoicesPath() {
        if (configuredVoicesFile != null && !configuredVoicesFile.isBlank()) {
            return Path.of(configuredVoicesFile);
        }
        String envPath = System.getenv("USER_VOICES_PATH");
        if (envPath != null && !envPath.isBlank()) {
            return Path.of(envPath);
        }
        String vieneuHome = System.getenv("VIENEU_HOME");
        Path dir = (vieneuHome != null && !vieneuHome.isBlank())
                ? Path.of(vieneuHome)
                : Path.of(System.getProperty("user.home"), ".vieneu");
        return dir.resolve("user_voices_v3_turbo.json");
    }

    @PostConstruct
    public synchronized int reload() {
        voices.clear();
        int builtInCount = loadBuiltInVoices();
        int userCount = loadUserSavedVoices();
        log.info("💾 Tổng số giọng đã nạp: {} ({} giọng mặc định + {} giọng tự lưu)",
                voices.size(), builtInCount, userCount);
        return voices.size();
    }

    private int loadBuiltInVoices() {
        ClassPathResource res = new ClassPathResource("voices_v3_turbo.json");
        if (!res.exists()) {
            log.warn("Không tìm thấy voices_v3_turbo.json trong classpath");
            return 0;
        }
        try (InputStream is = res.getInputStream()) {
            JsonNode root = objectMapper.readTree(is);
            return parsePresets(root, false);
        } catch (IOException e) {
            log.error("Lỗi đọc voices_v3_turbo.json: {}", e.getMessage());
            return 0;
        }
    }

    private int loadUserSavedVoices() {
        Path path = resolveVoicesPath();
        if (!Files.isRegularFile(path)) {
            log.warn("Không tìm thấy file giọng tự lưu: {}", path);
            return 0;
        }
        try {
            JsonNode root = objectMapper.readTree(path.toFile());
            return parsePresets(root, true);
        } catch (IOException e) {
            log.error("Lỗi đọc file giọng tự lưu {}: {}", path, e.getMessage());
            return 0;
        }
    }

    private int parsePresets(JsonNode root, boolean isSaved) {
        JsonNode presets = root.get("presets");
        if (presets == null || !presets.isObject()) {
            return 0;
        }
        int loaded = 0;
        Iterator<Map.Entry<String, JsonNode>> fields = presets.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> entry = fields.next();
            String name = entry.getKey();
            JsonNode node = entry.getValue();
            JsonNode embNode = node.get("speaker_emb");
            if (embNode == null || !embNode.isArray() || embNode.isEmpty()) {
                continue;
            }
            float[] emb = new float[embNode.size()];
            for (int i = 0; i < embNode.size(); i++) {
                emb[i] = (float) embNode.get(i).asDouble();
            }

            long[][] codes = null;
            JsonNode codesNode = node.get("codes");
            if (codesNode != null && codesNode.isArray() && !codesNode.isEmpty()) {
                codes = new long[codesNode.size()][];
                for (int t = 0; t < codesNode.size(); t++) {
                    JsonNode row = codesNode.get(t);
                    codes[t] = new long[row.size()];
                    for (int c = 0; c < row.size(); c++) {
                        codes[t][c] = row.get(c).asLong();
                    }
                }
            }

            String desc = node.path("description").asText(isSaved ? "giọng đã lưu" : "");
            String gender = node.path("gender").asText("");
            Integer featured = (node.has("featured") && !node.get("featured").isNull())
                    ? node.get("featured").asInt()
                    : null;

            voices.put(name, new SavedVoice(name, desc, gender, isSaved, featured, emb, codes));
            loaded++;
        }
        return loaded;
    }

    public synchronized List<VoiceSummary> listSummaries() {
        List<VoiceSummary> list = new ArrayList<>();
        for (SavedVoice v : voices.values()) {
            list.add(new VoiceSummary(v.id(), v.description(), v.gender(), v.isSaved(), v.featured()));
        }
        // Sắp xếp: giọng tự lưu lên đầu, sau đó tới giọng featured, cuối cùng là các giọng còn lại
        list.sort(Comparator
                .comparing((VoiceSummary v) -> !v.isSaved())
                .thenComparing(v -> v.featured() == null)
                .thenComparingInt(v -> v.featured() != null ? v.featured() : Integer.MAX_VALUE));
        return list;
    }

    public synchronized Optional<SavedVoice> findById(String id) {
        return Optional.ofNullable(voices.get(id));
    }

    public synchronized VoiceSummary saveUserVoice(
            String rawName,
            String description,
            float[] speakerEmb,
            long[][] refCodes
    ) throws IOException {
        String name = rawName == null ? "" : rawName.trim();
        if (name.isEmpty()) {
            throw new IllegalArgumentException("Hãy đặt tên cho giọng.");
        }
        if (name.length() > 40) {
            throw new IllegalArgumentException("Tên giọng tối đa 40 ký tự.");
        }
        if (name.contains("—")) {
            throw new IllegalArgumentException("Tên giọng không được chứa dấu gạch dài (—).");
        }
        SavedVoice existing = voices.get(name);
        if (existing != null && !existing.isSaved()) {
            throw new IllegalArgumentException("'" + name + "' là giọng mặc định, hãy chọn tên khác.");
        }

        String desc = (description == null || description.isBlank()) ? "giọng đã lưu" : description.trim();
        SavedVoice saved = new SavedVoice(name, desc, "", true, null, speakerEmb, refCodes);
        voices.put(name, saved);
        persistUserVoices();
        return new VoiceSummary(saved.id(), saved.description(), saved.gender(), true, null);
    }

    public synchronized void deleteUserVoice(String name) throws IOException {
        SavedVoice existing = voices.get(name);
        if (existing == null || !existing.isSaved()) {
            throw new IllegalArgumentException("Chỉ xoá được giọng do bạn tự lưu.");
        }
        voices.remove(name);
        persistUserVoices();
    }

    private void persistUserVoices() throws IOException {
        Path path = resolveVoicesPath();
        if (path.getParent() != null) {
            Files.createDirectories(path.getParent());
        }
        Map<String, Object> presets = new LinkedHashMap<>();
        for (SavedVoice v : voices.values()) {
            if (!v.isSaved()) continue;
            List<Double> embList = new ArrayList<>(v.speakerEmb().length);
            for (float x : v.speakerEmb()) {
                embList.add(Math.round(x * 1_000_000.0) / 1_000_000.0);
            }
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("description", v.description());
            entry.put("gender", v.gender());
            entry.put("speaker_emb", embList);
            entry.put("codes", v.refCodes());
            entry.put("style_name", "tu_nhien");
            presets.put(v.id(), entry);
        }

        Map<String, Object> root = new LinkedHashMap<>();
        root.put("meta", Map.of("note", "VieOffine v3 turbo voices saved from Java 17 Standalone Web"));
        root.put("presets", presets);

        Path tmp = path.resolveSibling(path.getFileName() + ".tmp");
        objectMapper.writeValue(tmp.toFile(), root);
        Files.move(tmp, path, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        log.info("💾 Đã lưu {} giọng vào {}", presets.size(), path);
    }
}
