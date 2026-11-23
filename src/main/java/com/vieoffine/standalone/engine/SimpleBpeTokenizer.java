package com.vieoffine.standalone.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.text.Normalizer;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bộ ByteLevel BPE Tokenizer thuần Java 17 đọc trực tiếp HuggingFace tokenizer.json.
 * Không dùng bất kỳ thư viện native (.so / .dll) nào nên chạy 100% offline trên mọi OS (kể cả Alpine Linux).
 */
public final class SimpleBpeTokenizer {

    private static final Pattern PRE_TOKENIZE_RE = Pattern.compile(
            "(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\\r\\n\\p{L}\\p{N}]?\\p{L}+|\\p{N}| ?[^\\s\\p{L}\\p{N}]+[\\r\\n]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+"
    );

    private static final String[] BYTE_TO_UNICODE = buildByteToUnicode();

    private final Map<String, Integer> vocab;
    private final Map<String, Integer> mergeRanks;
    private final Map<String, Integer> addedTokens;
    private final Pattern addedTokensPattern;
    private final int unkId;

    private SimpleBpeTokenizer(
            Map<String, Integer> vocab,
            Map<String, Integer> mergeRanks,
            Map<String, Integer> addedTokens,
            int unkId
    ) {
        this.vocab = vocab;
        this.mergeRanks = mergeRanks;
        this.addedTokens = addedTokens;
        this.unkId = unkId;

        if (addedTokens.isEmpty()) {
            this.addedTokensPattern = null;
        } else {
            List<String> sorted = new ArrayList<>(addedTokens.keySet());
            sorted.sort((a, b) -> Integer.compare(b.length(), a.length()));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < sorted.size(); i++) {
                if (i > 0) sb.append('|');
                sb.append(Pattern.quote(sorted.get(i)));
            }
            this.addedTokensPattern = Pattern.compile(sb.toString());
        }
    }

    public static SimpleBpeTokenizer fromFile(Path path, ObjectMapper mapper) throws IOException {
        JsonNode root = mapper.readTree(path.toFile());

        Map<String, Integer> vocab = new HashMap<>();
        JsonNode vocabNode = root.path("model").path("vocab");
        Iterator<Map.Entry<String, JsonNode>> vf = vocabNode.fields();
        while (vf.hasNext()) {
            Map.Entry<String, JsonNode> e = vf.next();
            vocab.put(e.getKey(), e.getValue().asInt());
        }

        Map<String, Integer> mergeRanks = new HashMap<>();
        JsonNode mergesNode = root.path("model").path("merges");
        int rank = 0;
        for (JsonNode m : mergesNode) {
            String key;
            if (m.isArray() && m.size() == 2) {
                key = m.get(0).asText() + "\u0000" + m.get(1).asText();
            } else {
                String[] parts = m.asText().split(" ", 2);
                if (parts.length != 2) continue;
                key = parts[0] + "\u0000" + parts[1];
            }
            mergeRanks.put(key, rank++);
        }

        Map<String, Integer> addedTokens = new HashMap<>();
        JsonNode addedNode = root.path("added_tokens");
        if (addedNode.isArray()) {
            for (JsonNode a : addedNode) {
                String content = a.path("content").asText();
                int id = a.path("id").asInt();
                if (!content.isEmpty()) {
                    addedTokens.put(content, id);
                }
            }
        }

        int unkId = vocab.getOrDefault("<|unk|>", vocab.getOrDefault("<unk>", 43));
        return new SimpleBpeTokenizer(vocab, mergeRanks, addedTokens, unkId);
    }

    public long[] encode(String rawText) {
        if (rawText == null || rawText.isEmpty()) {
            return new long[0];
        }
        String text = Normalizer.normalize(rawText, Normalizer.Form.NFC);
        List<Long> ids = new ArrayList<>();

        if (addedTokensPattern == null) {
            encodePlain(text, ids);
        } else {
            Matcher m = addedTokensPattern.matcher(text);
            int last = 0;
            while (m.find()) {
                if (m.start() > last) {
                    encodePlain(text.substring(last, m.start()), ids);
                }
                ids.add(addedTokens.get(m.group()).longValue());
                last = m.end();
            }
            if (last < text.length()) {
                encodePlain(text.substring(last), ids);
            }
        }

        long[] out = new long[ids.size()];
        for (int i = 0; i < ids.size(); i++) {
            out[i] = ids.get(i);
        }
        return out;
    }

    private void encodePlain(String text, List<Long> out) {
        Matcher m = PRE_TOKENIZE_RE.matcher(text);
        while (m.find()) {
            String piece = m.group();
            byte[] utf8 = piece.getBytes(StandardCharsets.UTF_8);
            List<String> symbols = new ArrayList<>(utf8.length);
            for (byte b : utf8) {
                symbols.add(BYTE_TO_UNICODE[b & 0xFF]);
            }

            // Greedy BPE merges
            while (symbols.size() >= 2) {
                int bestRank = Integer.MAX_VALUE;
                int bestIdx = -1;
                for (int i = 0; i < symbols.size() - 1; i++) {
                    Integer r = mergeRanks.get(symbols.get(i) + "\u0000" + symbols.get(i + 1));
                    if (r != null && r < bestRank) {
                        bestRank = r;
                        bestIdx = i;
                    }
                }
                if (bestIdx < 0) {
                    break;
                }
                String merged = symbols.get(bestIdx) + symbols.get(bestIdx + 1);
                List<String> next = new ArrayList<>(symbols.size() - 1);
                for (int i = 0; i < symbols.size(); i++) {
                    if (i < symbols.size() - 1
                            && symbols.get(i).equals(symbols.get(bestIdx))
                            && symbols.get(i + 1).equals(symbols.get(bestIdx + 1))) {
                        next.add(merged);
                        i++;
                    } else {
                        next.add(symbols.get(i));
                    }
                }
                symbols = next;
            }

            for (String sym : symbols) {
                out.add((long) vocab.getOrDefault(sym, unkId));
            }
        }
    }

    private static String[] buildByteToUnicode() {
        List<Integer> bs = new ArrayList<>();
        for (int b = '!'; b <= '~'; b++) bs.add(b);
        for (int b = 0xA1; b <= 0xAC; b++) bs.add(b);
        for (int b = 0xAE; b <= 0xFF; b++) bs.add(b);

        List<Integer> cs = new ArrayList<>(bs);
        int n = 0;
        for (int b = 0; b < 256; b++) {
            if (!bs.contains(b)) {
                bs.add(b);
                cs.add(256 + n);
                n++;
            }
        }
        String[] map = new String[256];
        for (int i = 0; i < bs.size(); i++) {
            map[bs.get(i)] = String.valueOf((char) cs.get(i).intValue());
        }
        return map;
    }
}
