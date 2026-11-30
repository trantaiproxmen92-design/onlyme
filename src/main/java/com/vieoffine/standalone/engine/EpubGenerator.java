package com.vieoffine.standalone.engine;

import com.vieoffine.standalone.db.ChapterEntity;
import com.vieoffine.standalone.db.StoryEntity;

import javax.imageio.ImageIO;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Font;
import java.awt.FontMetrics;
import java.awt.GradientPaint;
import java.awt.Graphics2D;
import java.awt.GraphicsEnvironment;
import java.awt.Polygon;
import java.awt.RadialGradientPaint;
import java.awt.RenderingHints;
import java.awt.geom.Point2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Tạo file sách điện tử chuẩn EPUB 3.0 (+ NCX 2.0) thuần Java 17 (không cần thư viện ngoài).
 * Bao gồm ảnh bìa tự động, trang thông tin truyện, mục lục, typography tối ưu cho tiếng Việt
 * và tương thích với Light / Sepia / Dark mode trên các trình đọc sách phổ biến.
 */
public final class EpubGenerator {

    private static final int COVER_WIDTH = 800;
    private static final int COVER_HEIGHT = 1200;

    private static final String VIETNAMESE_SAMPLE =
            "ĂÂĐÊÔƠƯăâđêôơưÁÀẢÃẠẮẰẲẴẶẤẦẨẪẬÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ"
                    + "áàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ";

    private static final Pattern CHAPTER_HEADING_PATTERN = Pattern.compile(
            "^((?:Chương|Hồi|Quyển|Phần|Tập|Chapter|Ch\\.)\\s*(?:[0-9]+(?:\\.[0-9]+)?|[IVXLCDM]+))\\s*[:.\\-–—|]+\\s*(.+)$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE
    );

    private static final Pattern CHAPTER_PREFIX_ONLY_PATTERN = Pattern.compile(
            "^(?:Chương|Hồi|Quyển|Phần|Tập|Chapter|Ch\\.)\\b.*",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE
    );

    private static final Pattern SCENE_BREAK_PATTERN = Pattern.compile(
            "^([*\\-_~=•·✦❖◆◇#]{3,}|(\\*\\s+){2,}\\*|(-\\s+){2,}-|(\\.\\s+){2,}\\.)$"
    );

    private static final Pattern DIALOGUE_DASH_PATTERN = Pattern.compile("^-\\s+(\\S.*)$");
    private static final Pattern XML_INVALID_CTRL = Pattern.compile("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]");
    private static final Pattern ZERO_WIDTH_CHARS = Pattern.compile("[\\u200B\\u200C\\u200D\\uFEFF]");

    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("dd/MM/yyyy");

    private EpubGenerator() {}

    public static byte[] generate(StoryEntity story, List<ChapterEntity> chapters) throws IOException {
        List<ChapterEntity> safeChapters = chapters != null ? chapters : List.of();
        String bookUid = "urn:uuid:vieoffine-" + (story.getId() != null ? story.getId() : "0");
        String title = nonBlankOr(story.getTitle(), "Truyện Chưa Đặt Tên");
        String author = nonBlankOr(story.getAuthor(), "Chưa rõ");
        String genre = story.getGenre() != null ? story.getGenre().trim() : "";
        String description = story.getDescription() != null ? story.getDescription().trim() : "";

        byte[] coverPng = null;
        try {
            coverPng = renderCoverPng(story, safeChapters);
        } catch (Throwable ignored) {
            // Headless / missing font environment degrades cleanly to typographic HTML cover
            coverPng = null;
        }
        boolean hasCoverImage = coverPng != null && coverPng.length > 0;

        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {
            // 1. mimetype PHẢI là entry đầu tiên và không nén (STORED) theo chuẩn EPUB 3.0
            byte[] mimeBytes = "application/epub+zip".getBytes(StandardCharsets.US_ASCII);
            ZipEntry mimeEntry = new ZipEntry("mimetype");
            mimeEntry.setMethod(ZipEntry.STORED);
            mimeEntry.setSize(mimeBytes.length);
            mimeEntry.setCompressedSize(mimeBytes.length);
            CRC32 crc = new CRC32();
            crc.update(mimeBytes);
            mimeEntry.setCrc(crc.getValue());
            zos.putNextEntry(mimeEntry);
            zos.write(mimeBytes);
            zos.closeEntry();

            // 2. META-INF/container.xml
            writeTextEntry(zos, "META-INF/container.xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                      <rootfiles>
                        <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
                      </rootfiles>
                    </container>
                    """);

            // 3. OEBPS/style.css
            writeTextEntry(zos, "OEBPS/style.css", buildStylesheet());

            // 4. Cover PNG + Cover XHTML + Titlepage XHTML
            if (hasCoverImage) {
                writeBinaryEntry(zos, "OEBPS/cover.png", coverPng);
            }
            writeTextEntry(zos, "OEBPS/cover.xhtml", buildCoverXhtml(title, author, genre, hasCoverImage));
            writeTextEntry(zos, "OEBPS/titlepage.xhtml", buildTitlePageXhtml(title, author, genre, description, safeChapters));

            // 5. Chapters XHTML + Manifest + Spine + TOC + NCX
            StringBuilder manifest = new StringBuilder();
            StringBuilder spine = new StringBuilder();
            StringBuilder navItems = new StringBuilder();
            StringBuilder ncxNavPoints = new StringBuilder();

            manifest.append("    <item id=\"cover\" href=\"cover.xhtml\" media-type=\"application/xhtml+xml\"/>\n");
            manifest.append("    <item id=\"titlepage\" href=\"titlepage.xhtml\" media-type=\"application/xhtml+xml\"/>\n");
            spine.append("    <itemref idref=\"cover\"/>\n");
            spine.append("    <itemref idref=\"titlepage\"/>\n");
            spine.append("    <itemref idref=\"nav\"/>\n");

            navItems.append("      <li><a href=\"titlepage.xhtml\">Thông tin truyện</a></li>\n");
            ncxNavPoints.append("""
                        <navPoint id="navpoint-titlepage" playOrder="1">
                          <navLabel><text>Thông tin truyện</text></navLabel>
                          <content src="titlepage.xhtml"/>
                        </navPoint>
                    """);

            String firstChapterHref = null;
            for (int i = 0; i < safeChapters.size(); i++) {
                ChapterEntity ch = safeChapters.get(i);
                int fallbackIndex = i + 1;
                String fileName = String.format("ch_%04d.xhtml", fallbackIndex);
                String itemId = "ch" + fallbackIndex;
                String chTitle = nonBlankOr(ch.getTitle(), "Chương " + fallbackIndex);
                if (firstChapterHref == null) {
                    firstChapterHref = fileName;
                }

                manifest.append(String.format(
                        "    <item id=\"%s\" href=\"%s\" media-type=\"application/xhtml+xml\"/>\n",
                        itemId, fileName));
                spine.append(String.format("    <itemref idref=\"%s\"/>\n", itemId));
                navItems.append(String.format("      <li><a href=\"%s\">%s</a></li>\n",
                        fileName, escapeXml(chTitle)));
                ncxNavPoints.append(String.format("""
                            <navPoint id="navpoint-%s" playOrder="%d">
                              <navLabel><text>%s</text></navLabel>
                              <content src="%s"/>
                            </navPoint>
                        """, itemId, fallbackIndex + 1, escapeXml(chTitle), fileName));

                writeTextEntry(zos, "OEBPS/" + fileName, buildChapterXhtml(ch, fallbackIndex));
            }

            // 6. OEBPS/nav.xhtml
            writeTextEntry(zos, "OEBPS/nav.xhtml", buildNavXhtml(title, navItems.toString(), firstChapterHref));

            // 7. OEBPS/toc.ncx
            writeTextEntry(zos, "OEBPS/toc.ncx", buildTocNcx(bookUid, title, author, ncxNavPoints.toString()));

            // 8. OEBPS/content.opf
            writeTextEntry(zos, "OEBPS/content.opf", buildContentOpf(
                    bookUid, title, author, genre, description,
                    hasCoverImage, manifest.toString(), spine.toString(), firstChapterHref
            ));
        }
        return baos.toByteArray();
    }

    private static String buildStylesheet() {
        return """
                @page {
                  margin: 0.8em 0.6em;
                }

                html {
                  margin: 0;
                  padding: 0;
                }

                body {
                  font-family: "Palatino Linotype", "Book Antiqua", "Noto Serif", Georgia, "Times New Roman", serif;
                  font-size: 1em;
                  line-height: 1.78;
                  margin: 1.1em 1em;
                  padding: 0;
                  widows: 2;
                  orphans: 2;
                  hyphens: none;
                  -webkit-hyphens: none;
                  word-break: normal;
                  overflow-wrap: break-word;
                }

                /* ===== COVER ===== */
                body.cover-page {
                  margin: 0;
                  padding: 0;
                }

                .cover-wrap {
                  width: 100%;
                  height: 100%;
                  margin: 0;
                  padding: 0;
                  text-align: center;
                }

                .cover-wrap svg {
                  display: block;
                  width: 100%;
                  height: auto;
                  max-height: 100vh;
                  margin: 0 auto;
                }

                .cover-fallback {
                  margin: 2.5em 1.2em;
                  padding: 2.6em 1.6em;
                  border: 2px solid #9a7b3e;
                  border-radius: 6px;
                  text-align: center;
                  background-color: rgba(154, 123, 62, 0.06);
                }

                .cover-fallback-genre {
                  font-size: 0.78em;
                  letter-spacing: 0.16em;
                  text-transform: uppercase;
                  color: #9a7b3e;
                  margin: 0 0 1.4em 0;
                  text-indent: 0;
                }

                .cover-fallback-title {
                  font-size: 1.85em;
                  line-height: 1.3;
                  margin: 0.4em 0 0.7em 0;
                  font-weight: 700;
                }

                .cover-fallback-author {
                  font-size: 1.05em;
                  font-style: italic;
                  margin: 1.1em 0 0 0;
                  text-indent: 0;
                }

                /* ===== TITLE / INFO PAGE ===== */
                .title-page-wrap {
                  margin: 1.4em auto 0 auto;
                  padding: 0.6em 0.4em;
                  text-align: center;
                }

                .genre-pill {
                  display: inline-block;
                  font-size: 0.76em;
                  letter-spacing: 0.14em;
                  text-transform: uppercase;
                  color: #9a7b3e;
                  border: 1px solid rgba(154, 123, 62, 0.45);
                  border-radius: 999px;
                  padding: 0.25em 0.9em;
                  margin: 0 0 1.1em 0;
                }

                h1.book-title {
                  font-size: 1.75em;
                  line-height: 1.32;
                  font-weight: 700;
                  margin: 0.2em 0 0.45em 0;
                  text-align: center;
                }

                hr.title-rule {
                  width: 34%;
                  border: 0;
                  border-top: 2px solid #9a7b3e;
                  margin: 0.9em auto;
                }

                p.book-author {
                  font-size: 1.05em;
                  font-style: italic;
                  text-align: center;
                  text-indent: 0;
                  margin: 0.4em 0 1.2em 0;
                }

                .book-meta-box {
                  margin: 1em auto 1.4em auto;
                  padding: 0.75em 1em;
                  border-top: 1px solid rgba(154, 123, 62, 0.35);
                  border-bottom: 1px solid rgba(154, 123, 62, 0.35);
                  font-size: 0.9em;
                  line-height: 1.6;
                  text-align: center;
                }

                .book-meta-box p {
                  margin: 0.2em 0;
                  text-indent: 0;
                  text-align: center;
                }

                .book-desc {
                  margin: 1.3em 0 1.8em 0;
                  padding: 0.85em 1em;
                  border-left: 3px solid #9a7b3e;
                  background-color: rgba(154, 123, 62, 0.06);
                  border-radius: 4px;
                  text-align: left;
                }

                .book-desc-label {
                  font-size: 0.78em;
                  font-weight: 700;
                  letter-spacing: 0.14em;
                  text-transform: uppercase;
                  color: #9a7b3e;
                  margin: 0 0 0.5em 0;
                  text-indent: 0;
                }

                .book-desc p {
                  font-size: 0.94em;
                  line-height: 1.65;
                  margin: 0.45em 0;
                  text-indent: 0;
                  text-align: justify;
                }

                .book-colophon {
                  margin-top: 2.2em;
                  font-size: 0.78em;
                  letter-spacing: 0.08em;
                  opacity: 0.72;
                  text-align: center;
                  text-indent: 0;
                }

                /* ===== TABLE OF CONTENTS ===== */
                nav#toc h1.toc-heading {
                  font-size: 1.45em;
                  line-height: 1.3;
                  text-align: center;
                  margin: 0.4em 0 0.4em 0;
                  padding-bottom: 0.45em;
                  border-bottom: 1px solid rgba(154, 123, 62, 0.4);
                }

                nav#toc ol.toc-list {
                  list-style: none;
                  margin: 1em 0 0 0;
                  padding: 0;
                }

                nav#toc ol.toc-list li {
                  margin: 0;
                  padding: 0.48em 0.15em;
                  border-bottom: 1px dotted rgba(154, 123, 62, 0.3);
                  page-break-inside: avoid;
                  break-inside: avoid;
                }

                nav#toc ol.toc-list a {
                  color: inherit;
                  text-decoration: none;
                  display: block;
                  line-height: 1.45;
                }

                /* ===== CHAPTER HEADERS ===== */
                header.chapter-header {
                  margin: 1.4em 0 1.8em 0;
                  text-align: center;
                  page-break-after: avoid;
                  break-after: avoid;
                }

                h1.chapter-title {
                  font-size: 1.55em;
                  line-height: 1.35;
                  font-weight: 700;
                  margin: 0 0 0.65em 0;
                  text-align: center;
                  page-break-after: avoid;
                  break-after: avoid;
                }

                span.chapter-label {
                  display: block;
                  font-size: 0.58em;
                  font-weight: 700;
                  letter-spacing: 0.18em;
                  text-transform: uppercase;
                  color: #9a7b3e;
                  margin-bottom: 0.45em;
                }

                span.chapter-name {
                  display: block;
                }

                hr.chapter-rule {
                  width: 28%;
                  border: 0;
                  border-top: 2px solid rgba(154, 123, 62, 0.55);
                  margin: 0.6em auto 0 auto;
                }

                /* ===== CHAPTER PROSE ===== */
                section.chapter-body p {
                  text-indent: 1.5em;
                  margin: 0.52em 0;
                  text-align: justify;
                }

                section.chapter-body p.first-para {
                  text-indent: 0;
                }

                section.chapter-body p.system-note {
                  text-indent: 0;
                  margin: 1.05em 0.5em;
                  padding: 0.68em 1em;
                  border-left: 3px solid #9a7b3e;
                  background-color: rgba(154, 123, 62, 0.08);
                  border-radius: 4px;
                  font-size: 0.94em;
                  text-align: left;
                  line-height: 1.65;
                  page-break-inside: avoid;
                  break-inside: avoid;
                }

                hr.scene-break {
                  width: 24%;
                  border: 0;
                  border-top: 1px solid rgba(154, 123, 62, 0.5);
                  margin: 1.5em auto;
                }

                hr.chapter-end {
                  width: 16%;
                  border: 0;
                  border-top: 2px solid rgba(154, 123, 62, 0.42);
                  margin: 2em auto 1em auto;
                }

                @media (prefers-color-scheme: dark) {
                  .cover-fallback,
                  hr.title-rule,
                  .book-desc,
                  section.chapter-body p.system-note {
                    border-color: #d4af37;
                  }
                  .cover-fallback-genre,
                  .genre-pill,
                  .book-desc-label,
                  span.chapter-label {
                    color: #d4af37;
                  }
                  .genre-pill,
                  .book-meta-box,
                  nav#toc h1.toc-heading,
                  nav#toc ol.toc-list li,
                  hr.chapter-rule,
                  hr.scene-break,
                  hr.chapter-end {
                    border-color: rgba(212, 175, 55, 0.42);
                  }
                }
                """;
    }

    private static String buildCoverXhtml(String title, String author, String genre, boolean hasCoverImage) {
        String inner;
        if (hasCoverImage) {
            inner = """
                      <div class="cover-wrap">
                        <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="100%" height="100%" viewBox="0 0 800 1200" preserveAspectRatio="xMidYMid meet">
                          <image width="800" height="1200" xlink:href="cover.png"/>
                        </svg>
                      </div>
                    """;
        } else {
            String genreHtml = genre.isEmpty()
                    ? ""
                    : "    <p class=\"cover-fallback-genre\">" + escapeXml(genre) + "</p>\n";
            inner = """
                      <div class="cover-fallback">
                    %s    <h1 class="cover-fallback-title">%s</h1>
                        <hr class="title-rule"/>
                        <p class="cover-fallback-author">%s</p>
                      </div>
                    """.formatted(genreHtml, escapeXml(title), escapeXml(author));
        }

        return """
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE html>
                <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="vi">
                <head>
                  <meta charset="UTF-8"/>
                  <title>%s</title>
                  <link rel="stylesheet" type="text/css" href="style.css"/>
                </head>
                <body class="cover-page">
                %s</body>
                </html>
                """.formatted(escapeXml(title), inner);
    }

    private static String buildTitlePageXhtml(
            String title,
            String author,
            String genre,
            String description,
            List<ChapterEntity> chapters
    ) {
        StringBuilder sb = new StringBuilder();
        sb.append("""
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE html>
                <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="vi">
                <head>
                  <meta charset="UTF-8"/>
                  <title>Thông tin truyện — %s</title>
                  <link rel="stylesheet" type="text/css" href="style.css"/>
                </head>
                <body>
                <section epub:type="titlepage" class="title-page-wrap">
                """.formatted(escapeXml(title)));

        if (!genre.isEmpty()) {
            sb.append("  <p class=\"genre-pill\">").append(escapeXml(genre)).append("</p>\n");
        }
        sb.append("  <h1 class=\"book-title\">").append(escapeXml(title)).append("</h1>\n");
        sb.append("  <hr class=\"title-rule\"/>\n");
        sb.append("  <p class=\"book-author\">Tác giả: ").append(escapeXml(author)).append("</p>\n");

        String rangeSummary = formatChapterRange(chapters);
        String exportDate = DATE_FMT.format(Instant.now().atZone(VN_ZONE));
        sb.append("  <div class=\"book-meta-box\">\n");
        sb.append("    <p>").append(escapeXml(rangeSummary)).append("</p>\n");
        sb.append("    <p>Ngày xuất bản: ").append(escapeXml(exportDate)).append("</p>\n");
        sb.append("  </div>\n");

        if (!description.isEmpty()) {
            sb.append("  <div class=\"book-desc\">\n");
            sb.append("    <p class=\"book-desc-label\">Giới thiệu</p>\n");
            for (String line : description.split("\\r?\\n")) {
                String cleaned = cleanLine(line);
                if (!cleaned.isEmpty()) {
                    sb.append("    <p>").append(escapeXml(cleaned)).append("</p>\n");
                }
            }
            sb.append("  </div>\n");
        }

        sb.append("  <p class=\"book-colophon\">Định dạng EPUB 3.0 · VieOffine Reader</p>\n");
        sb.append("</section>\n</body>\n</html>\n");
        return sb.toString();
    }

    private static String buildNavXhtml(String title, String navItems, String firstChapterHref) {
        String bodyMatterHref = firstChapterHref != null ? firstChapterHref : "titlepage.xhtml";
        return """
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE html>
                <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="vi">
                <head>
                  <meta charset="UTF-8"/>
                  <title>Mục lục — %s</title>
                  <link rel="stylesheet" type="text/css" href="style.css"/>
                </head>
                <body>
                  <nav epub:type="toc" id="toc">
                    <h1 class="toc-heading">Mục lục</h1>
                    <ol class="toc-list">
                %s    </ol>
                  </nav>
                  <nav epub:type="landmarks" id="landmarks" hidden="hidden">
                    <ol>
                      <li><a epub:type="cover" href="cover.xhtml">Bìa sách</a></li>
                      <li><a epub:type="titlepage" href="titlepage.xhtml">Thông tin truyện</a></li>
                      <li><a epub:type="toc" href="nav.xhtml">Mục lục</a></li>
                      <li><a epub:type="bodymatter" href="%s">Bắt đầu đọc</a></li>
                    </ol>
                  </nav>
                </body>
                </html>
                """.formatted(escapeXml(title), navItems, escapeXml(bodyMatterHref));
    }

    private static String buildTocNcx(String bookUid, String title, String author, String navPoints) {
        return """
                <?xml version="1.0" encoding="UTF-8"?>
                <ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="vi">
                  <head>
                    <meta name="dtb:uid" content="%s"/>
                    <meta name="dtb:depth" content="1"/>
                    <meta name="dtb:totalPageCount" content="0"/>
                    <meta name="dtb:maxPageNumber" content="0"/>
                  </head>
                  <docTitle><text>%s</text></docTitle>
                  <docAuthor><text>%s</text></docAuthor>
                  <navMap>
                %s  </navMap>
                </ncx>
                """.formatted(escapeXml(bookUid), escapeXml(title), escapeXml(author), navPoints);
    }

    private static String buildContentOpf(
            String bookUid,
            String title,
            String author,
            String genre,
            String description,
            boolean hasCoverImage,
            String manifestItems,
            String spineItems,
            String firstChapterHref
    ) {
        String modified = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
        String pubDate = Instant.now().atZone(VN_ZONE).toLocalDate().toString();

        StringBuilder metaExtra = new StringBuilder();
        if (!description.isEmpty()) {
            metaExtra.append("    <dc:description>").append(escapeXml(description)).append("</dc:description>\n");
        }
        if (!genre.isEmpty()) {
            for (String subj : genre.split("[,;/|]+")) {
                String trimmed = subj.trim();
                if (!trimmed.isEmpty()) {
                    metaExtra.append("    <dc:subject>").append(escapeXml(trimmed)).append("</dc:subject>\n");
                }
            }
        }
        metaExtra.append("    <dc:date>").append(escapeXml(pubDate)).append("</dc:date>\n");
        metaExtra.append("    <dc:publisher>VieOffine Reader</dc:publisher>\n");
        if (hasCoverImage) {
            metaExtra.append("    <meta name=\"cover\" content=\"cover-image\"/>\n");
        }

        String coverManifest = hasCoverImage
                ? "    <item id=\"cover-image\" href=\"cover.png\" media-type=\"image/png\" properties=\"cover-image\"/>\n"
                : "";

        String guideTextRef = firstChapterHref != null
                ? "    <reference type=\"text\" title=\"Bắt đầu đọc\" href=\"" + escapeXml(firstChapterHref) + "\"/>\n"
                : "";

        return """
                <?xml version="1.0" encoding="UTF-8"?>
                <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
                  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                    <dc:identifier id="bookid">%s</dc:identifier>
                    <dc:title>%s</dc:title>
                    <dc:creator>%s</dc:creator>
                    <dc:language>vi</dc:language>
                %s    <meta property="dcterms:modified">%s</meta>
                  </metadata>
                  <manifest>
                    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
                    <item id="css" href="style.css" media-type="text/css"/>
                %s%s  </manifest>
                  <spine toc="ncx">
                %s  </spine>
                  <guide>
                    <reference type="cover" title="Bìa sách" href="cover.xhtml"/>
                    <reference type="title-page" title="Thông tin truyện" href="titlepage.xhtml"/>
                    <reference type="toc" title="Mục lục" href="nav.xhtml"/>
                %s  </guide>
                </package>
                """.formatted(
                escapeXml(bookUid),
                escapeXml(title),
                escapeXml(author),
                metaExtra,
                escapeXml(modified),
                coverManifest,
                manifestItems,
                spineItems,
                guideTextRef
        );
    }

    private static String buildChapterXhtml(ChapterEntity ch, int fallbackIndex) {
        String rawTitle = nonBlankOr(ch.getTitle(), "Chương " + fallbackIndex);
        HeadingParts heading = splitChapterHeading(rawTitle, ch.getChapterNumber());

        String headerHtml;
        if (heading.label != null) {
            headerHtml = "    <h1 class=\"chapter-title\"><span class=\"chapter-label\">"
                    + escapeXml(heading.label) + "</span> <span class=\"chapter-name\">"
                    + escapeXml(heading.name) + "</span></h1>\n";
        } else {
            headerHtml = "    <h1 class=\"chapter-title\">" + escapeXml(heading.name) + "</h1>\n";
        }

        String normFullTitle = normalizeForCompare(rawTitle);
        String normSubTitle = normalizeForCompare(heading.name);

        StringBuilder body = new StringBuilder();
        String content = ch.getContent() != null ? ch.getContent() : "";

        boolean checkedFirstNonEmpty = false;
        boolean emittedAnyElement = false;
        boolean lastWasSceneBreak = false;
        boolean nextIsFirstPara = true;

        for (String line : content.split("\\r?\\n")) {
            String t = cleanLine(line);
            if (t.isEmpty()) {
                continue;
            }

            if (!checkedFirstNonEmpty) {
                checkedFirstNonEmpty = true;
                String normLine = normalizeForCompare(t);
                if (!normLine.isEmpty() && (normLine.equals(normFullTitle) || normLine.equals(normSubTitle))) {
                    continue;
                }
            }

            if (SCENE_BREAK_PATTERN.matcher(t).matches()) {
                if (emittedAnyElement && !lastWasSceneBreak) {
                    body.append("  <hr class=\"scene-break\"/>\n");
                    lastWasSceneBreak = true;
                    nextIsFirstPara = true;
                }
                continue;
            }

            lastWasSceneBreak = false;
            emittedAnyElement = true;

            if (isSystemNote(t)) {
                body.append("  <p class=\"system-note\">").append(escapeXml(t)).append("</p>\n");
                continue;
            }

            Matcher dm = DIALOGUE_DASH_PATTERN.matcher(t);
            if (dm.matches()) {
                t = "— " + dm.group(1);
            }

            if (nextIsFirstPara) {
                body.append("  <p class=\"first-para\">").append(escapeXml(t)).append("</p>\n");
                nextIsFirstPara = false;
            } else {
                body.append("  <p>").append(escapeXml(t)).append("</p>\n");
            }
        }

        if (emittedAnyElement) {
            body.append("  <hr class=\"chapter-end\"/>\n");
        }

        return """
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE html>
                <html xmlns="http://www.w3.org/1999/xhtml" lang="vi">
                <head>
                  <meta charset="UTF-8"/>
                  <title>%s</title>
                  <link rel="stylesheet" type="text/css" href="style.css"/>
                </head>
                <body>
                  <header class="chapter-header">
                %s    <hr class="chapter-rule"/>
                  </header>
                  <section class="chapter-body">
                %s  </section>
                </body>
                </html>
                """.formatted(escapeXml(rawTitle), headerHtml, body);
    }

    private record HeadingParts(String label, String name) {}

    private static HeadingParts splitChapterHeading(String rawTitle, Integer chapterNumber) {
        String trimmed = cleanLine(rawTitle);
        Matcher m = CHAPTER_HEADING_PATTERN.matcher(trimmed);
        if (m.matches()) {
            String label = m.group(1).trim();
            String name = m.group(2).trim();
            if (!name.isEmpty()) {
                return new HeadingParts(label, name);
            }
        }
        if (chapterNumber != null && chapterNumber > 0 && !CHAPTER_PREFIX_ONLY_PATTERN.matcher(trimmed).matches()) {
            return new HeadingParts("Chương " + chapterNumber, trimmed);
        }
        return new HeadingParts(null, trimmed);
    }

    private static boolean isSystemNote(String line) {
        if (line.startsWith("【") && line.endsWith("】")) {
            int closeIdx = line.indexOf('】');
            return closeIdx == line.length() - 1;
        }
        if (line.startsWith("[") && line.endsWith("]") && line.length() <= 300) {
            int closeIdx = line.indexOf(']');
            return closeIdx == line.length() - 1;
        }
        return false;
    }

    private static String cleanLine(String line) {
        if (line == null) return "";
        String s = ZERO_WIDTH_CHARS.matcher(line).replaceAll("");
        s = s.replace('\u00A0', ' ').replace('\u3000', ' ').trim();
        return s.replaceAll("[ \\t]{2,}", " ");
    }

    private static String normalizeForCompare(String s) {
        if (s == null) return "";
        return s.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]", "");
    }

    private static String formatChapterRange(List<ChapterEntity> chapters) {
        int count = chapters.size();
        if (count == 0) {
            return "0 chương";
        }
        Integer firstNum = null;
        Integer lastNum = null;
        for (ChapterEntity c : chapters) {
            if (c.getChapterNumber() != null && c.getChapterNumber() > 0) {
                if (firstNum == null) firstNum = c.getChapterNumber();
                lastNum = c.getChapterNumber();
            }
        }
        if (firstNum != null && lastNum != null) {
            if (firstNum.equals(lastNum)) {
                return "Chương " + firstNum + " (" + count + " chương)";
            }
            return "Chương " + firstNum + " – Chương " + lastNum + " (" + count + " chương)";
        }
        return count + " chương";
    }

    private static String formatCoverFooter(List<ChapterEntity> chapters) {
        int count = chapters.size();
        Integer firstNum = null;
        Integer lastNum = null;
        for (ChapterEntity c : chapters) {
            if (c.getChapterNumber() != null && c.getChapterNumber() > 0) {
                if (firstNum == null) firstNum = c.getChapterNumber();
                lastNum = c.getChapterNumber();
            }
        }
        if (firstNum != null && lastNum != null && !firstNum.equals(lastNum)) {
            return "Chương " + firstNum + " – " + lastNum + " · " + count + " chương";
        }
        return count + " chương";
    }

    // ==================== COVER PNG RENDERING ====================

    private static byte[] renderCoverPng(StoryEntity story, List<ChapterEntity> chapters) throws IOException {
        BufferedImage img = new BufferedImage(COVER_WIDTH, COVER_HEIGHT, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);

            // 1. Deep nocturnal jade background gradient
            GradientPaint bgUpper = new GradientPaint(
                    0, 0, new Color(11, 21, 26),
                    0, COVER_HEIGHT * 0.55f, new Color(17, 37, 45)
            );
            g.setPaint(bgUpper);
            g.fillRect(0, 0, COVER_WIDTH, (int) (COVER_HEIGHT * 0.55f) + 1);

            GradientPaint bgLower = new GradientPaint(
                    0, COVER_HEIGHT * 0.55f, new Color(17, 37, 45),
                    0, COVER_HEIGHT, new Color(9, 17, 21)
            );
            g.setPaint(bgLower);
            g.fillRect(0, (int) (COVER_HEIGHT * 0.55f), COVER_WIDTH, COVER_HEIGHT);

            // Subtle warm gold radial aura behind title
            RadialGradientPaint goldGlow = new RadialGradientPaint(
                    new Point2D.Float(COVER_WIDTH / 2f, 430f),
                    360f,
                    new float[]{0f, 1f},
                    new Color[]{new Color(212, 175, 55, 38), new Color(212, 175, 55, 0)}
            );
            g.setPaint(goldGlow);
            g.fillRect(0, 0, COVER_WIDTH, COVER_HEIGHT);

            // Subtle jade radial aura in lower half
            RadialGradientPaint jadeGlow = new RadialGradientPaint(
                    new Point2D.Float(COVER_WIDTH / 2f, 880f),
                    340f,
                    new float[]{0f, 1f},
                    new Color[]{new Color(45, 212, 191, 24), new Color(45, 212, 191, 0)}
            );
            g.setPaint(jadeGlow);
            g.fillRect(0, 0, COVER_WIDTH, COVER_HEIGHT);

            // 2. Double antique-gold frame + geometric corner diamonds
            Color goldSolid = new Color(201, 162, 75);
            Color goldSoft = new Color(201, 162, 75, 115);

            g.setColor(goldSolid);
            g.setStroke(new BasicStroke(2f));
            g.drawRect(36, 36, COVER_WIDTH - 72, COVER_HEIGHT - 72);

            g.setColor(goldSoft);
            g.setStroke(new BasicStroke(1f));
            g.drawRect(48, 48, COVER_WIDTH - 96, COVER_HEIGHT - 96);

            drawCornerAccent(g, 36, 36, 1, 1, goldSolid);
            drawCornerAccent(g, COVER_WIDTH - 36, 36, -1, 1, goldSolid);
            drawCornerAccent(g, 36, COVER_HEIGHT - 36, 1, -1, goldSolid);
            drawCornerAccent(g, COVER_WIDTH - 36, COVER_HEIGHT - 36, -1, -1, goldSolid);

            String serifFamily = chooseVietnameseSerifFamily();
            String title = nonBlankOr(story.getTitle(), "Truyện Chưa Đặt Tên");
            String author = nonBlankOr(story.getAuthor(), "Chưa rõ");
            String genre = story.getGenre() != null ? story.getGenre().trim() : "";

            int maxTextWidth = 620;

            // 3. Optional genre badge at top
            if (!genre.isEmpty()) {
                Font genreFont = new Font(serifFamily, Font.BOLD, 20);
                g.setFont(genreFont);
                String genreText = genre.toUpperCase(Locale.forLanguageTag("vi"));
                FontMetrics gfm = g.getFontMetrics();
                if (gfm.stringWidth(genreText) > maxTextWidth - 40) {
                    genreText = ellipsize(genreText, gfm, maxTextWidth - 40);
                }
                int textW = gfm.stringWidth(genreText);
                int pillW = textW + 44;
                int pillH = 38;
                int pillX = (COVER_WIDTH - pillW) / 2;
                int pillY = 128;

                g.setColor(new Color(201, 162, 75, 28));
                g.fillRoundRect(pillX, pillY, pillW, pillH, 38, 38);
                g.setColor(new Color(201, 162, 75, 140));
                g.setStroke(new BasicStroke(1.2f));
                g.drawRoundRect(pillX, pillY, pillW, pillH, 38, 38);

                g.setColor(goldSolid);
                int textY = pillY + ((pillH - gfm.getHeight()) / 2) + gfm.getAscent();
                g.drawString(genreText, (COVER_WIDTH - textW) / 2, textY);
            }

            // 4. Auto-scaled centered title (64pt down to 36pt, up to 5 lines)
            Font titleFont = null;
            List<String> titleLines = List.of(title);
            for (int size = 64; size >= 36; size -= 2) {
                Font candidate = new Font(serifFamily, Font.BOLD, size);
                FontMetrics fm = g.getFontMetrics(candidate);
                List<String> wrapped = wrapText(title, fm, maxTextWidth);
                if (wrapped.size() <= 5 || size == 36) {
                    titleFont = candidate;
                    titleLines = wrapped.size() > 5 ? wrapped.subList(0, 5) : wrapped;
                    break;
                }
            }
            g.setFont(titleFont);
            FontMetrics tfm = g.getFontMetrics();
            int titleLineHeight = (int) Math.round(tfm.getHeight() * 1.18);
            int titleBlockHeight = titleLines.size() * titleLineHeight;

            int dividerY = 640;
            int titleStartY = Math.max(250, (dividerY - 58) - titleBlockHeight / 2 - titleBlockHeight / 3);
            if (titleLines.size() <= 2) {
                titleStartY = 420 - titleBlockHeight / 2;
            } else {
                titleStartY = Math.max(230, 540 - titleBlockHeight);
            }

            int curY = titleStartY + tfm.getAscent();
            for (String line : titleLines) {
                int lineW = tfm.stringWidth(line);
                int x = (COVER_WIDTH - lineW) / 2;
                g.setColor(new Color(0, 0, 0, 130));
                g.drawString(line, x + 2, curY + 3);
                g.setColor(new Color(247, 235, 208));
                g.drawString(line, x, curY);
                curY += titleLineHeight;
            }

            // 5. Geometric gold divider
            int actualDividerY = Math.max(dividerY, curY + 30);
            drawGoldDivider(g, COVER_WIDTH / 2, actualDividerY, 170, goldSolid);

            // 6. Author name below divider
            Font authorFont = new Font(serifFamily, Font.ITALIC, 30);
            g.setFont(authorFont);
            FontMetrics afm = g.getFontMetrics();
            List<String> authorLines = wrapText(author, afm, maxTextWidth);
            if (authorLines.size() > 2) {
                authorLines = authorLines.subList(0, 2);
            }
            g.setColor(new Color(217, 197, 154));
            int authorY = actualDividerY + 56 + afm.getAscent();
            for (String al : authorLines) {
                int w = afm.stringWidth(al);
                g.drawString(al, (COVER_WIDTH - w) / 2, authorY);
                authorY += (int) Math.round(afm.getHeight() * 1.2);
            }

            // 7. Footer chapter count strip
            String footer = formatCoverFooter(chapters);
            Font footerFont = new Font(serifFamily, Font.PLAIN, 21);
            g.setFont(footerFont);
            FontMetrics ffm = g.getFontMetrics();
            g.setColor(new Color(158, 177, 173));
            int fw = ffm.stringWidth(footer);
            g.drawString(footer, (COVER_WIDTH - fw) / 2, 1080);
        } finally {
            g.dispose();
        }

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }

    private static void drawCornerAccent(Graphics2D g, int cx, int cy, int dx, int dy, Color color) {
        g.setColor(color);
        g.setStroke(new BasicStroke(2f));
        g.drawLine(cx, cy, cx + dx * 22, cy);
        g.drawLine(cx, cy, cx, cy + dy * 22);
        int diamondX = cx + dx * 12;
        int diamondY = cy + dy * 12;
        Polygon diamond = new Polygon(
                new int[]{diamondX, diamondX + 5, diamondX, diamondX - 5},
                new int[]{diamondY - 5, diamondY, diamondY + 5, diamondY},
                4
        );
        g.fillPolygon(diamond);
    }

    private static void drawGoldDivider(Graphics2D g, int centerX, int y, int halfSpan, Color gold) {
        g.setColor(new Color(gold.getRed(), gold.getGreen(), gold.getBlue(), 170));
        g.setStroke(new BasicStroke(1.5f));
        g.drawLine(centerX - halfSpan, y, centerX - 18, y);
        g.drawLine(centerX + 18, y, centerX + halfSpan, y);

        g.setColor(gold);
        Polygon diamond = new Polygon(
                new int[]{centerX, centerX + 8, centerX, centerX - 8},
                new int[]{y - 8, y, y + 8, y},
                4
        );
        g.fillPolygon(diamond);
    }

    private static String chooseVietnameseSerifFamily() {
        String[] available = GraphicsEnvironment.getLocalGraphicsEnvironment().getAvailableFontFamilyNames();
        Set<String> availableSet = new HashSet<>(Arrays.asList(available));
        List<String> preferred = List.of(
                "Georgia",
                "Palatino Linotype",
                "Noto Serif",
                "DejaVu Serif",
                "Liberation Serif",
                "Times New Roman",
                Font.SERIF
        );
        for (String family : preferred) {
            if (availableSet.contains(family) || Font.SERIF.equals(family)) {
                Font f = new Font(family, Font.BOLD, 48);
                if (f.canDisplayUpTo(VIETNAMESE_SAMPLE) == -1) {
                    return family;
                }
            }
        }
        for (String family : available) {
            Font f = new Font(family, Font.PLAIN, 48);
            if (f.canDisplayUpTo(VIETNAMESE_SAMPLE) == -1) {
                return family;
            }
        }
        return Font.SERIF;
    }

    private static List<String> wrapText(String text, FontMetrics fm, int maxWidth) {
        List<String> lines = new ArrayList<>();
        String[] words = text.trim().split("\\s+");
        StringBuilder current = new StringBuilder();
        for (String word : words) {
            if (current.isEmpty()) {
                if (fm.stringWidth(word) <= maxWidth) {
                    current.append(word);
                } else {
                    lines.addAll(breakLongWord(word, fm, maxWidth));
                }
            } else {
                String candidate = current + " " + word;
                if (fm.stringWidth(candidate) <= maxWidth) {
                    current.append(' ').append(word);
                } else {
                    lines.add(current.toString());
                    current.setLength(0);
                    if (fm.stringWidth(word) <= maxWidth) {
                        current.append(word);
                    } else {
                        lines.addAll(breakLongWord(word, fm, maxWidth));
                    }
                }
            }
        }
        if (!current.isEmpty()) {
            lines.add(current.toString());
        }
        return lines;
    }

    private static List<String> breakLongWord(String word, FontMetrics fm, int maxWidth) {
        List<String> parts = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < word.length(); i++) {
            char c = word.charAt(i);
            if (!cur.isEmpty() && fm.stringWidth(cur.toString() + c) > maxWidth) {
                parts.add(cur.toString());
                cur.setLength(0);
            }
            cur.append(c);
        }
        if (!cur.isEmpty()) {
            parts.add(cur.toString());
        }
        return parts;
    }

    private static String ellipsize(String text, FontMetrics fm, int maxWidth) {
        if (fm.stringWidth(text) <= maxWidth) return text;
        String suffix = "...";
        int end = text.length();
        while (end > 1 && fm.stringWidth(text.substring(0, end) + suffix) > maxWidth) {
            end--;
        }
        return text.substring(0, end) + suffix;
    }

    // ==================== IO & XML HELPERS ====================

    private static void writeTextEntry(ZipOutputStream zos, String name, String content) throws IOException {
        writeBinaryEntry(zos, name, content.getBytes(StandardCharsets.UTF_8));
    }

    private static void writeBinaryEntry(ZipOutputStream zos, String name, byte[] bytes) throws IOException {
        zos.putNextEntry(new ZipEntry(name));
        zos.write(bytes);
        zos.closeEntry();
    }

    private static String nonBlankOr(String s, String fallback) {
        return (s != null && !s.isBlank()) ? s.trim() : fallback;
    }

    private static String escapeXml(String s) {
        if (s == null) return "";
        String clean = XML_INVALID_CTRL.matcher(s).replaceAll("");
        return clean.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&apos;");
    }
}
