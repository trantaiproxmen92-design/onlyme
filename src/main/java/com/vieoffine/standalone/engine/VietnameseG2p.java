package com.vieoffine.standalone.engine;

import java.text.Normalizer;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bộ chuyển văn bản tiếng Việt sang phiên âm IPA (tương thích eSpeak-NG / sea-g2p)
 * viết thuần Java 17 — không cần Python hay thư viện native G2P.
 */
public final class VietnameseG2p {

    private static final Pattern TOKEN_RE = Pattern.compile(
            "(<\\|emotion_\\d+\\|>|\\[[^\\]]+\\]|\\d+|[\\p{L}]+(?:'[\\p{L}]+)?|[.,!?;:…])"
    );

    private static final Map<Character, String> EN_LETTER_IPA = Map.ofEntries(
            Map.entry('A', "ˈeɪ"), Map.entry('B', "bˈiː"), Map.entry('C', "sˈiː"),
            Map.entry('D', "dˈiː"), Map.entry('E', "ˈiː"), Map.entry('F', "ˈɛf"),
            Map.entry('G', "dʒˈiː"), Map.entry('H', "ˈeɪtʃ"), Map.entry('I', "ˈaɪ"),
            Map.entry('J', "dʒˈeɪ"), Map.entry('K', "kˈeɪ"), Map.entry('L', "ˈɛl"),
            Map.entry('M', "ˈɛm"), Map.entry('N', "ˈɛn"), Map.entry('O', "ˈoʊ"),
            Map.entry('P', "pˈiː"), Map.entry('Q', "kjˈuː"), Map.entry('R', "ˈɑːɹ"),
            Map.entry('S', "ˈɛs"), Map.entry('T', "tˈiː"), Map.entry('U', "jˈuː"),
            Map.entry('V', "vˈiː"), Map.entry('W', "dˈʌbəljuː"), Map.entry('X', "ˈɛks"),
            Map.entry('Y', "wˈaɪ"), Map.entry('Z', "zˈiː")
    );

    private static final Map<String, String> EMOTION_TAGS = Map.ofEntries(
            Map.entry("chuckle", "<|emotion_1|>"),
            Map.entry("laughter", "<|emotion_1|>"),
            Map.entry("laugh", "<|emotion_1|>"),
            Map.entry("cười", "<|emotion_1|>"),
            Map.entry("cuoi", "<|emotion_1|>"),
            Map.entry("sigh", "<|emotion_2|>"),
            Map.entry("thở dài", "<|emotion_2|>"),
            Map.entry("tho dai", "<|emotion_2|>"),
            Map.entry("clear throat", "<|emotion_3|>"),
            Map.entry("hắng giọng", "<|emotion_3|>"),
            Map.entry("hang giong", "<|emotion_3|>")
    );

    // 13 thẻ phi ngôn từ (Non-verbal Supported tags) chuẩn OmniVoice -> chuỗi âm vị / thán từ tự nhiên
    private static final Map<String, String[]> OMNIVOICE_NONVERBAL_EXPANSIONS = Map.ofEntries(
            Map.entry("confirmation-en", new String[]{"ừm", ","}),
            Map.entry("question-en", new String[]{"hửm", "?"}),
            Map.entry("question-ah", new String[]{"hả", "?"}),
            Map.entry("question-oh", new String[]{"ồ", "?"}),
            Map.entry("question-ei", new String[]{"ê", "?"}),
            Map.entry("question-yi", new String[]{"hử", "?"}),
            Map.entry("surprise-ah", new String[]{"á", "!"}),
            Map.entry("surprise-oh", new String[]{"ồ", "!"}),
            Map.entry("surprise-wa", new String[]{"oa", "!"}),
            Map.entry("surprise-yo", new String[]{"ối", "!"}),
            Map.entry("dissatisfaction-hnn", new String[]{"<|emotion_2|>", "hừm", "."})
    );

    // Ký tự nguyên âm có dấu -> {nguyên âm gốc, thanh điệu 0..5}
    // 0: ngang, 1: huyền (2), 2: sắc (ɜ), 3: hỏi (4), 4: ngã (5), 5: nặng (6)
    private static final Map<Character, String> VOWEL_TONE_MAP = new HashMap<>();
    private static final String[] TONE_IPA = {"", "2", "ɜ", "4", "5", "6"};

    static {
        registerToneRow("aàáảãạ", 'a');
        registerToneRow("ăằắẳẵặ", 'ă');
        registerToneRow("âầấẩẫậ", 'â');
        registerToneRow("eèéẻẽẹ", 'e');
        registerToneRow("êềếểễệ", 'ê');
        registerToneRow("iìíỉĩị", 'i');
        registerToneRow("oòóỏõọ", 'o');
        registerToneRow("ôồốổỗộ", 'ô');
        registerToneRow("ơờớởỡợ", 'ơ');
        registerToneRow("uùúủũụ", 'u');
        registerToneRow("ưừứửữự", 'ư');
        registerToneRow("yỳýỷỹỵ", 'y');
    }

    private static void registerToneRow(String chars, char base) {
        for (int t = 0; t < chars.length(); t++) {
            VOWEL_TONE_MAP.put(chars.charAt(t), base + ":" + t);
        }
    }

    private static final String[] ONSETS = {
            "ngh", "ng", "nh", "ch", "gh", "kh", "ph", "qu", "th", "tr", "gi",
            "b", "c", "d", "đ", "g", "h", "k", "l", "m", "n", "p", "q", "r", "s", "t", "v", "x"
    };

    private static final Map<String, String> ONSET_IPA = Map.ofEntries(
            Map.entry("", ""),
            Map.entry("b", "b"),
            Map.entry("c", "k"),
            Map.entry("k", "k"),
            Map.entry("q", "k"),
            Map.entry("qu", "kw"),
            Map.entry("ch", "tʃ"),
            Map.entry("tr", "tʃ"),
            Map.entry("d", "z"),
            Map.entry("gi", "z"),
            Map.entry("đ", "ɗ"),
            Map.entry("g", "ɣ"),
            Map.entry("gh", "ɣ"),
            Map.entry("h", "h"),
            Map.entry("kh", "x"),
            Map.entry("l", "l"),
            Map.entry("m", "m"),
            Map.entry("n", "n"),
            Map.entry("ng", "ŋ"),
            Map.entry("ngh", "ŋ"),
            Map.entry("nh", "ɲ"),
            Map.entry("p", "p"),
            Map.entry("ph", "f"),
            Map.entry("r", "ɹ"),
            Map.entry("s", "s"),
            Map.entry("x", "s"),
            Map.entry("t", "t̪"),
            Map.entry("th", "t"),
            Map.entry("v", "v")
    );

    private static final String[] CODAS = {"ng", "nh", "ch", "m", "n", "p", "t", "c"};

    private VietnameseG2p() {}

    /**
     * Chia văn bản dài thành các đoạn <= maxChars ký tự theo ranh giới câu tự nhiên.
     */
    public static List<String> splitChunks(String text, int maxChars) {
        List<String> chunks = new ArrayList<>();
        if (text == null || text.isBlank()) {
            return chunks;
        }
        String[] paragraphs = text.trim().split("[\\r\\n]+");
        for (String para : paragraphs) {
            String p = para.trim();
            if (p.isEmpty()) continue;
            if (p.length() <= maxChars) {
                chunks.add(p);
                continue;
            }
            String[] sentences = p.split("(?<=[.!?;…])\\s+");
            StringBuilder current = new StringBuilder();
            for (String s : sentences) {
                String st = s.trim();
                if (st.isEmpty()) continue;
                if (current.length() + st.length() + 1 > maxChars && !current.isEmpty()) {
                    chunks.add(current.toString().trim());
                    current.setLength(0);
                }
                if (st.length() > maxChars) {
                    String[] words = st.split("\\s+");
                    for (String w : words) {
                        if (current.length() + w.length() + 1 > maxChars && !current.isEmpty()) {
                            chunks.add(current.toString().trim());
                            current.setLength(0);
                        }
                        if (!current.isEmpty()) current.append(' ');
                        current.append(w);
                    }
                } else {
                    if (!current.isEmpty()) current.append(' ');
                    current.append(st);
                }
            }
            if (!current.isEmpty()) {
                chunks.add(current.toString().trim());
            }
        }
        return chunks;
    }

    /**
     * Chuyển một câu/đoạn tiếng Việt + tiếng Anh (code-switching) sang chuỗi phiên âm IPA
     * sử dụng từ điển sea_g2p.bin (1,16 triệu từ) giống hệt VieOffine-TTS gốc.
     */
    public static String phonemize(String rawText) {
        return phonemize(rawText, null);
    }

    public static String phonemize(String rawText, SeaG2pDictionary dict) {
        if (rawText == null || rawText.isBlank()) {
            return "";
        }
        String text = Normalizer.normalize(rawText.trim(), Normalizer.Form.NFC);
        // Lọc dấu gạch đầu dòng / dấu nháy thừa ở đầu câu để frame đầu không bị nuốt chữ
        text = text.replaceFirst("^[\\s\\-–—•·\"“”‘’«»*]+", "");
        Matcher m = TOKEN_RE.matcher(text);
        List<String> out = new ArrayList<>();

        while (m.find()) {
            String tok = m.group(1);
            if (tok.startsWith("<|emotion_")) {
                out.add(tok);
            } else if (tok.startsWith("[") && tok.endsWith("]")) {
                String inner = tok.substring(1, tok.length() - 1).trim().toLowerCase(Locale.ROOT);
                String emo = EMOTION_TAGS.get(inner);
                if (emo != null) {
                    out.add(emo);
                } else if (OMNIVOICE_NONVERBAL_EXPANSIONS.containsKey(inner)) {
                    String[] exp = OMNIVOICE_NONVERBAL_EXPANSIONS.get(inner);
                    for (String part : exp) {
                        if (part.startsWith("<|emotion_")) {
                            out.add(part);
                        } else if (part.length() == 1 && ".,!?;:".indexOf(part.charAt(0)) >= 0) {
                            if (!out.isEmpty()) {
                                int last = out.size() - 1;
                                out.set(last, out.get(last) + part);
                            }
                        } else {
                            out.add(lookupOrPhonemize(part, dict));
                        }
                    }
                } else {
                    for (String sub : inner.split("\\s+")) {
                        if (!sub.isEmpty()) out.add(lookupOrPhonemize(sub, dict));
                    }
                }
            } else if (tok.length() == 1 && ".,!?;:…".indexOf(tok.charAt(0)) >= 0) {
                if (!out.isEmpty()) {
                    int last = out.size() - 1;
                    out.set(last, out.get(last) + (tok.equals("…") ? "." : tok));
                }
            } else if (Character.isDigit(tok.charAt(0))) {
                for (String w : numberToVietnameseWords(tok)) {
                    out.add(lookupOrPhonemize(w, dict));
                }
            } else {
                out.add(lookupOrPhonemize(tok, dict));
            }
        }

        if (out.isEmpty()) {
            return "";
        }
        String joined = String.join(" ", out);
        char lastCh = joined.charAt(joined.length() - 1);
        if (".!?,;:".indexOf(lastCh) < 0) {
            joined = joined + ".";
        }
        return joined;
    }

    private static String lookupOrPhonemize(String tok, SeaG2pDictionary dict) {
        // Từ viết tắt tiếng Anh toàn chữ hoa (2-5 ký tự ASCII, ví dụ AI, TTS, API, SRT, CPU, GPU, PDF)
        if (isEnglishAcronym(tok)) {
            if (dict != null) {
                // Nếu từ viết tắt có trong từ điển dạng <en> (như ONNX, WAV, JSON...) thì tra trước,
                // trừ các từ dễ trùng với từ tiếng Việt thường như AI ("ai" = who), IT ("it"), AS, AT, IN, ON
                String lower = tok.toLowerCase(Locale.ROOT);
                if (tok.length() >= 4) {
                    String found = dict.lookup(lower);
                    if (found != null) return found;
                }
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < tok.length(); i++) {
                if (i > 0) sb.append(' ');
                sb.append(EN_LETTER_IPA.getOrDefault(tok.charAt(i), String.valueOf(tok.charAt(i))));
            }
            return sb.toString();
        }

        if (dict != null && dict.isReady()) {
            String lower = tok.toLowerCase(Locale.ROOT);
            String found = dict.lookup(lower);
            if (found != null) {
                return found;
            }
        }
        return phonemizeWord(tok);
    }

    private static boolean isEnglishAcronym(String tok) {
        int len = tok.length();
        if (len < 2 || len > 5) return false;
        for (int i = 0; i < len; i++) {
            char c = tok.charAt(i);
            if (c < 'A' || c > 'Z') return false;
        }
        return true;
    }

    private static String phonemizeWord(String raw) {
        String lower = raw.toLowerCase(Locale.ROOT);

        // Tách dấu thanh ra khỏi nguyên âm
        int tone = 0;
        StringBuilder stripped = new StringBuilder(lower.length());
        for (int i = 0; i < lower.length(); i++) {
            char ch = lower.charAt(i);
            String mapped = VOWEL_TONE_MAP.get(ch);
            if (mapped != null) {
                stripped.append(mapped.charAt(0));
                int t = mapped.charAt(2) - '0';
                if (t != 0) {
                    tone = t;
                }
            } else {
                stripped.append(ch);
            }
        }
        String s = stripped.toString();

        // Tách phụ âm đầu (onset)
        String onset = "";
        String rest = s;
        for (String o : ONSETS) {
            if (s.startsWith(o)) {
                // "gi" đứng một mình ("gì", "gi") -> onset "gi", vần "i"
                if (o.equals("gi") && s.length() == 2) {
                    onset = "gi";
                    rest = "i";
                } else if (o.equals("gi") && s.length() > 2 && isConsonantOnly(s.substring(2))) {
                    // "gin", "git" -> onset "gi", vần "i" + phần còn lại
                    onset = "gi";
                    rest = "i" + s.substring(2);
                } else {
                    onset = o;
                    rest = s.substring(o.length());
                }
                break;
            }
        }

        // Nếu không còn nguyên âm (từ viết tắt/ngoại lai), đọc từng chữ cái
        if (rest.isEmpty() || isConsonantOnly(rest)) {
            return ONSET_IPA.getOrDefault(onset, onset) + rest;
        }

        // Tách âm đệm (medial w)
        String medial = "";
        if (!onset.equals("qu")) {
            if ((rest.startsWith("o") || rest.startsWith("u")) && rest.length() >= 2) {
                char c0 = rest.charAt(0);
                char c1 = rest.charAt(1);
                if (c0 == 'o' && (c1 == 'a' || c1 == 'ă' || c1 == 'e')) {
                    medial = "w";
                    rest = rest.substring(1);
                } else if (c0 == 'u' && (c1 == 'â' || c1 == 'ê' || c1 == 'y' || c1 == 'ơ')) {
                    medial = "w";
                    rest = rest.substring(1);
                }
            }
        }

        // Tách phụ âm cuối (coda)
        String coda = "";
        String nucleus = rest;
        for (String cd : CODAS) {
            if (rest.endsWith(cd) && rest.length() > cd.length()) {
                coda = cd;
                nucleus = rest.substring(0, rest.length() - cd.length());
                break;
            }
        }

        // Xử lý bán nguyên âm cuối (i/y/o/u) nếu chưa có coda
        String glide = "";
        if (coda.isEmpty() && nucleus.length() >= 2) {
            String n = nucleus;
            if (n.equals("ai") || n.equals("ay") || n.equals("ây") || n.equals("oi")
                    || n.equals("ôi") || n.equals("ơi") || n.equals("ui") || n.equals("ưi")
                    || n.equals("uôi") || n.equals("ươi")) {
                glide = "j";
                nucleus = n.substring(0, n.length() - 1);
            } else if (n.equals("ao") || n.equals("au") || n.equals("âu") || n.equals("eo")
                    || n.equals("êu") || n.equals("iu") || n.equals("iêu") || n.equals("yêu")
                    || n.equals("ưu") || n.equals("ươu")) {
                glide = "w";
                nucleus = n.substring(0, n.length() - 1);
            }
        }

        String vowelIpa = mapNucleus(nucleus, coda, glide);
        String codaIpa = mapCoda(coda, nucleus);
        String toneStr = TONE_IPA[tone];

        String onsetIpa = ONSET_IPA.getOrDefault(onset, onset);
        return onsetIpa + medial + "ˈ" + vowelIpa + toneStr + glide + codaIpa;
    }

    private static String mapNucleus(String nucleus, String coda, String glide) {
        return switch (nucleus) {
            case "a" -> {
                if (coda.equals("nh") || coda.equals("ch")) yield "e-";
                if (glide.equals("w") && coda.isEmpty()) yield "aː"; // ao -> aːw (au xử lý riêng)
                yield "aː";
            }
            case "ă" -> "a";
            case "â" -> glide.equals("w") ? "ə1" : "ə";
            case "e" -> "ɛ";
            case "ê" -> "e";
            case "i", "y" -> "i";
            case "o" -> "ɔ";
            case "ô" -> "o";
            case "ơ" -> "əː";
            case "u" -> "u";
            case "ư" -> "y";
            case "iê", "yê", "ia", "ya" -> "iɛ";
            case "uô", "ua" -> "uə";
            case "ươ", "ưa" -> "yə";
            default -> nucleus;
        };
    }

    private static String mapCoda(String coda, String nucleus) {
        return switch (coda) {
            case "" -> "";
            case "m" -> "m";
            case "n" -> "n";
            case "ng" -> "ŋ";
            case "nh" -> "ɲ";
            case "p" -> "p";
            case "t" -> "t̪";
            case "ch" -> "c";
            case "c" -> (nucleus.equals("o") || nucleus.equals("ô")) ? "k" : "c";
            default -> coda;
        };
    }

    private static boolean isConsonantOnly(String s) {
        for (int i = 0; i < s.length(); i++) {
            if (VOWEL_TONE_MAP.containsKey(s.charAt(i))) {
                return false;
            }
        }
        return true;
    }

    private static final String[] DIGITS = {
            "không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"
    };

    private static List<String> numberToVietnameseWords(String digits) {
        List<String> res = new ArrayList<>();
        if (digits.length() > 9) {
            for (int i = 0; i < digits.length(); i++) {
                res.add(DIGITS[digits.charAt(i) - '0']);
            }
            return res;
        }
        long n = Long.parseLong(digits);
        if (n == 0) {
            res.add("không");
            return res;
        }
        int million = (int) (n / 1_000_000);
        int thousand = (int) ((n / 1_000) % 1_000);
        int rest = (int) (n % 1_000);

        if (million > 0) {
            appendTriple(res, million, false);
            res.add("triệu");
        }
        if (thousand > 0) {
            appendTriple(res, thousand, million > 0);
            res.add("nghìn");
        }
        if (rest > 0) {
            appendTriple(res, rest, million > 0 || thousand > 0);
        }
        return res;
    }

    private static void appendTriple(List<String> out, int n, boolean full) {
        int h = n / 100;
        int t = (n / 10) % 10;
        int u = n % 10;
        if (h > 0 || full) {
            out.add(DIGITS[h]);
            out.add("trăm");
        }
        if (t > 1) {
            out.add(DIGITS[t]);
            out.add("mươi");
            if (u == 1) out.add("mốt");
            else if (u == 5) out.add("lăm");
            else if (u > 0) out.add(DIGITS[u]);
        } else if (t == 1) {
            out.add("mười");
            if (u == 5) out.add("lăm");
            else if (u > 0) out.add(DIGITS[u]);
        } else if (u > 0) {
            if (h > 0 || full) out.add("linh");
            out.add(DIGITS[u]);
        }
    }
}
