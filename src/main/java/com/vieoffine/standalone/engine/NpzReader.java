package com.vieoffine.standalone.engine;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Đọc file NumPy .npz (ZIP chứa các mảng .npy kiểu float32) bằng thuần Java 17.
 */
public final class NpzReader {

    public record NpyFloatArray(int[] shape, float[] data) {}

    private static final Pattern SHAPE_PATTERN = Pattern.compile("'shape':\\s*\\(([^)]*)\\)");

    private NpzReader() {}

    public static Map<String, NpyFloatArray> load(Path npzPath) throws IOException {
        Map<String, NpyFloatArray> arrays = new HashMap<>();
        try (InputStream fis = Files.newInputStream(npzPath);
             ZipInputStream zis = new ZipInputStream(fis)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (!entry.getName().endsWith(".npy")) {
                    continue;
                }
                String key = entry.getName().substring(0, entry.getName().length() - 4);
                byte[] raw = readAllBytes(zis);
                arrays.put(key, parseFloatNpy(raw));
                zis.closeEntry();
            }
        }
        return arrays;
    }

    private static byte[] readAllBytes(InputStream is) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private static NpyFloatArray parseFloatNpy(byte[] raw) throws IOException {
        if (raw.length < 10 || raw[0] != (byte) 0x93 || raw[1] != 'N' || raw[2] != 'U'
                || raw[3] != 'M' || raw[4] != 'P' || raw[5] != 'Y') {
            throw new IOException("File không đúng định dạng .npy");
        }
        int major = raw[6] & 0xFF;
        int headerLen;
        int offset;
        if (major == 1) {
            headerLen = (raw[8] & 0xFF) | ((raw[9] & 0xFF) << 8);
            offset = 10;
        } else {
            headerLen = ByteBuffer.wrap(raw, 8, 4).order(ByteOrder.LITTLE_ENDIAN).getInt();
            offset = 12;
        }
        String header = new String(raw, offset, headerLen, StandardCharsets.US_ASCII);
        int dataOffset = offset + headerLen;

        int[] shape = parseShape(header);
        int count = 1;
        for (int d : shape) {
            count *= d;
        }

        ByteBuffer bb = ByteBuffer.wrap(raw, dataOffset, raw.length - dataOffset)
                .order(ByteOrder.LITTLE_ENDIAN);
        float[] data = new float[count];
        if (header.contains("<f4") || header.contains("float32")) {
            for (int i = 0; i < count; i++) {
                data[i] = bb.getFloat();
            }
        } else if (header.contains("<f8") || header.contains("float64")) {
            for (int i = 0; i < count; i++) {
                data[i] = (float) bb.getDouble();
            }
        } else {
            throw new IOException("Chưa hỗ trợ dtype trong header .npy: " + header);
        }
        return new NpyFloatArray(shape, data);
    }

    private static int[] parseShape(String header) {
        Matcher m = SHAPE_PATTERN.matcher(header);
        if (!m.find()) {
            return new int[0];
        }
        String inside = m.group(1).trim();
        if (inside.isEmpty()) {
            return new int[0];
        }
        String[] parts = inside.split(",");
        int count = 0;
        for (String p : parts) {
            if (!p.trim().isEmpty()) {
                count++;
            }
        }
        int[] shape = new int[count];
        int idx = 0;
        for (String p : parts) {
            String t = p.trim();
            if (!t.isEmpty()) {
                shape[idx++] = Integer.parseInt(t);
            }
        }
        return shape;
    }
}
