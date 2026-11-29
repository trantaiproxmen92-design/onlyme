package com.vieoffine.standalone.auth;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

@Service
public class AuthService {

    public static final String SESSION_USER_KEY = "VIEOFFINE_AUTH_USER";

    private static final Logger log = LoggerFactory.getLogger(AuthService.class);

    public record AuthUser(
            String username,
            String displayName,
            String source,
            String loginTime
    ) {}

    public record AuthResult(
            boolean success,
            AuthUser user,
            String errorMessage
    ) {}

    private final boolean authEnabled;
    private final String internalUrl;
    private final String internetUrl;
    private final int timeoutSeconds;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public AuthService(
            @Value("${vieoffine.auth.enabled:false}") boolean authEnabled,
            @Value("${vieoffine.auth.internal-url:}") String internalUrl,
            @Value("${vieoffine.auth.internet-url:}") String internetUrl,
            @Value("${vieoffine.auth.timeout-seconds:8}") int timeoutSeconds,
            ObjectMapper objectMapper
    ) {
        this.authEnabled = authEnabled;
        this.internalUrl = internalUrl;
        this.internetUrl = internetUrl;
        this.timeoutSeconds = Math.max(3, timeoutSeconds);
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(this.timeoutSeconds))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
    }

    public boolean isAuthEnabled() {
        return authEnabled;
    }

    public AuthUser defaultLocalUser() {
        return new AuthUser("local", "Local Studio", "local", Instant.now().toString());
    }

    public AuthResult authenticate(String username, String password, String mode) {
        String cleanUser = username == null ? "" : username.trim();
        String cleanPass = password == null ? "" : password;
        if (cleanUser.isEmpty() || cleanPass.isEmpty()) {
            return new AuthResult(false, null, "Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.");
        }

        String normalizedMode = (mode == null || mode.isBlank()) ? "auto" : mode.trim().toLowerCase();

        if ("internal".equals(normalizedMode)) {
            AttemptResult r = callLoginEndpoint(internalUrl, "internal", cleanUser, cleanPass);
            return toAuthResult(r);
        }
        if ("internet".equals(normalizedMode)) {
            AttemptResult r = callLoginEndpoint(internetUrl, "internet", cleanUser, cleanPass);
            return toAuthResult(r);
        }

        // auto: ưu tiên gọi Internal trước, nếu không kết nối được mới chuyển sang Internet
        AttemptResult first = callLoginEndpoint(internalUrl, "internal", cleanUser, cleanPass);
        if (first.success || !first.networkOrServerFailure) {
            return toAuthResult(first);
        }
        log.warn("Internal login endpoint không khả dụng ({}), chuyển sang Internet endpoint.", first.errorMessage);
        AttemptResult second = callLoginEndpoint(internetUrl, "internet", cleanUser, cleanPass);
        if (second.success || !second.networkOrServerFailure) {
            return toAuthResult(second);
        }
        return new AuthResult(false, null,
                "Không thể kết nối máy chủ xác thực (Internal: " + first.errorMessage + " | Internet: " + second.errorMessage + ")");
    }

    private AuthResult toAuthResult(AttemptResult r) {
        if (r.success) {
            return new AuthResult(true, r.user, null);
        }
        return new AuthResult(false, null, r.errorMessage);
    }

    private record AttemptResult(boolean success, boolean networkOrServerFailure, AuthUser user, String errorMessage) {}

    private AttemptResult callLoginEndpoint(String url, String source, String username, String password) {
        try {
            Map<String, String> payload = new LinkedHashMap<>();
            payload.put("username", username);
            payload.put("password", password);
            String jsonBody = objectMapper.writeValueAsString(payload);

            HttpResponse<String> resp = sendPost(url, "application/json; charset=UTF-8", jsonBody);

            // Nếu API yêu cầu form-urlencoded (415 Unsupported Media Type), tự động thử lại dạng form
            if (resp.statusCode() == 415) {
                String formBody = "username=" + URLEncoder.encode(username, StandardCharsets.UTF_8)
                        + "&password=" + URLEncoder.encode(password, StandardCharsets.UTF_8);
                resp = sendPost(url, "application/x-www-form-urlencoded; charset=UTF-8", formBody);
            }

            int status = resp.statusCode();
            String body = resp.body() != null ? resp.body().trim() : "";

            if (status >= 200 && status < 300) {
                return evaluateSuccessResponse(body, username, source);
            }

            String errMsg = extractErrorMessage(body);
            if (status == 400 || status == 401 || status == 403) {
                return new AttemptResult(false, false, null,
                        errMsg != null ? errMsg : "Sai tên đăng nhập hoặc mật khẩu (HTTP " + status + ").");
            }
            return new AttemptResult(false, true, null,
                    errMsg != null ? errMsg : "Máy chủ xác thực trả về lỗi HTTP " + status);
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            return new AttemptResult(false, true, null, msg);
        }
    }

    private HttpResponse<String> sendPost(String url, String contentType, String body) throws Exception {
        HttpRequest req = HttpRequest.newBuilder()
                .uri(URI.create(url))
                .timeout(Duration.ofSeconds(timeoutSeconds))
                .header("Content-Type", contentType)
                .header("Accept", "application/json, text/plain, */*")
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                .build();
        return httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private AttemptResult evaluateSuccessResponse(String body, String username, String source) {
        if (body.isEmpty()) {
            return new AttemptResult(true, false, new AuthUser(username, username, source, Instant.now().toString()), null);
        }
        try {
            JsonNode root = objectMapper.readTree(body);
            if (root.isObject()) {
                if (root.has("success") && root.get("success").isBoolean() && !root.get("success").asBoolean()) {
                    String err = extractErrorMessage(body);
                    return new AttemptResult(false, false, null, err != null ? err : "Đăng nhập thất bại.");
                }
                if (root.has("status") && root.get("status").isTextual()) {
                    String st = root.get("status").asText().trim().toLowerCase();
                    if ("error".equals(st) || "fail".equals(st) || "failed".equals(st)) {
                        String err = extractErrorMessage(body);
                        return new AttemptResult(false, false, null, err != null ? err : "Đăng nhập thất bại.");
                    }
                }
                String displayName = extractDisplayName(root, username);
                return new AttemptResult(true, false, new AuthUser(username, displayName, source, Instant.now().toString()), null);
            }
        } catch (Exception ignored) {
            // Response không phải JSON nhưng HTTP 2xx -> coi như thành công
        }
        return new AttemptResult(true, false, new AuthUser(username, username, source, Instant.now().toString()), null);
    }

    private String extractDisplayName(JsonNode root, String fallback) {
        String[] keys = {"fullName", "fullname", "displayName", "hoTen", "name", "username"};
        for (String k : keys) {
            if (root.has(k) && root.get(k).isTextual() && !root.get(k).asText().isBlank()) {
                return root.get(k).asText().trim();
            }
        }
        for (String nested : new String[]{"user", "data", "account"}) {
            if (root.has(nested) && root.get(nested).isObject()) {
                JsonNode obj = root.get(nested);
                for (String k : keys) {
                    if (obj.has(k) && obj.get(k).isTextual() && !obj.get(k).asText().isBlank()) {
                        return obj.get(k).asText().trim();
                    }
                }
            }
        }
        return fallback;
    }

    private String extractErrorMessage(String body) {
        if (body == null || body.isBlank()) return null;
        try {
            JsonNode root = objectMapper.readTree(body);
            if (root.isObject()) {
                for (String k : new String[]{"message", "error", "msg", "detail", "errorMessage"}) {
                    if (root.has(k) && root.get(k).isTextual() && !root.get(k).asText().isBlank()) {
                        return root.get(k).asText().trim();
                    }
                }
            }
        } catch (Exception ignored) {}
        return body.length() <= 160 ? body : null;
    }

    public String getInternalUrl() {
        return internalUrl;
    }

    public String getInternetUrl() {
        return internetUrl;
    }
}
