package com.vieoffine.standalone.engine;

/**
 * Triển khai thuần Java 17 thuật toán 80-dim Kaldi log-mel Fbank (16 kHz, Povey window,
 * preemphasis 0.97, DC offset removal, mean-norm) cho speaker_encoder.onnx.
 */
public final class KaldiFbank {

    private static final int SAMPLE_RATE = 16_000;
    private static final int FRAME_LEN = 400;   // 25ms @ 16kHz
    private static final int FRAME_SHIFT = 160; // 10ms @ 16kHz
    private static final int N_FFT = 512;
    private static final int N_MELS = 80;
    private static final double PREEMPH = 0.97;
    private static final double LOW_FREQ = 20.0;
    private static final double HIGH_FREQ = SAMPLE_RATE / 2.0;

    private static final float[] POVEY_WIN = buildPoveyWindow();
    private static final float[] HAMMING_WIN = buildHammingWindow();
    private static final float[][] MEL_FILTERS = buildMelFilterbank();

    private KaldiFbank() {}

    /**
     * Trích xuất đặc trưng Fbank dạng [numFrames][80] (đã mean-norm theo thời gian) cho speaker_encoder.onnx.
     */
    public static float[][] extract(float[] wav16k) {
        return extractCustom(wav16k, 1.0f, true, true);
    }

    /**
     * Trích xuất đặc trưng Kaldi Fbank tuỳ chỉnh cho Gipformer (scale=1.0, povey=true, meanNorm=false)
     * và SenseVoice (scale=32768.0, povey=false [Hamming], meanNorm=false).
     */
    public static float[][] extractCustom(float[] wav16k, float sampleScale, boolean usePoveyWindow, boolean applyMeanNorm) {
        if (wav16k.length < FRAME_LEN) {
            throw new IllegalArgumentException("Audio quá ngắn (< 25ms) để trích xuất đặc trưng Fbank.");
        }
        int numFrames = 1 + (wav16k.length - FRAME_LEN) / FRAME_SHIFT;
        int nBins = N_FFT / 2 + 1;
        float[][] feats = new float[numFrames][N_MELS];
        float[] win = usePoveyWindow ? POVEY_WIN : HAMMING_WIN;

        double[] re = new double[N_FFT];
        double[] im = new double[N_FFT];
        double[] frame = new double[FRAME_LEN];
        double[] power = new double[nBins];

        for (int f = 0; f < numFrames; f++) {
            int offset = f * FRAME_SHIFT;

            // 1. Copy frame & remove DC offset
            double mean = 0.0;
            for (int i = 0; i < FRAME_LEN; i++) {
                double v = wav16k[offset + i] * sampleScale;
                frame[i] = v;
                mean += v;
            }
            mean /= FRAME_LEN;
            for (int i = 0; i < FRAME_LEN; i++) {
                frame[i] -= mean;
            }

            // 2. Pre-emphasis (Kaldi: y[0] = x[0]*(1-0.97), y[i] = x[i] - 0.97*x[i-1])
            for (int i = FRAME_LEN - 1; i >= 1; i--) {
                frame[i] = frame[i] - PREEMPH * frame[i - 1];
            }
            frame[0] = frame[0] * (1.0 - PREEMPH);

            // 3. Apply window & zero-pad to N_FFT
            for (int i = 0; i < FRAME_LEN; i++) {
                re[i] = frame[i] * win[i];
                im[i] = 0.0;
            }
            for (int i = FRAME_LEN; i < N_FFT; i++) {
                re[i] = 0.0;
                im[i] = 0.0;
            }

            // 4. Radix-2 FFT
            fft(re, im);

            // 5. Power spectrum
            for (int k = 0; k < nBins; k++) {
                power[k] = re[k] * re[k] + im[k] * im[k];
            }

            // 6. Mel filterbank + log
            for (int m = 0; m < N_MELS; m++) {
                float[] filt = MEL_FILTERS[m];
                double energy = 0.0;
                for (int k = 0; k < nBins; k++) {
                    if (filt[k] > 0f) {
                        energy += power[k] * filt[k];
                    }
                }
                feats[f][m] = (float) Math.log(Math.max(energy, 1e-10));
            }
        }

        // 7. Optional mean normalization across time per mel bin
        if (applyMeanNorm) {
            for (int m = 0; m < N_MELS; m++) {
                double sum = 0.0;
                for (int f = 0; f < numFrames; f++) {
                    sum += feats[f][m];
                }
                float avg = (float) (sum / numFrames);
                for (int f = 0; f < numFrames; f++) {
                    feats[f][m] -= avg;
                }
            }
        }

        return feats;
    }

    private static float[] buildHammingWindow() {
        float[] w = new float[FRAME_LEN];
        for (int n = 0; n < FRAME_LEN; n++) {
            w[n] = (float) (0.54 - 0.46 * Math.cos(2.0 * Math.PI * n / (FRAME_LEN - 1)));
        }
        return w;
    }

    private static float[] buildPoveyWindow() {
        float[] w = new float[FRAME_LEN];
        for (int n = 0; n < FRAME_LEN; n++) {
            double hann = 0.5 - 0.5 * Math.cos(2.0 * Math.PI * n / (FRAME_LEN - 1));
            w[n] = (float) Math.pow(hann, 0.85);
        }
        return w;
    }

    private static double hzToMel(double hz) {
        return 1127.0 * Math.log(1.0 + hz / 700.0);
    }

    private static float[][] buildMelFilterbank() {
        int nBins = N_FFT / 2 + 1;
        float[][] filters = new float[N_MELS][nBins];
        double melLow = hzToMel(LOW_FREQ);
        double melHigh = hzToMel(HIGH_FREQ);
        double melDelta = (melHigh - melLow) / (N_MELS + 1);
        double fftBinWidth = (double) SAMPLE_RATE / N_FFT;

        for (int m = 0; m < N_MELS; m++) {
            double leftMel = melLow + m * melDelta;
            double centerMel = melLow + (m + 1) * melDelta;
            double rightMel = melLow + (m + 2) * melDelta;
            for (int k = 0; k < nBins; k++) {
                double mel = hzToMel(k * fftBinWidth);
                if (mel > leftMel && mel < rightMel) {
                    double w = (mel <= centerMel)
                            ? (mel - leftMel) / (centerMel - leftMel)
                            : (rightMel - mel) / (rightMel - centerMel);
                    filters[m][k] = (float) w;
                }
            }
        }
        return filters;
    }

    private static void fft(double[] re, double[] im) {
        int n = re.length;
        int j = 0;
        for (int i = 1; i < n; i++) {
            int bit = n >> 1;
            while ((j & bit) != 0) {
                j ^= bit;
                bit >>= 1;
            }
            j ^= bit;
            if (i < j) {
                double tr = re[i]; re[i] = re[j]; re[j] = tr;
                double ti = im[i]; im[i] = im[j]; im[j] = ti;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double ang = -2.0 * Math.PI / len;
            double wlenRe = Math.cos(ang);
            double wlenIm = Math.sin(ang);
            for (int i = 0; i < n; i += len) {
                double wRe = 1.0;
                double wIm = 0.0;
                int half = len >> 1;
                for (int k = 0; k < half; k++) {
                    double uRe = re[i + k];
                    double uIm = im[i + k];
                    double vRe = re[i + k + half] * wRe - im[i + k + half] * wIm;
                    double vIm = re[i + k + half] * wIm + im[i + k + half] * wRe;
                    re[i + k] = uRe + vRe;
                    im[i + k] = uIm + vIm;
                    re[i + k + half] = uRe - vRe;
                    im[i + k + half] = uIm - vIm;
                    double nextRe = wRe * wlenRe - wIm * wlenIm;
                    wIm = wRe * wlenIm + wIm * wlenRe;
                    wRe = nextRe;
                }
            }
        }
    }
}
