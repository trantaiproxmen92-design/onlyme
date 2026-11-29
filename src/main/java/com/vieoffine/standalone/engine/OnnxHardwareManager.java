package com.vieoffine.standalone.engine;

import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtProvider;
import ai.onnxruntime.OrtSession;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * Quản lý thiết bị tăng tốc phần cứng ONNX Runtime (DirectML / CUDA GPU vs CPU)
 * cho các engine hỗ trợ tăng tốc, kèm cơ chế tự động fallback an toàn về CPU.
 */
@Component
public class OnnxHardwareManager {

    private static final Logger log = LoggerFactory.getLogger(OnnxHardwareManager.class);

    public static final List<String> ENGINE_KEYS = List.of(
            "omnivoice", "vieoffine", "denoiser"
    );

    public record SessionBundle(
            OrtSession session,
            OrtSession.SessionOptions options,
            String activeDevice
    ) {}

    private final ObjectMapper objectMapper;
    private final Path settingsPath = Path.of(System.getProperty("user.home"), ".vieneu", "gpu_settings.json");

    private final Map<String, Boolean> gpuPrefs = new ConcurrentHashMap<>();
    private final Map<String, String> activeDevices = new ConcurrentHashMap<>();
    private final Map<String, String> lastErrors = new ConcurrentHashMap<>();

    private volatile int gpuDeviceId = 0;
    private volatile boolean directMlAvailable = false;
    private volatile boolean cudaAvailable = false;
    private volatile List<String> availableProviders = List.of();
    private volatile String gpuName = "";

    public OnnxHardwareManager(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
        for (String key : ENGINE_KEYS) {
            gpuPrefs.put(key, false);
            activeDevices.put(key, "CPU");
        }
    }

    @PostConstruct
    public void init() {
        detectProviders();
        this.gpuName = detectGpuAdapterName();
        loadSettings();
        log.info("🎮 ONNX Hardware: providers={} · gpuAvailable={} · gpuName='{}'",
                availableProviders, isGpuAvailable(), gpuName);
    }

    private void detectProviders() {
        try {
            EnumSet<OrtProvider> providers = OrtEnvironment.getAvailableProviders();
            List<String> names = new ArrayList<>();
            boolean hasDml = false;
            boolean hasCuda = false;
            for (OrtProvider p : providers) {
                String n = p.name();
                names.add(n);
                String up = n.toUpperCase(Locale.ROOT);
                if (up.contains("DML") || up.contains("DIRECTML") || up.contains("DIRECT_ML")) hasDml = true;
                if (up.contains("CUDA")) hasCuda = true;
            }
            this.availableProviders = List.copyOf(names);
            this.directMlAvailable = hasDml;
            this.cudaAvailable = hasCuda;
        } catch (Throwable t) {
            if (isNativeLinkFailure(t)) {
                log.error("❌ Không thể nạp native DLL của ONNX Runtime DirectML 1.26.0 ({}). "
                        + "Thường do JDK 17 cũ đi kèm msvcp140.dll < 14.40 (ví dụ JDK 17.0.12). "
                        + "Hãy dùng Java 17.0.13+ (như tools/jdk-17 — Eclipse Temurin 17.0.21).",
                        rootCauseMessage(t));
            } else {
                log.warn("Không dò được danh sách ONNX providers: {}", rootCauseMessage(t));
            }
            this.availableProviders = List.of("CPU");
            this.directMlAvailable = false;
            this.cudaAvailable = false;
        }
    }

    private static boolean isNativeLinkFailure(Throwable t) {
        for (Throwable cur = t; cur != null; cur = cur.getCause()) {
            if (cur instanceof UnsatisfiedLinkError
                    || cur instanceof NoClassDefFoundError
                    || cur instanceof ExceptionInInitializerError) {
                return true;
            }
        }
        return false;
    }

    private static String rootCauseMessage(Throwable t) {
        Throwable cur = t;
        while (cur.getCause() != null) {
            cur = cur.getCause();
        }
        return cur.getMessage() != null ? cur.getMessage() : cur.getClass().getSimpleName();
    }

    private String detectGpuAdapterName() {
        String smi = runQuickCmd(3, "nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader");
        if (smi != null && !smi.isBlank()) {
            return smi.lines().findFirst().orElse("").trim();
        }
        String ps = runQuickCmd(4, "powershell", "-NoProfile", "-Command",
                "(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notlike '*Virtual*' -and $_.Name -notlike '*Basic*' } | Select-Object -First 1 -ExpandProperty Name)");
        return ps != null ? ps.lines().findFirst().orElse("").trim() : "";
    }

    private static String runQuickCmd(int timeoutSec, String... cmd) {
        try {
            Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            if (!p.waitFor(timeoutSec, TimeUnit.SECONDS)) {
                p.destroyForcibly();
                return "";
            }
            if (p.exitValue() != 0) return "";
            try (InputStream in = p.getInputStream()) {
                return new String(in.readNBytes(4096), StandardCharsets.UTF_8).trim();
            }
        } catch (Exception ignored) {
            return "";
        }
    }

    private synchronized void loadSettings() {
        try {
            if (!Files.isRegularFile(settingsPath)) return;
            JsonNode root = objectMapper.readTree(settingsPath.toFile());
            if (root.has("gpuDeviceId") && root.get("gpuDeviceId").canConvertToInt()) {
                this.gpuDeviceId = Math.max(0, root.get("gpuDeviceId").asInt(0));
            }
            JsonNode engines = root.path("engines");
            if (engines.isObject()) {
                for (String key : ENGINE_KEYS) {
                    if (engines.has(key)) {
                        gpuPrefs.put(key, engines.get(key).asBoolean(false));
                    }
                }
            }
        } catch (Exception e) {
            log.warn("Không đọc được cấu hình GPU {}: {}", settingsPath, e.getMessage());
        }
    }

    private synchronized void saveSettings() {
        try {
            Files.createDirectories(settingsPath.getParent());
            Map<String, Object> root = new LinkedHashMap<>();
            root.put("gpuDeviceId", gpuDeviceId);
            Map<String, Boolean> engMap = new LinkedHashMap<>();
            for (String k : ENGINE_KEYS) {
                engMap.put(k, Boolean.TRUE.equals(gpuPrefs.get(k)));
            }
            root.put("engines", engMap);
            objectMapper.writerWithDefaultPrettyPrinter().writeValue(settingsPath.toFile(), root);
        } catch (Exception e) {
            log.warn("Không lưu được cấu hình GPU {}: {}", settingsPath, e.getMessage());
        }
    }

    public boolean isGpuAvailable() {
        return directMlAvailable || cudaAvailable;
    }

    public boolean isDirectMlAvailable() {
        return directMlAvailable;
    }

    public boolean isCudaAvailable() {
        return cudaAvailable;
    }

    public boolean isGpuEnabled(String engineKey) {
        return Boolean.TRUE.equals(gpuPrefs.get(engineKey));
    }

    public void setGpuPreference(String engineKey, boolean useGpu) {
        if (engineKey == null) return;
        gpuPrefs.put(engineKey, useGpu);
        saveSettings();
    }

    public void setGpuDeviceId(int id) {
        this.gpuDeviceId = Math.max(0, id);
        saveSettings();
    }

    public int getGpuDeviceId() {
        return gpuDeviceId;
    }

    public String getGpuName() {
        return gpuName;
    }

    public List<String> getAvailableProviders() {
        return availableProviders;
    }

    public String getActiveDevice(String engineKey) {
        return activeDevices.getOrDefault(engineKey, "CPU");
    }

    public String getLastError(String engineKey) {
        return lastErrors.getOrDefault(engineKey, "");
    }

    public void markSessionFailed(String engineKey, String reason) {
        activeDevices.put(engineKey, "CPU");
        if (reason != null && !reason.isBlank()) {
            lastErrors.put(engineKey, reason);
        }
    }

    public OrtSession.SessionOptions buildOptions(int threads, boolean useGpu, boolean allowSpinningZero) throws OrtException {
        OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
        opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
        opts.setInterOpNumThreads(1);
        opts.setIntraOpNumThreads(Math.max(1, threads));
        if (allowSpinningZero && !useGpu) {
            opts.addConfigEntry("session.intra_op.allow_spinning", "0");
        }
        if (useGpu && directMlAvailable) {
            opts.setExecutionMode(OrtSession.SessionOptions.ExecutionMode.SEQUENTIAL);
            opts.setMemoryPatternOptimization(false);
            opts.addDirectML(gpuDeviceId);
        } else if (useGpu && cudaAvailable) {
            opts.addCUDA(gpuDeviceId);
        }
        return opts;
    }

    public SessionBundle createSession(
            OrtEnvironment env,
            Path modelPath,
            int threads,
            String engineKey,
            boolean allowSpinningZero
    ) throws Exception {
        boolean wantGpu = ENGINE_KEYS.contains(engineKey) && isGpuEnabled(engineKey) && isGpuAvailable();
        if (wantGpu) {
            OrtSession.SessionOptions gpuOpts = null;
            try {
                gpuOpts = buildOptions(threads, true, allowSpinningZero);
                OrtSession session = env.createSession(modelPath.toString(), gpuOpts);
                String devLabel = (directMlAvailable ? "DirectML GPU" : "CUDA GPU") + " (#" + gpuDeviceId + ")";
                activeDevices.put(engineKey, devLabel);
                lastErrors.remove(engineKey);
                log.info("🎮 [{}] Đã nạp {} trên {}", engineKey, modelPath.getFileName(), devLabel);
                return new SessionBundle(session, gpuOpts, devLabel);
            } catch (Throwable ex) {
                closeQuietly(gpuOpts);
                String msg = ex.getMessage() != null ? ex.getMessage() : ex.getClass().getSimpleName();
                log.warn("⚠️ GPU fallback -> CPU cho {} ({}): {}", engineKey, modelPath.getFileName(), msg);
                lastErrors.put(engineKey, msg);
            }
        } else {
            lastErrors.remove(engineKey);
        }

        OrtSession.SessionOptions cpuOpts = buildOptions(threads, false, allowSpinningZero);
        OrtSession session = env.createSession(modelPath.toString(), cpuOpts);
        activeDevices.put(engineKey, "CPU");
        return new SessionBundle(session, cpuOpts, "CPU");
    }

    public SessionBundle createCpuSession(
            OrtEnvironment env,
            Path modelPath,
            int threads,
            boolean allowSpinningZero
    ) throws Exception {
        OrtSession.SessionOptions cpuOpts = buildOptions(threads, false, allowSpinningZero);
        OrtSession session = env.createSession(modelPath.toString(), cpuOpts);
        return new SessionBundle(session, cpuOpts, "CPU");
    }

    private static void closeQuietly(AutoCloseable c) {
        if (c != null) {
            try { c.close(); } catch (Exception ignored) {}
        }
    }
}
