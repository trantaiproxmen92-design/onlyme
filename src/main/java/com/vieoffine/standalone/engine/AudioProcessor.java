package com.vieoffine.standalone.engine;

import javax.sound.sampled.AudioFormat;
import javax.sound.sampled.AudioInputStream;
import javax.sound.sampled.AudioSystem;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

/**
 * Đọc file WAV (PCM 16/24/32-bit hoặc Float32), chuyển mono, cắt khoảng lặng 2 đầu và resample.
 */
public final class AudioProcessor {

    public record MonoAudio(float[] samples, int sampleRate) {}

    private AudioProcessor() {}

    public static MonoAudio decodeWav(byte[] wavBytes) throws Exception {
        try (AudioInputStream ais = AudioSystem.getAudioInputStream(new ByteArrayInputStream(wavBytes))) {
            AudioFormat fmt = ais.getFormat();
            int sampleRate = (int) fmt.getSampleRate();
            int channels = fmt.getChannels();
            int bits = fmt.getSampleSizeInBits();
            boolean bigEndian = fmt.isBigEndian();
            AudioFormat.Encoding enc = fmt.getEncoding();

            ByteArrayOutputStream rawOut = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = ais.read(buf)) != -1) {
                rawOut.write(buf, 0, n);
            }
            byte[] raw = rawOut.toByteArray();
            int bytesPerSample = bits / 8;
            int frameSize = bytesPerSample * channels;
            int numFrames = raw.length / frameSize;
            float[] mono = new float[numFrames];

            ByteBuffer bb = ByteBuffer.wrap(raw).order(bigEndian ? ByteOrder.BIG_ENDIAN : ByteOrder.LITTLE_ENDIAN);
            for (int f = 0; f < numFrames; f++) {
                float sum = 0f;
                for (int c = 0; c < channels; c++) {
                    int pos = f * frameSize + c * bytesPerSample;
                    float sample;
                    if (enc == AudioFormat.Encoding.PCM_FLOAT && bits == 32) {
                        sample = bb.getFloat(pos);
                    } else if (bits == 16) {
                        sample = bb.getShort(pos) / 32768.0f;
                    } else if (bits == 24) {
                        int b0 = raw[pos] & 0xFF;
                        int b1 = raw[pos + 1] & 0xFF;
                        int b2 = raw[pos + 2];
                        int val = bigEndian
                                ? ((raw[pos] << 16) | (b1 << 8) | (raw[pos + 2] & 0xFF))
                                : ((b2 << 16) | (b1 << 8) | b0);
                        sample = val / 8388608.0f;
                    } else if (bits == 32) {
                        sample = bb.getInt(pos) / 2147483648.0f;
                    } else {
                        throw new IllegalArgumentException("Định dạng WAV chưa hỗ trợ (" + enc + ", " + bits + "-bit). Hãy dùng WAV PCM 16-bit.");
                    }
                    sum += sample;
                }
                mono[f] = sum / channels;
            }
            return new MonoAudio(mono, sampleRate);
        }
    }

    /**
     * Cắt khoảng lặng 2 đầu (ngưỡng -30 dB so với đỉnh) và giới hạn độ dài tối đa.
     */
    public static float[] trimAndCap(float[] mono, int sampleRate, double maxSeconds) {
        if (mono.length == 0) return mono;

        float peak = 0f;
        for (float v : mono) {
            float a = Math.abs(v);
            if (a > peak) peak = a;
        }
        if (peak < 1e-6f) {
            return mono;
        }

        // -42 dB threshold (giữ nguyên các phụ âm đầu nhẹ như h, s, x, th, ph, kh, ch)
        float thresh = peak * 0.008f;
        int win = Math.max(1, sampleRate / 100); // 10ms window
        int start = 0;
        for (int i = 0; i < mono.length; i += win) {
            int end = Math.min(mono.length, i + win);
            float maxW = 0f;
            for (int j = i; j < end; j++) {
                float a = Math.abs(mono[j]);
                if (a > maxW) maxW = a;
            }
            if (maxW >= thresh) {
                start = Math.max(0, i - win * 8); // chừa 80ms pre-roll trước chữ đầu
                break;
            }
        }

        int stop = mono.length;
        for (int i = mono.length - win; i >= start; i -= win) {
            int s = Math.max(start, i);
            int end = Math.min(mono.length, i + win);
            float maxW = 0f;
            for (int j = s; j < end; j++) {
                float a = Math.abs(mono[j]);
                if (a > maxW) maxW = a;
            }
            if (maxW >= thresh) {
                stop = Math.min(mono.length, end + win * 8); // chừa 80ms post-roll sau chữ cuối
                break;
            }
        }

        int maxSamples = (int) Math.round(maxSeconds * sampleRate);
        int len = Math.min(stop - start, maxSamples);
        if (len <= 0) {
            return Arrays.copyOf(mono, Math.min(mono.length, maxSamples));
        }
        return Arrays.copyOfRange(mono, start, start + len);
    }

    /**
     * Resample bằng bộ lọc windowed-sinc (Hann) cho chất lượng sạch, không bị aliasing.
     */
    public static float[] resample(float[] input, int srcRate, int dstRate) {
        if (srcRate == dstRate || input.length == 0) {
            return input;
        }
        double ratio = (double) dstRate / srcRate;
        int outLen = (int) Math.round(input.length * ratio);
        float[] out = new float[outLen];

        int halfWidth = 12;
        double cutoff = Math.min(1.0, ratio);

        for (int i = 0; i < outLen; i++) {
            double srcPos = i / ratio;
            int center = (int) Math.floor(srcPos);
            double acc = 0.0;
            double wSum = 0.0;

            int jStart = Math.max(0, center - halfWidth);
            int jEnd = Math.min(input.length - 1, center + halfWidth);
            for (int j = jStart; j <= jEnd; j++) {
                double dx = srcPos - j;
                double x = dx * cutoff;
                double sinc = (Math.abs(x) < 1e-8) ? 1.0 : Math.sin(Math.PI * x) / (Math.PI * x);
                double win = 0.5 * (1.0 + Math.cos(Math.PI * dx / halfWidth));
                double w = sinc * win;
                acc += input[j] * w;
                wSum += w;
            }
            out[i] = wSum > 1e-9 ? (float) (acc / wSum) : 0f;
        }
        return out;
    }
}
