package com.vieoffine.standalone.engine;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.ByteOrder;
import java.nio.MappedByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Arrays;

/**
 * Đọc trực tiếp từ điển nhị phân sea_g2p.bin (1,16 triệu từ tiếng Việt + tiếng Anh)
 * bằng MappedByteBuffer + tìm kiếm nhị phân O(log N) hoàn toàn trong Java 17.
 */
@Component
public class SeaG2pDictionary {

    private static final Logger log = LoggerFactory.getLogger(SeaG2pDictionary.class);
    private static final int MAGIC_SEAP = 0x50414553; // "SEAP" little-endian
    private static final int POOL_OFFSET = 48;

    private final String configuredPath;
    private FileChannel channel;
    private MappedByteBuffer buf;
    private int numEntries;
    private int strOffsetsTable;
    private int entriesTable;
    private boolean ready;

    public SeaG2pDictionary(@Value("${vieoffine.g2p.file:models/g2p/sea_g2p.bin}") String configuredPath) {
        this.configuredPath = configuredPath;
    }

    @PostConstruct
    public void init() {
        Path path = resolvePath();
        if (path == null || !Files.isRegularFile(path)) {
            log.warn("Không tìm thấy sea_g2p.bin ({}). Sẽ dùng bộ quy tắc G2P cơ bản.", path);
            return;
        }
        try {
            channel = FileChannel.open(path, StandardOpenOption.READ);
            long size = channel.size();
            buf = channel.map(FileChannel.MapMode.READ_ONLY, 0, size);
            buf.order(ByteOrder.LITTLE_ENDIAN);

            int magic = buf.getInt(0);
            if (magic != MAGIC_SEAP) {
                log.error("File {} không đúng định dạng SEAP (magic=0x{})", path, Integer.toHexString(magic));
                return;
            }
            numEntries = buf.getInt(12);
            strOffsetsTable = buf.getInt(20);
            entriesTable = buf.getInt(24);
            ready = true;
            log.info("📖 Đã nạp từ điển sea_g2p.bin ({} từ Việt + Anh) từ {}", numEntries, path);
        } catch (IOException e) {
            log.error("Lỗi mở từ điển {}: {}", path, e.getMessage());
        }
    }

    @PreDestroy
    public void close() {
        if (channel != null) {
            try {
                channel.close();
            } catch (IOException ignored) {
            }
        }
    }

    public boolean isReady() {
        return ready;
    }

    /**
     * Tra cứu phiên âm IPA chính xác cho một từ (tiếng Việt hoặc tiếng Anh).
     * Trả về null nếu không có trong từ điển.
     */
    public String lookup(String wordLower) {
        if (!ready || wordLower == null || wordLower.isEmpty()) {
            return null;
        }
        byte[] target = wordLower.getBytes(StandardCharsets.UTF_8);
        int lo = 0;
        int hi = numEntries - 1;

        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            int entryPos = entriesTable + mid * 8;
            int keyId = buf.getInt(entryPos);
            byte[] keyBytes = readStringBytes(keyId);
            int cmp = Arrays.compareUnsigned(keyBytes, target);
            if (cmp == 0) {
                int valId = buf.getInt(entryPos + 4);
                String val = new String(readStringBytes(valId), StandardCharsets.UTF_8);
                if (val.startsWith("<en>")) {
                    return val.substring(4);
                }
                return val;
            }
            if (cmp < 0) {
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return null;
    }

    private byte[] readStringBytes(int strId) {
        int relOff = buf.getInt(strOffsetsTable + strId * 4);
        int start = POOL_OFFSET + relOff;
        int end = start;
        while (buf.get(end) != 0) {
            end++;
        }
        byte[] out = new byte[end - start];
        for (int i = 0; i < out.length; i++) {
            out[i] = buf.get(start + i);
        }
        return out;
    }

    private Path resolvePath() {
        return ModelPathResolver.resolveFile(configuredPath, "VIEOFFINE_G2P_FILE", "models/g2p/sea_g2p.bin");
    }
}
