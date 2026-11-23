package com.vieoffine.standalone.engine;

import java.text.Normalizer;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Bộ hậu xử lý văn bản phiên âm đa ngôn ngữ (chuyển thể từ SoundText TextCleaner):
 *  - Chuẩn hoá Unicode NFC, gộp khoảng trắng thừa
 *  - Xử lý khoảng trắng chuẩn cho CJK (Trung / Nhật / Hàn) & dấu câu
 *  - Loại bỏ từ lặp kề nhau ("đoạn đoạn clip" -> "đoạn clip") & cụm 2-5 từ lặp liên tiếp do ASR
 *  - Tự viết hoa chữ cái đầu câu + thêm dấu kết câu hợp lý
 */
public final class SttTextCleaner {

    private static final Set<String> CJK_LANGS = Set.of("zh", "ja");
    private static final Set<String> NO_CASE_LANGS = Set.of("zh", "ja", "ko");

    private static final Pattern MULTI_SPACE = Pattern.compile("[ \\t\\u00A0]+");
    private static final Pattern SPACE_BEFORE_PUNCT = Pattern.compile("\\s+([,.;:!?%…。！？、；：])");
    private static final Pattern SPACE_AFTER_PUNCT = Pattern.compile("([,.;:!?])(?=[^\\s\\d])");
    private static final Pattern MULTI_PUNCT = Pattern.compile("([!?！？])\\1+");
    private static final Pattern TERMINAL_RE = Pattern.compile("[.!?。！？…]+[\"'”’）)】》」』]*$");
    private static final Pattern CJK_SPACE = Pattern.compile(
            "(?<=[\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uac00-\\ud7af])\\s+(?=[\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uac00-\\ud7af])");
    private static final Pattern CJK_PUNCT_SPACE = Pattern.compile(
            "(?<=[\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uac00-\\ud7af])\\s+([、。！？；：])");
    private static final Pattern NON_WORD_VI = Pattern.compile("[^\\p{L}\\p{N}]+");

    private static final Set<String> NOISE_ONLY = Set.of(
            ".", "..", "...", ",", "-", "?", "!", "。", "、", "thank you.", "thanks for watching.", "subtitle by"
    );

    private SttTextCleaner() {}

    public static String clean(String raw, String lang, boolean addTerminalPunct) {
        if (raw == null) return "";
        String text = Normalizer.normalize(raw, Normalizer.Form.NFC)
                .replace('\r', ' ')
                .replace('\n', ' ');
        text = MULTI_SPACE.matcher(text).replaceAll(" ").trim();
        if (text.isEmpty()) return "";

        String l = lang == null ? "" : lang.trim().toLowerCase(Locale.ROOT);
        if (CJK_LANGS.contains(l) || "ko".equals(l)) {
            text = CJK_SPACE.matcher(text).replaceAll("");
            text = CJK_PUNCT_SPACE.matcher(text).replaceAll("$1");
        }

        text = SPACE_BEFORE_PUNCT.matcher(text).replaceAll("$1");
        if (!CJK_LANGS.contains(l)) {
            text = SPACE_AFTER_PUNCT.matcher(text).replaceAll("$1 ");
        }
        text = MULTI_PUNCT.matcher(text).replaceAll("$1");

        if (!CJK_LANGS.contains(l)) {
            text = collapseAdjacentDuplicateWords(text);
            text = collapseRepeatedPhrases(text);
        }

        // Nếu toàn chữ thường (thường gặp ở PhoWhisper) hoặc toàn chữ hoa -> viết hoa chữ cái đầu câu
        if (!NO_CASE_LANGS.contains(l)) {
            text = fixSentenceCapitalization(text);
        }

        // Bỏ chuỗi rác chỉ toàn dấu câu
        String low = text.toLowerCase(Locale.ROOT).trim();
        if (NOISE_ONLY.contains(low) || NON_WORD_VI.matcher(low).replaceAll("").isEmpty()) {
            return "";
        }

        if (addTerminalPunct && !TERMINAL_RE.matcher(text).find()) {
            text = text + (CJK_LANGS.contains(l) ? "。" : ".");
        }
        return text.trim();
    }

    private static String collapseAdjacentDuplicateWords(String text) {
        String[] words = text.split(" ");
        if (words.length < 2) return text;
        List<String> out = new ArrayList<>(words.length);
        String prevNorm = "";
        for (String w : words) {
            if (w.isEmpty()) continue;
            String norm = NON_WORD_VI.matcher(w.toLowerCase(Locale.ROOT)).replaceAll("");
            if (!norm.isEmpty() && norm.equals(prevNorm)) {
                continue;
            }
            out.add(w);
            prevNorm = norm;
        }
        return String.join(" ", out);
    }

    private static String collapseRepeatedPhrases(String text) {
        List<String> words = new ArrayList<>(Arrays.asList(text.split(" ")));
        if (words.size() < 4) return text;
        boolean changed = true;
        while (changed) {
            changed = false;
            int maxN = Math.min(5, words.size() / 2);
            for (int n = maxN; n >= 2; n--) {
                int i = 0;
                while (i + 2 * n <= words.size()) {
                    boolean match = true;
                    boolean anyNonEmpty = false;
                    for (int k = 0; k < n; k++) {
                        String a = NON_WORD_VI.matcher(words.get(i + k).toLowerCase(Locale.ROOT)).replaceAll("");
                        String b = NON_WORD_VI.matcher(words.get(i + n + k).toLowerCase(Locale.ROOT)).replaceAll("");
                        if (!a.isEmpty()) anyNonEmpty = true;
                        if (!a.equals(b)) {
                            match = false;
                            break;
                        }
                    }
                    if (match && anyNonEmpty) {
                        for (int k = 0; k < n; k++) words.remove(i + n);
                        changed = true;
                    } else {
                        i++;
                    }
                }
            }
        }
        return String.join(" ", words);
    }

    private static String fixSentenceCapitalization(String text) {
        int letters = 0, upper = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (Character.isLetter(c)) {
                letters++;
                if (Character.isUpperCase(c)) upper++;
            }
        }
        if (letters == 0) return text;

        // Toàn bộ chữ hoa -> chuyển về sentence case
        if ((double) upper / letters >= 0.92 && letters >= 8) {
            text = text.toLowerCase(Locale.ROOT);
        }

        // Luôn viết hoa chữ cái đầu tiên của câu & sau dấu . ! ?
        char[] chars = text.toCharArray();
        boolean capNext = true;
        for (int i = 0; i < chars.length; i++) {
            char c = chars[i];
            if (capNext && Character.isLetter(c)) {
                chars[i] = Character.toUpperCase(c);
                capNext = false;
            } else if (c == '.' || c == '!' || c == '?') {
                capNext = true;
            }
        }
        return new String(chars);
    }
}
