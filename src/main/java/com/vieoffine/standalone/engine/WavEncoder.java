package com.vieoffine.standalone.engine;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Đóng gói mảng sóng âm float32 [-1..1] sang định dạng WAV PCM 16-bit mono.
 */
public final class WavEncoder {

    private WavEncoder() {}

    public static byte[] encodePcm16(float[] samples, int sampleRate) {
        int numSamples = samples.length;
        int dataSize = numSamples * 2;
        int fileSize = 44 + dataSize;

        ByteBuffer buf = ByteBuffer.allocate(fileSize).order(ByteOrder.LITTLE_ENDIAN);
        // RIFF header
        buf.put((byte) 'R').put((byte) 'I').put((byte) 'F').put((byte) 'F');
        buf.putInt(36 + dataSize);
        buf.put((byte) 'W').put((byte) 'A').put((byte) 'V').put((byte) 'E');
        // fmt chunk
        buf.put((byte) 'f').put((byte) 'm').put((byte) 't').put((byte) ' ');
        buf.putInt(16);              // PCM chunk size
        buf.putShort((short) 1);     // PCM format
        buf.putShort((short) 1);     // mono
        buf.putInt(sampleRate);
        buf.putInt(sampleRate * 2);  // byte rate
        buf.putShort((short) 2);     // block align
        buf.putShort((short) 16);    // bits per sample
        // data chunk
        buf.put((byte) 'd').put((byte) 'a').put((byte) 't').put((byte) 'a');
        buf.putInt(dataSize);

        for (float s : samples) {
            float clamped = Math.max(-1.0f, Math.min(1.0f, s));
            short pcm = (short) Math.round(clamped * 32767.0f);
            buf.putShort(pcm);
        }
        return buf.array();
    }
}
