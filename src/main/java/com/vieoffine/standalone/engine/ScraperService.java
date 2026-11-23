package com.vieoffine.standalone.engine;

import org.jsoup.Connection;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.select.Elements;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class ScraperService {

    private static final Pattern READING_CONFIG_PATTERN = Pattern.compile(
            "encodedData\\s*:\\s*[\"']([^\"']+)[\"']"
    );

    @Value("${scraper.user-agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36}")
    private String userAgent;

    @Value("${scraper.timeout:15000}")
    private int timeoutMillis;

    public ScrapeResult scrape(String url, String customSelector, boolean autoDetectContainer) {
        if (url == null || url.trim().isEmpty()) {
            return ScrapeResult.failure(url, "URL không được để trống.");
        }

        String targetUrl = url.trim();
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
            targetUrl = "https://" + targetUrl;
        }

        try {
            Connection.Response response = Jsoup.connect(targetUrl)
                    .userAgent(userAgent)
                    .timeout(timeoutMillis)
                    .followRedirects(true)
                    .ignoreHttpErrors(true)
                    .header("Accept-Language", "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7")
                    .execute();

            int statusCode = response.statusCode();
            if (statusCode >= 400) {
                return ScrapeResult.failure(targetUrl, "Trang web phản hồi mã lỗi HTTP " + statusCode);
            }

            Document doc = response.parse();
            String domain = URI.create(targetUrl).getHost();
            String title = doc.title();

            Element targetContainer = null;
            String tagUsed = "body";

            if (customSelector != null && !customSelector.trim().isEmpty()) {
                Element selected = doc.selectFirst(customSelector.trim());
                if (selected != null) {
                    targetContainer = selected;
                    tagUsed = customSelector.trim();
                }
            }

            if (targetContainer == null && autoDetectContainer) {
                Elements autoDetect = doc.select(
                        "#chapter-reading-content, .reading-content, #reading-content, .lst_content, #lst_content, article, .entry-content, .post-content"
                );
                if (!autoDetect.isEmpty()) {
                    targetContainer = autoDetect.first();
                    tagUsed = targetContainer.id().isEmpty()
                            ? (targetContainer.className().isEmpty() ? targetContainer.tagName() : "." + targetContainer.className().split(" ")[0])
                            : "#" + targetContainer.id();
                }
            }

            String rawEncodedData = extractRawReadingConfig(doc);
            if (rawEncodedData != null && !rawEncodedData.isBlank()) {
                return new ScrapeResult(
                        true,
                        targetUrl,
                        title != null ? title.replace("Ngã Hữu Nhất Thân Bị Động Kỹ - ", "").trim() : "",
                        domain != null ? domain : "",
                        tagUsed,
                        statusCode,
                        0,
                        0,
                        "",
                        null,
                        rawEncodedData
                );
            }

            if (targetContainer == null) {
                targetContainer = doc.body();
                tagUsed = "body";
            }

            Element cleaned = targetContainer.clone();
            cleaned.select("script, style, noscript, svg, iframe, header, nav, footer, aside, .advertisement, .ad, .cookie-banner, .social-share").remove();

            StringBuilder structuredText = new StringBuilder();
            Elements blocks = cleaned.select("h1, h2, h3, h4, p, li, blockquote, pre");
            if (!blocks.isEmpty()) {
                for (Element block : blocks) {
                    String blockText = block.text().trim();
                    if (!blockText.isEmpty()) {
                        String tagName = block.tagName().toLowerCase();
                        if (tagName.startsWith("h")) {
                            structuredText.append("\n").append(blockText).append("\n\n");
                        } else if (tagName.equals("li")) {
                            structuredText.append("- ").append(blockText).append("\n");
                        } else {
                            structuredText.append(blockText).append("\n\n");
                        }
                    }
                }
            }

            String finalText = structuredText.length() > 0 ? structuredText.toString().trim() : cleaned.text();
            int charCount = finalText.length();
            int wordCount = finalText.isEmpty() ? 0 : finalText.split("\\s+").length;

            return new ScrapeResult(
                    true,
                    targetUrl,
                    title != null ? title.replace("Tam Quốc: Mở Đầu Hệ Thống Liền Chạy Trốn ", "").trim() : "",
                    domain != null ? domain : "",
                    tagUsed,
                    statusCode,
                    wordCount,
                    charCount,
                    finalText,
                    null,
                    ""
            );
        } catch (Exception e) {
            return ScrapeResult.failure(targetUrl, "Lỗi cào dữ liệu: " + e.getMessage());
        }
    }

    private String extractRawReadingConfig(Document doc) {
        Elements scripts = doc.select("script");
        for (Element s : scripts) {
            String content = s.data();
            if (content.isEmpty()) {
                content = s.html();
            }
            if (content.contains("readingChapterConfig") || content.contains("encodedData")) {
                Matcher m = READING_CONFIG_PATTERN.matcher(content);
                if (m.find()) {
                    return m.group(1).trim();
                }
            }
        }
        return null;
    }

    public record ScrapeResult(
            boolean success,
            String url,
            String title,
            String domain,
            String targetTagUsed,
            int statusCode,
            int wordCount,
            int charCount,
            String cleanText,
            String errorMessage,
            String rawEncodedData
    ) {
        public static ScrapeResult failure(String url, String error) {
            return new ScrapeResult(false, url, "", "", "", 0, 0, 0, "", error, "");
        }
    }
}
