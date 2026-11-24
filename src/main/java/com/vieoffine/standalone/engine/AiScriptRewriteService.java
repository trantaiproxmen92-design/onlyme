package com.vieoffine.standalone.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Dịch vụ gọi AI (Gemini / OpenAI-compatible: OpenAI, DeepSeek, Groq, OpenRouter / Ollama Local)
 * để biên tập, chuyển ngữ & viết lại kịch bản phụ đề .SRT theo phong cách Tiên hiệp / Xuyên không / Kiếm hiệp...
 */
@Service
public class AiScriptRewriteService {

    public record RewriteRequest(
            String provider,
            String apiKey,
            String baseUrl,
            String model,
            String systemPrompt,
            String userPrompt,
            Double temperature
    ) {}

    public record RewriteResult(
            String content,
            String cleanSrt,
            String providerUsed,
            String modelUsed,
            long elapsedMs
    ) {}

    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    @Value("${vieoffine.ai.provider:gemini}")
    private String defaultProvider;

    @Value("${vieoffine.ai.api-key:}")
    private String defaultApiKey;

    @Value("${vieoffine.ai.base-url:}")
    private String defaultBaseUrl;

    @Value("${vieoffine.ai.model:}")
    private String defaultModel;

    public AiScriptRewriteService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(15))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
    }

    public Map<String, Object> status() {
        return Map.of(
                "defaultProvider", defaultProvider != null ? defaultProvider : "gemini",
                "hasServerApiKey", defaultApiKey != null && !defaultApiKey.isBlank(),
                "defaultModel", defaultModel != null ? defaultModel : ""
        );
    }

    public RewriteResult rewrite(RewriteRequest req) throws Exception {
        if (req == null || req.userPrompt() == null || req.userPrompt().isBlank()) {
            throw new IllegalArgumentException("Nội dung lệnh Prompt gửi AI đang trống.");
        }

        long t0 = System.currentTimeMillis();
        String provider = (req.provider() != null && !req.provider().isBlank())
                ? req.provider().trim().toLowerCase(Locale.ROOT)
                : (defaultProvider != null && !defaultProvider.isBlank() ? defaultProvider.trim().toLowerCase(Locale.ROOT) : "gemini");

        String apiKey = (req.apiKey() != null && !req.apiKey().isBlank())
                ? req.apiKey().trim()
                : (defaultApiKey != null ? defaultApiKey.trim() : "");

        double temp = req.temperature() != null ? Math.max(0.0, Math.min(1.5, req.temperature())) : 0.7;
        String sys = req.systemPrompt() != null ? req.systemPrompt().trim() : "";
        String usr = req.userPrompt().trim();

        String rawReply;
        String usedModel;

        if ("gemini".equals(provider)) {
            if (apiKey.isEmpty()) {
                throw new IllegalArgumentException("Vui lòng nhập Gemini API Key (hoặc cấu hình AI_API_KEY trong .env, hoặc dùng nút Sao chép Prompt để dán vào Gemini/ChatGPT miễn phí).");
            }
            usedModel = (req.model() != null && !req.model().isBlank()) ? req.model().trim()
                    : ((defaultModel != null && !defaultModel.isBlank()) ? defaultModel.trim() : "gemini-2.5-flash");
            rawReply = callGemini(apiKey, usedModel, sys, usr, temp);
        } else if ("ollama".equals(provider)) {
            String base = (req.baseUrl() != null && !req.baseUrl().isBlank()) ? req.baseUrl().trim()
                    : ((defaultBaseUrl != null && !defaultBaseUrl.isBlank()) ? defaultBaseUrl.trim() : "http://127.0.0.1:11434");
            usedModel = (req.model() != null && !req.model().isBlank()) ? req.model().trim()
                    : ((defaultModel != null && !defaultModel.isBlank()) ? defaultModel.trim() : "qwen2.5:7b");
            rawReply = callOllama(base, usedModel, sys, usr, temp);
        } else {
            // OpenAI-compatible: openai, deepseek, groq, openrouter, custom
            String base = resolveOpenAiBaseUrl(provider, req.baseUrl());
            validateExternalBaseUrl(base);
            if (apiKey.isEmpty()) {
                throw new IllegalArgumentException("Vui lòng nhập API Key cho " + provider + " (hoặc chuyển sang Ollama nội bộ / Sao chép Prompt).");
            }
            usedModel = (req.model() != null && !req.model().isBlank()) ? req.model().trim()
                    : defaultOpenAiModel(provider);
            rawReply = callOpenAiCompatible(base, apiKey, usedModel, sys, usr, temp);
        }

        String cleanedSrt = extractCleanSrt(rawReply);
        return new RewriteResult(rawReply, cleanedSrt, provider, usedModel, System.currentTimeMillis() - t0);
    }

    private String callGemini(String apiKey, String model, String sys, String usr, double temp) throws Exception {
        String safeModel = model.replaceAll("[^a-zA-Z0-9._\\-]", "");
        String url = "https://generativelanguage.googleapis.com/v1beta/models/" + safeModel + ":generateContent?key=" + apiKey;

        Map<String, Object> body = new LinkedHashMap<>();
        if (!sys.isEmpty()) {
            body.put("systemInstruction", Map.of("parts", List.of(Map.of("text", sys))));
        }
        body.put("contents", List.of(Map.of("role", "user", "parts", List.of(Map.of("text", usr)))));
        body.put("generationConfig", Map.of("temperature", temp));

        HttpRequest httpReq = HttpRequest.newBuilder()
                .uri(URI.create(url))
                .timeout(Duration.ofSeconds(120))
                .header("Content-Type", "application/json; charset=UTF-8")
                .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body), StandardCharsets.UTF_8))
                .build();

        HttpResponse<String> resp = httpClient.send(httpReq, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        JsonNode root = objectMapper.readTree(resp.body());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            String errMsg = root.path("error").path("message").asText(resp.body());
            throw new IllegalArgumentException("Gemini API lỗi (HTTP " + resp.statusCode() + "): " + errMsg);
        }
        StringBuilder sb = new StringBuilder();
        JsonNode parts = root.path("candidates").path(0).path("content").path("parts");
        if (parts.isArray()) {
            for (JsonNode p : parts) {
                if (p.has("text")) sb.append(p.get("text").asText(""));
            }
        }
        if (sb.isEmpty()) {
            throw new IllegalArgumentException("Gemini không trả về nội dung văn bản.");
        }
        return sb.toString().trim();
    }

    private String callOpenAiCompatible(String baseUrl, String apiKey, String model, String sys, String usr, double temp) throws Exception {
        String cleanBase = baseUrl.replaceAll("/+$", "");
        String endpoint = cleanBase.endsWith("/chat/completions") ? cleanBase : (cleanBase + "/chat/completions");

        List<Map<String, String>> messages = sys.isEmpty()
                ? List.of(Map.of("role", "user", "content", usr))
                : List.of(Map.of("role", "system", "content", sys), Map.of("role", "user", "content", usr));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("messages", messages);
        body.put("temperature", temp);

        HttpRequest httpReq = HttpRequest.newBuilder()
                .uri(URI.create(endpoint))
                .timeout(Duration.ofSeconds(120))
                .header("Content-Type", "application/json; charset=UTF-8")
                .header("Authorization", "Bearer " + apiKey)
                .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body), StandardCharsets.UTF_8))
                .build();

        HttpResponse<String> resp = httpClient.send(httpReq, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        JsonNode root = objectMapper.readTree(resp.body());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            String errMsg = root.path("error").path("message").asText(resp.body());
            throw new IllegalArgumentException("AI API lỗi (HTTP " + resp.statusCode() + "): " + errMsg);
        }
        String text = root.path("choices").path(0).path("message").path("content").asText("").trim();
        if (text.isEmpty()) {
            throw new IllegalArgumentException("AI API không trả về nội dung.");
        }
        return text;
    }

    private String callOllama(String baseUrl, String model, String sys, String usr, double temp) throws Exception {
        URI uri = URI.create(baseUrl.replaceAll("/+$", "") + "/api/chat");
        String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
        if (!host.equals("localhost") && !host.equals("127.0.0.1")) {
            throw new IllegalArgumentException("Chế độ Ollama chỉ cho phép kết nối tới localhost / 127.0.0.1.");
        }

        List<Map<String, String>> messages = sys.isEmpty()
                ? List.of(Map.of("role", "user", "content", usr))
                : List.of(Map.of("role", "system", "content", sys), Map.of("role", "user", "content", usr));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("messages", messages);
        body.put("stream", false);
        body.put("options", Map.of("temperature", temp));

        HttpRequest httpReq = HttpRequest.newBuilder()
                .uri(uri)
                .timeout(Duration.ofSeconds(180))
                .header("Content-Type", "application/json; charset=UTF-8")
                .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body), StandardCharsets.UTF_8))
                .build();

        HttpResponse<String> resp = httpClient.send(httpReq, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            throw new IllegalArgumentException("Ollama lỗi (HTTP " + resp.statusCode() + "): " + resp.body());
        }
        JsonNode root = objectMapper.readTree(resp.body());
        String text = root.path("message").path("content").asText("").trim();
        if (text.isEmpty()) {
            throw new IllegalArgumentException("Ollama không trả về nội dung.");
        }
        return text;
    }

    private String resolveOpenAiBaseUrl(String provider, String reqBase) {
        if (reqBase != null && !reqBase.isBlank()) return reqBase.trim();
        if (defaultBaseUrl != null && !defaultBaseUrl.isBlank()) return defaultBaseUrl.trim();
        return switch (provider) {
            case "deepseek" -> "https://api.deepseek.com/v1";
            case "groq" -> "https://api.groq.com/openai/v1";
            case "openrouter" -> "https://openrouter.ai/api/v1";
            default -> "https://api.openai.com/v1";
        };
    }

    private String defaultOpenAiModel(String provider) {
        if (defaultModel != null && !defaultModel.isBlank()) return defaultModel.trim();
        return switch (provider) {
            case "deepseek" -> "deepseek-chat";
            case "groq" -> "llama-3.3-70b-versatile";
            case "openrouter" -> "google/gemini-2.5-flash";
            default -> "gpt-4o-mini";
        };
    }

    private static void validateExternalBaseUrl(String baseUrl) {
        URI uri;
        try {
            uri = URI.create(baseUrl);
        } catch (Exception e) {
            throw new IllegalArgumentException("Base URL AI không hợp lệ: " + baseUrl);
        }
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        if (!scheme.equals("https") && !scheme.equals("http")) {
            throw new IllegalArgumentException("Base URL AI phải dùng https:// hoặc http://.");
        }
        try {
            InetAddress[] addrs = InetAddress.getAllByName(uri.getHost());
            for (InetAddress a : addrs) {
                if (a.isAnyLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress() || a.isSiteLocalAddress()) {
                    throw new IllegalArgumentException("Base URL AI ngoài không được trỏ vào mạng nội bộ (dùng chế độ Ollama cho localhost).");
                }
            }
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Không phân giải được máy chủ AI: " + uri.getHost());
        }
    }

    public static String extractCleanSrt(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        // Bóc nội dung bên trong ```srt ... ``` hoặc ``` ... ``` nếu AI bọc code block
        int fenceStart = s.indexOf("```");
        if (fenceStart >= 0) {
            int firstNewline = s.indexOf('\n', fenceStart);
            int fenceEnd = s.lastIndexOf("```");
            if (firstNewline > fenceStart && fenceEnd > firstNewline) {
                String inside = s.substring(firstNewline + 1, fenceEnd).trim();
                if (inside.contains("-->")) {
                    return inside;
                }
            }
        }
        return s;
    }
}
