package com.vieoffine.standalone.engine;

import ai.onnxruntime.*;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.FloatBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Map;

/**
 * Bộ lọc tạp âm AI 48 kHz (denoiser.onnx — MP-SENet n_fft=1680, hop=420)
 * chạy thuần Java 17 + ONNX Runtime (CPU), dùng Bluestein FFT 4096 cho STFT/iSTFT 1680 điểm chính xác.
 */
@Service
public class DenoiserOnnxEngine {

    private static final Logger log = LoggerFactory.getLogger(DenoiserOnnxEngine.class);
    public static final int SAMPLE_RATE = 48_000;
    private static final int N_FFT = 1680;
    private static final int N_BINS = N_FFT / 2 + 1; // 841
    private static final int HOP = 420;
    private static final double COMPRESS = 0.3;
    private static final double INV_COMPRESS = 1.0 / COMPRESS;
    private static final int MAX_CHUNK_SAMPLES = SAMPLE_RATE * 10; // xử lý tối đa 10 giây mỗi lượt

    // Bluestein FFT size (lũy thừa 2 >= 2 * N_FFT - 1 = 3359 -> 4096)
    private static final int BLUESTEIN_M = 4096;

    private final String configuredOnnxDir;
    private final int ortThreads;
    private final OnnxHardwareManager hardwareManager;
    private final Object lock = new Object();

    private OrtEnvironment env;
    private OrtSession session;
    private OrtSession.SessionOptions ortOpts;
    private Path resolvedPath;

    // Precomputed Hann window + Bluestein chirp tables
    private final float[] hann = new float[N_FFT];
    private final double[] chirpCos = new double[N_FFT];
    private final double[] chirpSin = new double[N_FFT];
    private final double[] bFftRe = new double[BLUESTEIN_M];
    private final double[] bFftIm = new double[BLUESTEIN_M];

    public DenoiserOnnxEngine(
            OnnxHardwareManager hardwareManager,
            @Value("${vieoffine.onnx.dir:models/vieoffine}") String configuredOnnxDir,
            @Value("${vieoffine.ort.threads:4}") int ortThreads
    ) {
        this.hardwareManager = hardwareManager;
        this.configuredOnnxDir = configuredOnnxDir;
        this.ortThreads = ortThreads;
        initTables();
    }

    private void initTables() {
        for (int i = 0; i < N_FFT; i++) {
            hann[i] = (float) (0.5 * (1.0 - Math.cos(2.0 * Math.PI * i / N_FFT)));
            double angle = Math.PI * ((long) i * i % (2L * N_FFT)) / N_FFT;
            chirpCos[i] = Math.cos(angle);
            chirpSin[i] = Math.sin(angle);
        }
        bFftRe[0] = chirpCos[0];
        bFftIm[0] = chirpSin[0];
        for (int i = 1; i < N_FFT; i++) {
            bFftRe[i] = chirpCos[i];
            bFftIm[i] = chirpSin[i];
            bFftRe[BLUESTEIN_M - i] = chirpCos[i];
            bFftIm[BLUESTEIN_M - i] = chirpSin[i];
        }
        fftRadix2(bFftRe, bFftIm, false);
    }

    @PostConstruct
    public void init() {
        try {
            Path dir = ModelPathResolver.resolveDir(configuredOnnxDir, "VIENEU_ONNX_DIR", "models/vieoffine", "denoiser.onnx");
            if (dir == null) {
                log.info("Không tìm thấy denoiser.onnx — tính năng lọc tạp âm AI sẽ tạm ẩn.");
                return;
            }
            Path candidate = dir.resolve("denoiser.onnx");
            if (!Files.isRegularFile(candidate)) {
                log.info("Không tìm thấy denoiser.onnx tại {} — tính năng lọc tạp âm AI sẽ tạm ẩn.", candidate);
                return;
            }
            resolvedPath = candidate;
            env = OrtEnvironment.getEnvironment();
            loadSession();
            log.info("✅ Đã nạp AI Denoiser 48kHz từ {} ({})", resolvedPath, hardwareManager.getActiveDevice("denoiser"));
        } catch (Throwable t) {
            log.warn("Không nạp được denoiser.onnx — tính năng lọc tạp âm AI sẽ tạm ẩn: {}", t.getMessage(), t);
            session = null;
        }
    }

    private void loadSession() throws Exception {
        if (resolvedPath == null) return;
        int threads = ortThreads > 0 ? ortThreads : Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() / 2));
        OnnxHardwareManager.SessionBundle b = hardwareManager.createSession(env, resolvedPath, threads, "denoiser", false);
        this.session = b.session();
        this.ortOpts = b.options();
    }

    public void reloadSessions() throws Exception {
        synchronized (lock) {
            close();
            if (resolvedPath != null && env != null) {
                loadSession();
            }
        }
    }

    @PreDestroy
    public void close() {
        synchronized (lock) {
            if (session != null) {
                try { session.close(); } catch (Exception ignored) {}
                session = null;
            }
            if (ortOpts != null) {
                try { ortOpts.close(); } catch (Exception ignored) {}
                ortOpts = null;
            }
        }
    }

    public boolean isAvailable() {
        return session != null;
    }

    public byte[] denoiseWav(byte[] wavBytes) throws Exception {
        if (session == null) {
            throw new IllegalStateException("Model lọc tạp âm denoiser.onnx chưa sẵn sàng.");
        }
        AudioProcessor.MonoAudio decoded = AudioProcessor.decodeWav(wavBytes);
        float[] wav48k = AudioProcessor.resample(decoded.samples(), decoded.sampleRate(), SAMPLE_RATE);
        float[] clean = denoise48k(wav48k);
        return WavEncoder.encodePcm16(clean, SAMPLE_RATE);
    }

    public float[] denoise48k(float[] wav48k) throws OrtException {
        if (session == null || wav48k == null || wav48k.length < N_FFT) {
            return wav48k;
        }
        if (wav48k.length <= MAX_CHUNK_SAMPLES) {
            return denoiseSingleChunk(wav48k);
        }
        // Xử lý từng đoạn 10 giây có chồng lấn 0.25s crossfade mượt
        int overlap = SAMPLE_RATE / 4;
        int step = MAX_CHUNK_SAMPLES - overlap;
        float[] out = new float[wav48k.length];
        float[] weight = new float[wav48k.length];
        for (int start = 0; start < wav48k.length; start += step) {
            int end = Math.min(wav48k.length, start + MAX_CHUNK_SAMPLES);
            float[] seg = Arrays.copyOfRange(wav48k, start, end);
            float[] cleanSeg = denoiseSingleChunk(seg);
            for (int i = 0; i < cleanSeg.length; i++) {
                float w = 1.0f;
                if (start > 0 && i < overlap) {
                    w = (float) i / overlap;
                } else if (end < wav48k.length && i >= cleanSeg.length - overlap) {
                    w = (float) (cleanSeg.length - 1 - i) / overlap;
                }
                out[start + i] += cleanSeg[i] * w;
                weight[start + i] += w;
            }
            if (end == wav48k.length) break;
        }
        for (int i = 0; i < out.length; i++) {
            if (weight[i] > 1e-4f) out[i] /= weight[i];
        }
        return out;
    }

    private float[] denoiseSingleChunk(float[] x) throws OrtException {
        int origLen = x.length;
        double sumSq = 0.0;
        for (float v : x) sumSq += (double) v * v;
        double rms = Math.sqrt(sumSq / origLen);
        if (rms < 1e-6) return x.clone();

        // Chuẩn hoá RMS + đệm center = N_FFT/2 hai đầu
        int pad = N_FFT / 2;
        float[] padded = new float[origLen + 2 * pad];
        float invRms = (float) (1.0 / rms);
        for (int i = 0; i < origLen; i++) {
            padded[pad + i] = x[i] * invRms;
        }

        int nFrames = 1 + (padded.length - N_FFT) / HOP;
        float[] magIn = new float[N_BINS * nFrames];
        float[] cosIn = new float[N_BINS * nFrames];
        float[] sinIn = new float[N_BINS * nFrames];

        double[] frameRe = new double[N_FFT];
        double[] frameIm = new double[N_FFT];
        double[] aRe = new double[BLUESTEIN_M];
        double[] aIm = new double[BLUESTEIN_M];

        for (int t = 0; t < nFrames; t++) {
            int off = t * HOP;
            for (int i = 0; i < N_FFT; i++) {
                frameRe[i] = padded[off + i] * hann[i];
                frameIm[i] = 0.0;
            }
            bluesteinDft(frameRe, frameIm, aRe, aIm, false);
            for (int f = 0; f < N_BINS; f++) {
                double re = frameRe[f];
                double im = frameIm[f];
                double rawMag = Math.hypot(re, im);
                int idx = f * nFrames + t;
                magIn[idx] = (float) Math.pow(rawMag + 1e-8, COMPRESS);
                double invMag = 1.0 / (rawMag + 1e-8);
                cosIn[idx] = (float) (re * invMag);
                sinIn[idx] = (float) (im * invMag);
            }
        }

        float[] sepMag = new float[N_BINS * nFrames];
        float[] sepCos = new float[N_BINS * nFrames];
        float[] sepSin = new float[N_BINS * nFrames];
        long[] shape = new long[]{1, N_BINS, nFrames};

        synchronized (lock) {
            try (OnnxTensor tMag = OnnxTensor.createTensor(env, FloatBuffer.wrap(magIn), shape);
                 OnnxTensor tCos = OnnxTensor.createTensor(env, FloatBuffer.wrap(cosIn), shape);
                 OnnxTensor tSin = OnnxTensor.createTensor(env, FloatBuffer.wrap(sinIn), shape);
                 OrtSession.Result res = session.run(Map.of("mag", tMag, "cos", tCos, "sin", tSin))) {
                ((OnnxTensor) res.get(0)).getFloatBuffer().get(sepMag);
                ((OnnxTensor) res.get(1)).getFloatBuffer().get(sepCos);
                ((OnnxTensor) res.get(2)).getFloatBuffer().get(sepSin);
            }
        }

        // iSTFT overlap-add
        double[] synth = new double[padded.length];
        double[] winSum = new double[padded.length];

        for (int t = 0; t < nFrames; t++) {
            for (int f = 0; f < N_BINS; f++) {
                int idx = f * nFrames + t;
                double m = Math.max(0.0, sepMag[idx]);
                double rawM = Math.pow(m, INV_COMPRESS);
                double re = rawM * sepCos[idx];
                double im = rawM * sepSin[idx];
                frameRe[f] = re;
                frameIm[f] = im;
                if (f > 0 && f < N_BINS - 1) {
                    frameRe[N_FFT - f] = re;
                    frameIm[N_FFT - f] = -im;
                }
            }
            bluesteinDft(frameRe, frameIm, aRe, aIm, true);
            int off = t * HOP;
            for (int i = 0; i < N_FFT; i++) {
                double w = hann[i];
                synth[off + i] += frameRe[i] * w;
                winSum[off + i] += w * w;
            }
        }

        float[] out = new float[origLen];
        float peak = 1e-6f;
        for (int i = 0; i < origLen; i++) {
            double denom = winSum[pad + i];
            double val = denom > 1e-8 ? (synth[pad + i] / denom) : 0.0;
            float s = (float) (val * rms);
            out[i] = s;
            float a = Math.abs(s);
            if (a > peak) peak = a;
        }
        if (peak > 0.96f) {
            float gain = 0.96f / peak;
            for (int i = 0; i < origLen; i++) out[i] *= gain;
        }
        return out;
    }

    private void bluesteinDft(double[] re, double[] im, double[] aRe, double[] aIm, boolean inverse) {
        if (inverse) {
            for (int i = 0; i < N_FFT; i++) im[i] = -im[i];
        }
        Arrays.fill(aRe, 0.0);
        Arrays.fill(aIm, 0.0);
        for (int i = 0; i < N_FFT; i++) {
            // a[i] = x[i] * conj(chirp[i])
            aRe[i] = re[i] * chirpCos[i] + im[i] * chirpSin[i];
            aIm[i] = im[i] * chirpCos[i] - re[i] * chirpSin[i];
        }
        fftRadix2(aRe, aIm, false);
        for (int i = 0; i < BLUESTEIN_M; i++) {
            double cr = aRe[i] * bFftRe[i] - aIm[i] * bFftIm[i];
            double ci = aRe[i] * bFftIm[i] + aIm[i] * bFftRe[i];
            aRe[i] = cr;
            aIm[i] = ci;
        }
        fftRadix2(aRe, aIm, true);
        double scale = inverse ? (1.0 / N_FFT) : 1.0;
        for (int i = 0; i < N_FFT; i++) {
            double xr = aRe[i] * chirpCos[i] + aIm[i] * chirpSin[i];
            double xi = aIm[i] * chirpCos[i] - aRe[i] * chirpSin[i];
            re[i] = xr * scale;
            im[i] = (inverse ? -xi : xi) * scale;
        }
    }

    private static void fftRadix2(double[] re, double[] im, boolean inverse) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                double tr = re[i]; re[i] = re[j]; re[j] = tr;
                double ti = im[i]; im[i] = im[j]; im[j] = ti;
            }
        }
        double sign = inverse ? 2.0 * Math.PI : -2.0 * Math.PI;
        for (int len = 2; len <= n; len <<= 1) {
            double ang = sign / len;
            double wlenRe = Math.cos(ang);
            double wlenIm = Math.sin(ang);
            int half = len >> 1;
            for (int i = 0; i < n; i += len) {
                double wRe = 1.0, wIm = 0.0;
                for (int j = 0; j < half; j++) {
                    int u = i + j;
                    int v = u + half;
                    double vr = re[v] * wRe - im[v] * wIm;
                    double vi = re[v] * wIm + im[v] * wRe;
                    re[v] = re[u] - vr;
                    im[v] = im[u] - vi;
                    re[u] += vr;
                    im[u] += vi;
                    double nextWRe = wRe * wlenRe - wIm * wlenIm;
                    wIm = wRe * wlenIm + wIm * wlenRe;
                    wRe = nextWRe;
                }
            }
        }
        if (inverse) {
            double invN = 1.0 / n;
            for (int i = 0; i < n; i++) {
                re[i] *= invN;
                im[i] *= invN;
            }
        }
    }
}
