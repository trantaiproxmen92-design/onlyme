package com.vieoffine.standalone.engine;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bộ tổng hợp hiệu ứng âm thanh (SFX) 48 kHz viết thuần Java 17 (100% offline).
 * Hỗ trợ tách thẻ SFX nằm xen kẽ trong văn bản (vd: "Trời tối dần [sấm] rồi bỗng... [dọa ma]").
 */
public final class SoundEffectSynthesizer {

    public static final int SAMPLE_RATE = 48_000;

    public record Segment(boolean isSfx, String value) {}

    public record SfxMeta(String tag, String label, String icon) {}

    private static final Map<String, String> ALIAS_TO_KEY = new LinkedHashMap<>();
    private static final List<SfxMeta> CATALOG = List.of(
            new SfxMeta("[sấm]", "Tiếng sấm", "⚡"),
            new SfxMeta("[dọa ma]", "Dọa ma / Jumpscare", "👻"),
            new SfxMeta("[cửa kẽo kẹt]", "Cửa kẽo kẹt", "🚪"),
            new SfxMeta("[gõ cửa]", "Gõ cửa", "✊"),
            new SfxMeta("[nhịp tim]", "Nhịp tim hồi hộp", "💓"),
            new SfxMeta("[chuyển cảnh]", "Whoosh chuyển cảnh", "🎬"),
            new SfxMeta("[tinh]", "Ting / Thông báo", "✨"),
            new SfxMeta("[cảnh báo]", "Cảnh báo / Drama", "🚨"),
            new SfxMeta("[vỗ tay]", "Vỗ tay", "👏"),
            new SfxMeta("[mưa]", "Tiếng mưa", "🌧️")
    );

    static {
        register("thunder", "sấm", "sam", "sấm sét", "sam set", "thunder");
        register("scare", "dọa ma", "doa ma", "jumpscare", "ma", "scare", "kinh dị", "kinh di");
        register("creak", "cửa kẽo kẹt", "cua keo ket", "kẽo kẹt", "keo ket", "creak");
        register("knock", "gõ cửa", "go cua", "knock");
        register("heartbeat", "nhịp tim", "nhip tim", "tim đập", "tim dap", "heartbeat");
        register("whoosh", "chuyển cảnh", "chuyen canh", "whoosh", "lướt", "luot");
        register("ding", "tinh", "ting", "ding", "thông báo", "thong bao");
        register("alert", "cảnh báo", "canh bao", "drama", "alert", "báo động", "bao dong");
        register("applause", "vỗ tay", "vo tay", "applause", "clap");
        register("rain", "mưa", "mua", "tiếng mưa", "tieng mua", "rain");
    }

    private static void register(String key, String... aliases) {
        for (String a : aliases) {
            ALIAS_TO_KEY.put(a.toLowerCase(Locale.ROOT), key);
        }
    }

    private static final Pattern BRACKET_RE = Pattern.compile("\\[([^\\]]+)\\]");
    private static final Pattern PAUSE_RE = Pattern.compile("^(\\d+(?:[.,]\\d+)?)\\s*s?$");

    private SoundEffectSynthesizer() {}

    public static List<SfxMeta> catalog() {
        return CATALOG;
    }

    public static String resolveKey(String rawTag) {
        if (rawTag == null) return null;
        String clean = rawTag.trim();
        if (clean.startsWith("[") && clean.endsWith("]")) {
            clean = clean.substring(1, clean.length() - 1).trim();
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        String mapped = ALIAS_TO_KEY.get(lower);
        if (mapped != null) return mapped;

        Matcher pm = PAUSE_RE.matcher(lower);
        if (pm.matches()) {
            try {
                double sec = Double.parseDouble(pm.group(1).replace(',', '.'));
                if (sec >= 0.1 && sec <= 10.0) {
                    return "pause:" + sec;
                }
            } catch (NumberFormatException ignored) {}
        }
        return null;
    }

    /**
     * Tách văn bản thành chuỗi các đoạn TEXT và SFX (gồm cả thẻ nghỉ [1]..[10] giây).
     * Các thẻ cảm xúc của model ([cười], [thở dài], [hắng giọng]) được GIỮ NGUYÊN trong đoạn TEXT.
     */
    public static List<Segment> splitSegments(String text) {
        List<Segment> out = new ArrayList<>();
        if (text == null || text.isBlank()) return out;

        Matcher m = BRACKET_RE.matcher(text);
        int last = 0;
        StringBuilder textBuf = new StringBuilder();

        while (m.find()) {
            String inner = m.group(1).trim().toLowerCase(Locale.ROOT);
            String sfxKey = resolveKey(inner);
            if (sfxKey != null) {
                textBuf.append(text, last, m.start());
                String t = textBuf.toString().trim();
                if (!t.isEmpty()) {
                    out.add(new Segment(false, t));
                }
                textBuf.setLength(0);
                out.add(new Segment(true, sfxKey));
                last = m.end();
            }
        }
        textBuf.append(text, last, text.length());
        String rem = textBuf.toString().trim();
        if (!rem.isEmpty()) {
            out.add(new Segment(false, rem));
        }
        return out;
    }

    public static float[] synthesize(String keyOrTag) {
        String key = (keyOrTag != null && (keyOrTag.startsWith("pause:") || ALIAS_TO_KEY.containsValue(keyOrTag)))
                ? keyOrTag
                : resolveKey(keyOrTag);
        if (key == null) {
            throw new IllegalArgumentException("Không tìm thấy effect: " + keyOrTag);
        }
        if (key.startsWith("pause:")) {
            double sec = Math.max(0.1, Math.min(10.0, Double.parseDouble(key.substring("pause:".length()))));
            return new float[(int) Math.round(sec * SAMPLE_RATE)];
        }
        return switch (key) {
            case "thunder" -> genThunder();
            case "scare" -> genGhostScare();
            case "creak" -> genDoorCreak();
            case "knock" -> genDoorKnock();
            case "heartbeat" -> genHeartbeat();
            case "whoosh" -> genWhoosh();
            case "ding" -> genDing();
            case "alert" -> genAlert();
            case "applause" -> genApplause();
            case "rain" -> genRain();
            default -> new float[0];
        };
    }

    /** Ghép nhiều mảng PCM 16-bit WAV (cùng 48 kHz mono) thành 1 file WAV hoàn chỉnh. */
    public static byte[] joinWavBytes(List<byte[]> wavList, int gapMs) {
        if (wavList.size() == 1) return wavList.get(0);
        int gapSamples = (int) Math.round(SAMPLE_RATE * (gapMs / 1000.0));
        int totalSamples = 0;
        for (int i = 0; i < wavList.size(); i++) {
            int pcmBytes = Math.max(0, wavList.get(i).length - 44);
            totalSamples += pcmBytes / 2;
            if (i + 1 < wavList.size()) totalSamples += gapSamples;
        }
        float[] merged = new float[totalSamples];
        int pos = 0;
        for (int i = 0; i < wavList.size(); i++) {
            byte[] w = wavList.get(i);
            int n = Math.max(0, w.length - 44) / 2;
            for (int s = 0; s < n; s++) {
                int lo = w[44 + s * 2] & 0xFF;
                int hi = w[44 + s * 2 + 1];
                short v = (short) ((hi << 8) | lo);
                merged[pos++] = v / 32768.0f;
            }
            if (i + 1 < wavList.size()) pos += gapSamples;
        }
        return WavEncoder.encodePcm16(merged, SAMPLE_RATE);
    }

    // ==================== 10 BỘ TỔNG HỢP HIỆU ỨNG DSP (48 kHz) ====================

    private static float[] genThunder() {
        int n = (int) (SAMPLE_RATE * 2.8);
        float[] out = new float[n];
        Random rng = new Random(42);
        double lp1 = 0, lp2 = 0, hp = 0, prevNoise = 0;

        for (int i = 0; i < n; i++) {
            double t = (double) i / SAMPLE_RATE;
            double noise = rng.nextDouble() * 2.0 - 1.0;

            // 1. Tia sét nổ đầu (0.0 -> 0.18s)
            double crackEnv = t < 0.01 ? (t / 0.01) : Math.exp(-(t - 0.01) * 18.0);
            hp = 0.85 * (hp + noise - prevNoise);
            prevNoise = noise;
            double crack = hp * crackEnv * 0.9;

            // 2. Tiếng sấm ầm ầm dội lại (sub-bass low-pass noise)
            lp1 += 0.012 * (noise - lp1);
            lp2 += 0.008 * (lp1 - lp2);
            double rumbleEnv = Math.min(1.0, t / 0.06) * Math.exp(-t * 1.15);
            // Gợn sóng sấm rền 2 nhịp
            double swell = 0.65 + 0.35 * Math.sin(2.0 * Math.PI * 1.7 * t)
                    + 0.45 * Math.exp(-Math.pow((t - 0.55) / 0.22, 2));
            double rumble = lp2 * 14.0 * rumbleEnv * swell;

            out[i] = softClip((float) (crack + rumble));
        }
        return normalizePeak(out, 0.88f);
    }

    private static float[] genGhostScare() {
        int n = (int) (SAMPLE_RATE * 2.0);
        float[] out = new float[n];
        Random rng = new Random(666);
        double phase1 = 0, phase2 = 0, phase3 = 0, phaseSub = 0, lp = 0;

        for (int i = 0; i < n; i++) {
            double t = (double) i / SAMPLE_RATE;
            double attack = Math.min(1.0, t / 0.015);
            double decay = Math.exp(-t * 1.65);
            double env = attack * decay;

            // Sub-bass hit tụt tần số (95 Hz -> 32 Hz)
            double fSub = 32.0 + 63.0 * Math.exp(-t * 4.5);
            phaseSub += 2.0 * Math.PI * fSub / SAMPLE_RATE;
            double sub = Math.sin(phaseSub) * Math.exp(-t * 2.1) * 0.85;

            // Hợp âm nghịch rùng rợn + rung FM (tritone screech)
            double vib = 1.0 + 0.04 * Math.sin(2.0 * Math.PI * 11.0 * t);
            double f1 = (580.0 + 220.0 * Math.exp(-t * 2.5)) * vib;
            double f2 = f1 * 1.414; // quãng 4 tăng (tritone)
            double f3 = f1 * 2.07;
            phase1 += 2.0 * Math.PI * f1 / SAMPLE_RATE;
            phase2 += 2.0 * Math.PI * f2 / SAMPLE_RATE;
            phase3 += 2.0 * Math.PI * f3 / SAMPLE_RATE;

            double screech = (Math.sin(phase1 + 1.8 * Math.sin(phase2)) * 0.45
                    + Math.sin(phase2) * 0.35
                    + Math.sin(phase3) * 0.2) * env;

            // Tiếng gió rít ma quái
            double noise = rng.nextDouble() * 2.0 - 1.0;
            lp += 0.09 * (noise - lp);
            double breath = lp * env * 0.55;

            out[i] = softClip((float) (sub + screech + breath));
        }
        return normalizePeak(out, 0.90f);
    }

    private static float[] genDoorCreak() {
        int n = (int) (SAMPLE_RATE * 1.45);
        float[] out = new float[n];
        double phase = 0;
        for (int i = 0; i < n; i++) {
            double t = (double) i / SAMPLE_RATE;
            double env = Math.sin(Math.PI * Math.min(1.0, t / 1.45));
            // Bản lề cửa rít với tần số trượt chậm
            double rate = 42.0 + 28.0 * Math.sin(2.0 * Math.PI * 1.4 * t) - 18.0 * t;
            double carrier = 420.0 + 340.0 * Math.sin(2.0 * Math.PI * 0.9 * t + 0.4);
            phase += 2.0 * Math.PI * carrier / SAMPLE_RATE;
            double pulse = Math.pow(0.5 + 0.5 * Math.sin(2.0 * Math.PI * rate * t), 4.0);
            double sig = (Math.sin(phase) * 0.6 + Math.sin(phase * 2.03) * 0.3 + Math.sin(phase * 3.1) * 0.15);
            out[i] = (float) (sig * pulse * env * 0.8);
        }
        return normalizePeak(out, 0.78f);
    }

    private static float[] genDoorKnock() {
        int n = (int) (SAMPLE_RATE * 1.15);
        float[] out = new float[n];
        double[] hits = {0.06, 0.34, 0.62};
        Random rng = new Random(7);

        for (double hitTime : hits) {
            int start = (int) (hitTime * SAMPLE_RATE);
            int dur = (int) (0.18 * SAMPLE_RATE);
            for (int k = 0; k < dur && start + k < n; k++) {
                double dt = (double) k / SAMPLE_RATE;
                double env = Math.exp(-dt * 34.0);
                double wood = Math.sin(2.0 * Math.PI * 145.0 * dt) * 0.65
                        + Math.sin(2.0 * Math.PI * 310.0 * dt) * 0.35
                        + Math.sin(2.0 * Math.PI * 690.0 * dt) * 0.15 * Math.exp(-dt * 45.0)
                        + (rng.nextDouble() * 2.0 - 1.0) * 0.25 * Math.exp(-dt * 90.0);
                out[start + k] += (float) (wood * env);
            }
        }
        return normalizePeak(out, 0.85f);
    }

    private static float[] genHeartbeat() {
        int n = (int) (SAMPLE_RATE * 2.2);
        float[] out = new float[n];
        double[] beats = {0.05, 0.24, 0.78, 0.97, 1.50, 1.69};
        double[] amps = {0.95, 0.68, 1.0, 0.72, 1.0, 0.75};

        for (int b = 0; b < beats.length; b++) {
            int start = (int) (beats[b] * SAMPLE_RATE);
            int dur = (int) (0.20 * SAMPLE_RATE);
            double amp = amps[b];
            double f0 = (b % 2 == 0) ? 58.0 : 48.0;
            for (int k = 0; k < dur && start + k < n; k++) {
                double dt = (double) k / SAMPLE_RATE;
                double env = Math.min(1.0, dt / 0.012) * Math.exp(-dt * 20.0);
                double f = f0 * Math.exp(-dt * 3.0);
                out[start + k] += (float) (Math.sin(2.0 * Math.PI * f * dt) * env * amp);
            }
        }
        return normalizePeak(out, 0.88f);
    }

    private static float[] genWhoosh() {
        int n = (int) (SAMPLE_RATE * 0.65);
        float[] out = new float[n];
        Random rng = new Random(123);
        double lp = 0, hp = 0, prev = 0;
        for (int i = 0; i < n; i++) {
            double u = (double) i / n;
            double env = Math.sin(Math.PI * u);
            double cutoff = 0.02 + 0.25 * Math.pow(env, 1.5);
            double noise = rng.nextDouble() * 2.0 - 1.0;
            lp += cutoff * (noise - lp);
            hp = 0.92 * (hp + lp - prev);
            prev = lp;
            out[i] = (float) (hp * env * 1.4);
        }
        return normalizePeak(out, 0.82f);
    }

    private static float[] genDing() {
        int n = (int) (SAMPLE_RATE * 0.95);
        float[] out = new float[n];
        for (int i = 0; i < n; i++) {
            double t = (double) i / SAMPLE_RATE;
            double env = Math.min(1.0, t / 0.004) * Math.exp(-t * 5.2);
            double sig = Math.sin(2.0 * Math.PI * 1046.5 * t) * 0.65
                    + Math.sin(2.0 * Math.PI * 2093.0 * t) * 0.28 * Math.exp(-t * 3.0)
                    + Math.sin(2.0 * Math.PI * 3136.0 * t) * 0.12 * Math.exp(-t * 6.0);
            out[i] = (float) (sig * env);
        }
        return normalizePeak(out, 0.80f);
    }

    private static float[] genAlert() {
        int n = (int) (SAMPLE_RATE * 1.05);
        float[] out = new float[n];
        double[] starts = {0.02, 0.34, 0.66};
        for (double s : starts) {
            int idx = (int) (s * SAMPLE_RATE);
            int dur = (int) (0.20 * SAMPLE_RATE);
            for (int k = 0; k < dur && idx + k < n; k++) {
                double dt = (double) k / SAMPLE_RATE;
                double env = Math.min(1.0, dt / 0.006) * Math.min(1.0, (0.20 - dt) / 0.015);
                double tone = Math.sin(2.0 * Math.PI * 880.0 * dt) * 0.55
                        + Math.sin(2.0 * Math.PI * 1320.0 * dt) * 0.25
                        + Math.sin(2.0 * Math.PI * 110.0 * dt) * 0.35 * Math.exp(-dt * 8.0);
                out[idx + k] += (float) (tone * env);
            }
        }
        return normalizePeak(out, 0.82f);
    }

    private static float[] genApplause() {
        int n = (int) (SAMPLE_RATE * 2.0);
        float[] out = new float[n];
        Random rng = new Random(99);
        int numClaps = 75;
        for (int c = 0; c < numClaps; c++) {
            int start = (int) (rng.nextDouble() * (n - 4000));
            int dur = 1200 + rng.nextInt(1800);
            double amp = 0.25 + rng.nextDouble() * 0.55;
            double prev = 0, lp = 0;
            for (int k = 0; k < dur && start + k < n; k++) {
                double dt = (double) k / SAMPLE_RATE;
                double env = Math.exp(-dt * 48.0);
                double noise = rng.nextDouble() * 2.0 - 1.0;
                lp += 0.22 * (noise - lp);
                double bp = lp - prev * 0.7;
                prev = lp;
                out[start + k] += (float) (bp * env * amp);
            }
        }
        // Fade in/out mượt
        for (int i = 0; i < n; i++) {
            double u = (double) i / n;
            double fade = Math.min(1.0, u / 0.12) * Math.min(1.0, (1.0 - u) / 0.25);
            out[i] *= (float) fade;
        }
        return normalizePeak(out, 0.78f);
    }

    private static float[] genRain() {
        int n = (int) (SAMPLE_RATE * 2.2);
        float[] out = new float[n];
        Random rng = new Random(2026);
        double b0 = 0, b1 = 0, b2 = 0;
        for (int i = 0; i < n; i++) {
            double u = (double) i / n;
            double fade = Math.min(1.0, u / 0.15) * Math.min(1.0, (1.0 - u) / 0.20);
            double white = rng.nextDouble() * 2.0 - 1.0;
            // Pink-ish rain filter
            b0 = 0.997 * b0 + white * 0.029;
            b1 = 0.985 * b1 + white * 0.032;
            b2 = 0.950 * b2 + white * 0.048;
            double drop = (rng.nextDouble() < 0.0025) ? (rng.nextDouble() * 0.9) : 0.0;
            out[i] = (float) ((b0 + b1 + b2 + white * 0.04 + drop) * fade);
        }
        return normalizePeak(out, 0.55f);
    }

    private static float softClip(float x) {
        return (float) Math.tanh(x);
    }

    private static float[] normalizePeak(float[] arr, float targetPeak) {
        float peak = 0f;
        for (float v : arr) {
            float a = Math.abs(v);
            if (a > peak) peak = a;
        }
        if (peak > 1e-6f) {
            float scale = targetPeak / peak;
            for (int i = 0; i < arr.length; i++) {
                arr[i] *= scale;
            }
        }
        return arr;
    }
}
