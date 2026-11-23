package com.vieoffine.standalone.engine;

import com.vieoffine.standalone.db.ChapterEntity;
import com.vieoffine.standalone.db.StoryEntity;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Tạo file sách điện tử chuẩn EPUB 3.0 thuần Java 17 (không cần thư viện ngoài).
 */
public final class EpubGenerator {

    private EpubGenerator() {}

    public static byte[] generate(StoryEntity story, List<ChapterEntity> chapters) throws IOException {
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
            writeTextEntry(zos, "OEBPS/style.css", """
                    body { font-family: Georgia, serif; line-height: 1.7; margin: 1.2em; color: #1e293b; }
                    h1 { font-size: 1.4em; margin-bottom: 1em; border-bottom: 1px solid #cbd5e1; padding-bottom: 0.3em; }
                    p { text-indent: 1.4em; margin: 0.65em 0; text-align: justify; }
                    """);

            // 4. Chapters XHTML + Manifest + Spine + TOC
            StringBuilder manifest = new StringBuilder();
            StringBuilder spine = new StringBuilder();
            StringBuilder navItems = new StringBuilder();

            for (int i = 0; i < chapters.size(); i++) {
                ChapterEntity ch = chapters.get(i);
                String fileName = String.format("ch_%04d.xhtml", i + 1);
                String itemId = "ch" + (i + 1);

                manifest.append(String.format(
                        "    <item id=\"%s\" href=\"%s\" media-type=\"application/xhtml+xml\"/>\n",
                        itemId, fileName));
                spine.append(String.format("    <itemref idref=\"%s\"/>\n", itemId));
                navItems.append(String.format("      <li><a href=\"%s\">%s</a></li>\n",
                        fileName, escapeXml(ch.getTitle())));

                writeTextEntry(zos, "OEBPS/" + fileName, buildChapterXhtml(ch));
            }

            // 5. OEBPS/nav.xhtml
            String navXhtml = """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <!DOCTYPE html>
                    <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="vi">
                    <head>
                      <meta charset="UTF-8"/>
                      <title>Mục lục</title>
                      <link rel="stylesheet" type="text/css" href="style.css"/>
                    </head>
                    <body>
                      <nav epub:type="toc" id="toc">
                        <h1>Mục lục — %s</h1>
                        <ol>
                    %s    </ol>
                      </nav>
                    </body>
                    </html>
                    """.formatted(escapeXml(story.getTitle()), navItems);
            writeTextEntry(zos, "OEBPS/nav.xhtml", navXhtml);

            // 6. OEBPS/content.opf
            String modified = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
            String opf = """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
                      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                        <dc:identifier id="bookid">urn:uuid:vieoffine-%s</dc:identifier>
                        <dc:title>%s</dc:title>
                        <dc:creator>%s</dc:creator>
                        <dc:language>vi</dc:language>
                        <meta property="dcterms:modified">%s</meta>
                      </metadata>
                      <manifest>
                        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                        <item id="css" href="style.css" media-type="text/css"/>
                    %s  </manifest>
                      <spine>
                    %s  </spine>
                    </package>
                    """.formatted(
                    String.valueOf(story.getId()),
                    escapeXml(story.getTitle()),
                    escapeXml(story.getAuthor() == null ? "Chưa rõ" : story.getAuthor()),
                    modified,
                    manifest,
                    spine
            );
            writeTextEntry(zos, "OEBPS/content.opf", opf);
        }
        return baos.toByteArray();
    }

    private static String buildChapterXhtml(ChapterEntity ch) {
        StringBuilder body = new StringBuilder();
        for (String line : ch.getContent().split("\\r?\\n")) {
            String t = line.trim();
            if (!t.isEmpty()) {
                body.append("  <p>").append(escapeXml(t)).append("</p>\n");
            }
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
                  <h1>%s</h1>
                %s</body>
                </html>
                """.formatted(escapeXml(ch.getTitle()), escapeXml(ch.getTitle()), body);
    }

    private static void writeTextEntry(ZipOutputStream zos, String name, String content) throws IOException {
        zos.putNextEntry(new ZipEntry(name));
        zos.write(content.getBytes(StandardCharsets.UTF_8));
        zos.closeEntry();
    }

    private static String escapeXml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&apos;");
    }
}
