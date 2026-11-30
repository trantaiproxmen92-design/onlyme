package com.vieoffine.standalone.engine;

import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.parser.Parser;
import org.jsoup.select.Elements;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Đọc file .epub ngoài trực tiếp trong RAM (không lưu vào DB) bằng ZipInputStream + Jsoup.
 */
public final class EpubParser {

    public record ParsedChapter(String id, int chapterNumber, String title, String content) {}

    public record ParsedEpub(
            String id,
            String title,
            String author,
            String description,
            boolean isLocalEpub,
            List<ParsedChapter> chapters
    ) {}

    private EpubParser() {}

    public static ParsedEpub parse(byte[] epubBytes, String originalFilename) throws IOException {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(epubBytes))) {
            ZipEntry e;
            byte[] buf = new byte[16384];
            while ((e = zis.getNextEntry()) != null) {
                if (e.isDirectory()) continue;
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                int n;
                while ((n = zis.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
                entries.put(normalizePath(e.getName()), baos.toByteArray());
                zis.closeEntry();
            }
        }

        String defaultTitle = (originalFilename != null && !originalFilename.isBlank())
                ? originalFilename.replaceAll("(?i)\\.epub$", "").trim()
                : "Truyện EPUB";
        String title = defaultTitle;
        String author = "Chưa rõ";
        List<String> spinePaths = new ArrayList<>();

        // 1. Tìm OPF path qua META-INF/container.xml
        String opfPath = findOpfPath(entries);
        if (opfPath != null && entries.containsKey(opfPath)) {
            String opfDir = opfPath.contains("/") ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : "";
            Document opfDoc = Jsoup.parse(new String(entries.get(opfPath), StandardCharsets.UTF_8), "", Parser.xmlParser());

            Element titleEl = opfDoc.selectFirst("dc|title, title");
            if (titleEl != null && !titleEl.text().isBlank()) title = titleEl.text().trim();

            Element authorEl = opfDoc.selectFirst("dc|creator, creator");
            if (authorEl != null && !authorEl.text().isBlank()) author = authorEl.text().trim();

            Map<String, String> idToHref = new HashMap<>();
            for (Element item : opfDoc.select("manifest > item")) {
                String id = item.attr("id");
                String href = item.attr("href");
                String media = item.attr("media-type");
                String props = item.attr("properties");
                if (!id.isEmpty() && !href.isEmpty()
                        && (media.contains("html") || href.endsWith(".xhtml") || href.endsWith(".html") || href.endsWith(".htm"))
                        && !props.contains("nav")
                        && !isFrontMatterHref(href)) {
                    idToHref.put(id, normalizePath(opfDir + decodeUrl(href)));
                }
            }
            for (Element itemref : opfDoc.select("spine > itemref")) {
                String idref = itemref.attr("idref");
                String resolved = idToHref.get(idref);
                if (resolved != null && entries.containsKey(resolved)) {
                    spinePaths.add(resolved);
                }
            }
        }

        // Fallback nếu không tìm thấy spine trong OPF
        if (spinePaths.isEmpty()) {
            for (String path : entries.keySet()) {
                String lower = path.toLowerCase(Locale.ROOT);
                if ((lower.endsWith(".xhtml") || lower.endsWith(".html") || lower.endsWith(".htm"))
                        && !lower.contains("nav.") && !lower.contains("toc.")
                        && !isFrontMatterHref(path)) {
                    spinePaths.add(path);
                }
            }
            Collections.sort(spinePaths);
        }

        List<ParsedChapter> chapters = new ArrayList<>();
        int num = 1;
        for (String path : spinePaths) {
            byte[] raw = entries.get(path);
            if (raw == null) continue;
            Document html = Jsoup.parse(new String(raw, StandardCharsets.UTF_8));
            html.select("script, style, noscript, nav, svg").remove();

            String chTitle = "";
            Element h = html.selectFirst("h1, h2, h3, title");
            if (h != null && !h.text().isBlank()) {
                chTitle = h.text().trim();
            }

            StringBuilder sb = new StringBuilder();
            Elements blocks = html.select("p, div, li, blockquote");
            if (!blocks.isEmpty()) {
                for (Element b : blocks) {
                    // Bỏ qua div cha nếu chứa p/div con để tránh lặp text
                    if (b.tagName().equalsIgnoreCase("div") && !b.select("p, div").isEmpty()) continue;
                    String t = b.text().trim();
                    if (!t.isEmpty()) {
                        sb.append(t).append("\n\n");
                    }
                }
            }
            String content = sb.length() > 0 ? sb.toString().trim() : html.body().text().trim();
            if (content.length() < 15) continue; // Bỏ qua trang bìa / trang trống

            if (chTitle.isEmpty()) {
                chTitle = "Chương " + num;
            }
            chapters.add(new ParsedChapter("epub-ch-" + num, num, chTitle, content));
            num++;
        }

        if (chapters.isEmpty()) {
            throw new IllegalArgumentException("Không trích xuất được chương văn bản nào từ file EPUB này.");
        }

        String id = "epub-" + UUID.randomUUID().toString().substring(0, 8);
        return new ParsedEpub(
                id,
                title,
                author,
                "Truyện EPUB nhập từ ngoài (" + chapters.size() + " chương · không lưu DB)",
                true,
                chapters
        );
    }

    private static boolean isFrontMatterHref(String href) {
        if (href == null || href.isBlank()) return false;
        String clean = decodeUrl(href).replace('\\', '/');
        int hash = clean.indexOf('#');
        if (hash >= 0) clean = clean.substring(0, hash);
        int slash = clean.lastIndexOf('/');
        String base = (slash >= 0 ? clean.substring(slash + 1) : clean).toLowerCase(Locale.ROOT);
        return base.equals("cover.xhtml") || base.equals("cover.html") || base.equals("cover.htm")
                || base.equals("titlepage.xhtml") || base.equals("titlepage.html") || base.equals("titlepage.htm")
                || base.equals("nav.xhtml") || base.equals("nav.html")
                || base.equals("toc.xhtml") || base.equals("toc.html");
    }

    private static String findOpfPath(Map<String, byte[]> entries) {
        byte[] containerBytes = entries.get("META-INF/container.xml");
        if (containerBytes != null) {
            Document doc = Jsoup.parse(new String(containerBytes, StandardCharsets.UTF_8), "", Parser.xmlParser());
            Element rf = doc.selectFirst("rootfile[full-path]");
            if (rf != null) {
                return normalizePath(rf.attr("full-path"));
            }
        }
        for (String key : entries.keySet()) {
            if (key.toLowerCase(Locale.ROOT).endsWith(".opf")) {
                return key;
            }
        }
        return null;
    }

    private static String normalizePath(String p) {
        if (p == null) return "";
        String s = p.replace('\\', '/');
        while (s.startsWith("/")) s = s.substring(1);
        return s;
    }

    private static String decodeUrl(String s) {
        try {
            return java.net.URLDecoder.decode(s, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return s;
        }
    }
}
