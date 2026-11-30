package com.vieoffine.standalone.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Tải video phục vụ lồng tiếng từ URL:
 * 1) Tự động phát hiện tools/yt-dlp.exe (qua ModelPathResolver + PATH).
 *    - Nếu có thêm tools/ffmpeg.exe (hoặc ffmpeg trong PATH): tự ghép HD MP4 có sẵn tiếng.
 *    - Nếu KHÔNG có ffmpeg (chỉ có yt-dlp.exe): thử tải luồng đơn trước; nếu trang tách rời hình & tiếng
 *      (như YouTube DASH), tự tải đồng thời MP4 hình + WebM/M4A tiếng trong 1 lượt để trình duyệt xử lý trọn vẹn!
 * 2) Pure Java 17 fallback khi chưa có yt-dlp: link trực tiếp (.mp4/.webm/.mov), TikTok HD, og:video.
 */
@Service
public class VideoLinkFetcherService {

    private static final long MAX_VIDEO_BYTES = 260L * 1024L * 1024L; // 260 MB
    private static final int MAX_HTML_BYTES = 2 * 1024 * 1024;        // 2 MB
    private static final long AUDIO_CACHE_TTL_MS = 5 * 60 * 1000L;    // 5 phút
    private static final boolean IS_WINDOWS =
            System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");
    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static final Pattern JSON_MP4_PATTERN = Pattern.compile(
            "(https?:\\\\?/\\\\?/[^\"'\\s<>]+?\\.(?:mp4|webm|mov)(?:\\?[^\"'\\s<>]*)?)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CONTENT_URL_PATTERN = Pattern.compile(
            "\"(?:contentUrl|playAddr|play_addr|video_url|download_url|hd_src|sd_src)\"\\s*:\\s*\"(https?:[^\"]+)\"",
            Pattern.CASE_INSENSITIVE
    );

    public record FetchedVideo(
            byte[] bytes,
            String contentType,
            String fileName,
            String title,
            String resolver,
            String audioToken,
            String separateAudioMime
    ) {}

    public record CachedAudio(byte[] bytes, String contentType, long createdAtMs) {}

    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final Map<String, CachedAudio> separateAudioCache = new ConcurrentHashMap<>();

    public VideoLinkFetcherService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(15))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
    }

    public boolean isYtDlpAvailable() {
        return findYtDlpBinary().isPresent();
    }

    public boolean hasCookiesFile() {
        return findCookiesFile().isPresent();
    }

    public Path saveCookiesFile(byte[] bytes) throws Exception {
        if (bytes == null || bytes.length == 0) {
            throw new IllegalArgumentException("File cookies.txt đang trống.");
        }
        if (bytes.length > 5 * 1024 * 1024) {
            throw new IllegalArgumentException("File cookies.txt vượt quá 5 MB.");
        }
        Path baseDir = Path.of("").toAbsolutePath().normalize();
        Optional<String> ytBin = findYtDlpBinary();
        if (ytBin.isPresent() && (ytBin.get().contains("/") || ytBin.get().contains("\\"))) {
            Path ytPath = Path.of(ytBin.get()).toAbsolutePath().normalize();
            if (ytPath.startsWith(baseDir)) {
                Path parent = ytPath.getParent();
                if (parent != null) {
                    Path target = parent.resolve("cookies.txt");
                    Files.createDirectories(parent);
                    Files.write(target, bytes);
                    return target;
                }
            }
        }
        Path toolsDir = baseDir.resolve("tools");
        Files.createDirectories(toolsDir);
        Path target = toolsDir.resolve("cookies.txt");
        Files.write(target, bytes);
        return target;
    }

    private Optional<Path> findCookiesFile() {
        String[] rels = {"tools/cookies.txt", "cookies.txt"};
        for (String r : rels) {
            Path p = ModelPathResolver.resolveFile(null, null, r);
            if (p != null && Files.isRegularFile(p)) {
                return Optional.of(p.toAbsolutePath().normalize());
            }
        }
        return Optional.empty();
    }

    public Optional<CachedAudio> consumeCachedAudio(String token) {
        purgeExpiredAudioCache();
        if (token == null || token.isBlank()) return Optional.empty();
        return Optional.ofNullable(separateAudioCache.remove(token));
    }

    private void purgeExpiredAudioCache() {
        long now = System.currentTimeMillis();
        separateAudioCache.entrySet().removeIf(e -> now - e.getValue().createdAtMs() > AUDIO_CACHE_TTL_MS);
    }

    private static final Pattern BILIBILI_LOCALE_VIDEO_PATTERN = Pattern.compile(
            "^(https?://(?:www\\.|m\\.)?bilibili\\.com)/[a-z]{2}(?:-[a-z]{2,4})?/(video/.*)$",
            Pattern.CASE_INSENSITIVE
    );

    static String normalizeVideoUrl(String url) {
        if (url == null) return "";
        String u = url.trim();
        Matcher m = BILIBILI_LOCALE_VIDEO_PATTERN.matcher(u);
        if (m.matches()) {
            return m.group(1) + "/" + m.group(2);
        }
        return u;
    }

    public FetchedVideo fetchVideo(String rawUrl) throws Exception {
        return fetchVideo(rawUrl, "auto");
    }

    public FetchedVideo fetchVideo(String rawUrl, String cookieMode) throws Exception {
        purgeExpiredAudioCache();
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new IllegalArgumentException("Vui lòng nhập đường dẫn (URL) video.");
        }
        String cleanUrl = normalizeVideoUrl(rawUrl.trim());
        if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
            cleanUrl = "https://" + cleanUrl;
        }

        URI uri;
        try {
            uri = URI.create(cleanUrl);
        } catch (Exception e) {
            throw new IllegalArgumentException("URL không hợp lệ: " + rawUrl);
        }
        validatePublicUri(uri);

        String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";

        // 1. Ưu tiên yt-dlp nếu có sẵn trong tools/yt-dlp.exe hoặc PATH
        Optional<String> ytDlpCmd = findYtDlpBinary();
        Exception ytDlpError = null;
        if (ytDlpCmd.isPresent() && !hasVideoExtension(uri.getPath())) {
            try {
                return fetchWithYtDlp(ytDlpCmd.get(), cleanUrl, cookieMode);
            } catch (Exception ex) {
                ytDlpError = ex;
            }
        }

        // 2. Hỗ trợ TikTok HD qua public API
        if (host.contains("tiktok.com")) {
            Optional<FetchedVideo> tikVideo = tryFetchTikTok(cleanUrl);
            if (tikVideo.isPresent()) {
                return tikVideo.get();
            }
        }

        // Nếu yt-dlp đã chạy trên YouTube/Bilibili/Facebook mà lỗi -> trả đúng nguyên nhân thực tế từ yt-dlp!
        if (ytDlpError != null && (host.contains("youtube.com") || host.contains("youtu.be")
                || host.contains("bilibili.com") || host.contains("bilibili.tv")
                || host.contains("facebook.com") || host.contains("fb.watch"))) {
            throw new IllegalArgumentException(ytDlpError.getMessage());
        }

        // 3. Tải trực tiếp hoặc phân tích HTML trang đích bằng Pure Java 17
        HttpRequest req = HttpRequest.newBuilder()
                .uri(uri)
                .timeout(Duration.ofSeconds(45))
                .header("User-Agent", USER_AGENT)
                .header("Accept", "video/*,application/octet-stream;q=0.9,text/html;q=0.8,*/*;q=0.7")
                .GET()
                .build();

        HttpResponse<InputStream> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofInputStream());
        int status = resp.statusCode();
        if (status < 200 || status >= 300) {
            throw new IllegalArgumentException("Máy chủ trả về mã lỗi HTTP " + status + " khi truy cập link.");
        }

        String ct = resp.headers().firstValue("content-type").orElse("").toLowerCase(Locale.ROOT);
        boolean looksDirectVideo = ct.startsWith("video/")
                || (ct.contains("octet-stream") && hasVideoExtension(uri.getPath()))
                || (!ct.contains("text/html") && !ct.contains("application/json") && hasVideoExtension(uri.getPath()));

        if (looksDirectVideo) {
            try (InputStream in = resp.body()) {
                byte[] videoBytes = readBounded(in, MAX_VIDEO_BYTES);
                String mime = ct.startsWith("video/") ? ct.split(";")[0].trim() : guessMimeFromPath(uri.getPath());
                String name = deriveFileName(uri, null, mime);
                return new FetchedVideo(videoBytes, mime, name, name, "Direct HTTP", null, null);
            }
        }

        String html;
        try (InputStream in = resp.body()) {
            byte[] htmlBytes = readBounded(in, MAX_HTML_BYTES);
            html = new String(htmlBytes, StandardCharsets.UTF_8);
        }

        Document doc = Jsoup.parse(html, cleanUrl);
        String pageTitle = doc.title() != null ? doc.title().trim() : "";
        String extractedMediaUrl = extractMediaUrlFromDocument(doc, html);

        if (extractedMediaUrl == null || extractedMediaUrl.isBlank()) {
            if (ytDlpError != null) {
                throw new IllegalArgumentException(ytDlpError.getMessage());
            }
            if (host.contains("youtube.com") || host.contains("youtu.be")) {
                throw new IllegalArgumentException(IS_WINDOWS
                        ? "Chưa tìm thấy 'tools/yt-dlp.exe'. Hãy đặt file yt-dlp.exe vào thư mục tools/ cạnh dự án để tải thẳng link YouTube."
                        : "Chưa tìm thấy 'yt-dlp'. Hãy cài đặt yt-dlp (hoặc đặt binary Linux vào tools/yt-dlp) để tải thẳng link YouTube.");
            }
            throw new IllegalArgumentException(
                    "Không tìm thấy luồng video trực tiếp (.mp4/.webm) trên trang này.");
        }

        URI mediaUri = URI.create(extractedMediaUrl);
        validatePublicUri(mediaUri);
        String referer = uri.getScheme() + "://" + uri.getAuthority() + "/";
        byte[] mediaBytes = downloadBinaryMedia(mediaUri, referer);
        String mime = guessMimeFromPath(mediaUri.getPath());
        String fileName = deriveFileName(mediaUri, pageTitle, mime);
        return new FetchedVideo(mediaBytes, mime, fileName, pageTitle.isEmpty() ? fileName : pageTitle, "HTML Media Extractor", null, null);
    }

    private Optional<FetchedVideo> tryFetchTikTok(String pageUrl) {
        try {
            String apiUrl = "https://www.tikwm.com/api/?url=" + URLEncoder.encode(pageUrl, StandardCharsets.UTF_8) + "&hd=1";
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(apiUrl))
                    .timeout(Duration.ofSeconds(20))
                    .header("User-Agent", USER_AGENT)
                    .GET()
                    .build();
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (resp.statusCode() != 200) return Optional.empty();
            JsonNode root = objectMapper.readTree(resp.body());
            if (root.path("code").asInt(-1) != 0) return Optional.empty();
            JsonNode data = root.path("data");
            String playUrl = data.path("hdplay").asText("");
            if (playUrl.isBlank()) playUrl = data.path("play").asText("");
            if (playUrl.isBlank()) return Optional.empty();
            if (playUrl.startsWith("/")) playUrl = "https://www.tikwm.com" + playUrl;

            URI mediaUri = URI.create(playUrl);
            validatePublicUri(mediaUri);
            byte[] bytes = downloadBinaryMedia(mediaUri, "https://www.tikwm.com/");
            String title = data.path("title").asText("tiktok_video").trim();
            String safeName = sanitizeFileName(title.isEmpty() ? "tiktok_video" : title) + ".mp4";
            return Optional.of(new FetchedVideo(bytes, "video/mp4", safeName, title, "TikTok HD Extractor", null, null));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    private Optional<String> findYtDlpBinary() {
        return resolveBinary(
                new String[]{"tools/yt-dlp.exe", "tools/yt-dlp", "yt-dlp.exe", "yt-dlp"},
                new String[]{"tools/yt-dlp", "yt-dlp"},
                new String[]{"/usr/local/bin/yt-dlp", "/usr/bin/yt-dlp"},
                "yt-dlp",
                "--version"
        );
    }

    private Optional<String> findFfmpegBinary() {
        return resolveBinary(
                new String[]{"tools/ffmpeg.exe", "tools/ffmpeg", "ffmpeg.exe"},
                new String[]{"tools/ffmpeg", "ffmpeg"},
                new String[]{"/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"},
                "ffmpeg",
                "-version"
        );
    }

    private Optional<String> resolveBinary(
            String[] windowsRelPaths,
            String[] unixRelPaths,
            String[] unixAbsFallbacks,
            String pathCommand,
            String versionArg
    ) {
        String[] relPaths = IS_WINDOWS ? windowsRelPaths : unixRelPaths;
        for (String rel : relPaths) {
            Path resolved = ModelPathResolver.resolveFile(null, null, rel);
            if (resolved != null && Files.isRegularFile(resolved)) {
                if (!IS_WINDOWS && !Files.isExecutable(resolved)) {
                    resolved.toFile().setExecutable(true);
                }
                if (IS_WINDOWS || Files.isExecutable(resolved)) {
                    return Optional.of(resolved.toAbsolutePath().toString());
                }
            }
        }
        try {
            Process p = new ProcessBuilder(pathCommand, versionArg).redirectErrorStream(true).start();
            if (p.waitFor(3, TimeUnit.SECONDS) && p.exitValue() == 0) {
                return Optional.of(pathCommand);
            }
        } catch (Exception ignored) {
        }
        if (!IS_WINDOWS) {
            for (String abs : unixAbsFallbacks) {
                Path p = Path.of(abs);
                if (Files.isRegularFile(p) && Files.isExecutable(p)) {
                    return Optional.of(abs);
                }
            }
        }
        return Optional.empty();
    }

    private static final List<String> ALLOWED_BROWSERS = List.of(
            "firefox", "edge", "chrome", "brave", "chromium", "opera", "vivaldi"
    );

    private List<String> buildCookieArgs(String cookieMode) {
        String mode = cookieMode != null ? cookieMode.trim().toLowerCase(Locale.ROOT) : "auto";
        if ("none".equals(mode)) {
            return List.of();
        }
        if (ALLOWED_BROWSERS.contains(mode)) {
            return List.of("--cookies-from-browser", mode);
        }
        Optional<Path> cookiesTxt = findCookiesFile();
        if (cookiesTxt.isPresent()) {
            return List.of("--cookies", cookiesTxt.get().toString());
        }
        if ("cookies_file".equals(mode)) {
            throw new IllegalArgumentException("Chưa có file tools/cookies.txt. Hãy bấm nút '🍪 Nạp cookies.txt' bên dưới ô nhập Link trước.");
        }
        return List.of();
    }

    private FetchedVideo fetchWithYtDlp(String ytDlpBin, String url, String cookieMode) throws Exception {
        Optional<String> ffmpegBin = findFfmpegBinary();
        List<String> cookieArgs = buildCookieArgs(cookieMode);
        Path tempDir = Files.createTempDirectory("vieoffine_ytdlp_");
        try {
            // TRƯỜNG HỢP A: Có sẵn ffmpeg -> tải HD 1080p và tự gộp thành 1 file .mp4 hoàn chỉnh
            if (ffmpegBin.isPresent()) {
                List<String> cmd = new ArrayList<>(List.of(
                        ytDlpBin,
                        "--no-playlist",
                        "--playlist-items", "1",
                        "--no-warnings",
                        "--print", "title",
                        "--no-simulate"
                ));
                cmd.addAll(cookieArgs);
                cmd.addAll(List.of(
                        "-f", "bestvideo[ext=mp4][height<=1080][vcodec^=avc1]+bestaudio[ext=m4a]/best[ext=mp4]/best",
                        "--merge-output-format", "mp4",
                        "-o", tempDir.resolve("merged.%(ext)s").toAbsolutePath().toString()
                ));
                if (!"ffmpeg".equals(ffmpegBin.get())) {
                    cmd.add("--ffmpeg-location");
                    cmd.add(ffmpegBin.get());
                }
                cmd.add(url);
                YtRunResult r = runYtDlpProcess(cmd);
                if (r.exitCode == 0) {
                    Optional<Path> merged = findFirstRegularFile(tempDir);
                    if (merged.isPresent()) {
                        return buildSingleFileResult(merged.get(), r.title, "yt-dlp + ffmpeg HD");
                    }
                }
            }

            // TRƯỜNG HỢP B1: Không có ffmpeg -> thử tải luồng đơn gộp sẵn (TikTok, Facebook, Bilibili, Vimeo...)
            clearDirectoryFiles(tempDir);
            List<String> singleCmd = new ArrayList<>(List.of(
                    ytDlpBin,
                    "--no-playlist",
                    "--playlist-items", "1",
                    "--no-warnings",
                    "--print", "title",
                    "--no-simulate"
            ));
            singleCmd.addAll(cookieArgs);
            singleCmd.addAll(List.of(
                    "-f", "b[ext=mp4][height<=1080]/b[ext=webm][height<=1080]/b",
                    "-o", tempDir.resolve("single.%(ext)s").toAbsolutePath().toString(),
                    url
            ));
            YtRunResult rSingle = runYtDlpProcess(singleCmd);
            if (rSingle.exitCode == 0) {
                Optional<Path> singleFile = findFirstRegularFile(tempDir);
                if (singleFile.isPresent()) {
                    return buildSingleFileResult(singleFile.get(), rSingle.title, "yt-dlp");
                }
            }

            // TRƯỜNG HỢP B2: YouTube/Bilibili DASH tách riêng hình & tiếng và máy chưa cài ffmpeg ->
            // tải đồng thời cả 2 luồng (MP4 H.264 720p + WebM/M4A Audio) trong 1 lần gọi duy nhất!
            clearDirectoryFiles(tempDir);
            List<String> dualCmd = new ArrayList<>(List.of(
                    ytDlpBin,
                    "--no-playlist",
                    "--playlist-items", "1",
                    "--no-warnings",
                    "--print", "title",
                    "--no-simulate"
            ));
            dualCmd.addAll(cookieArgs);
            dualCmd.addAll(List.of(
                    "-f", "bestvideo[ext=mp4][height<=720][vcodec^=avc1]/bestvideo[ext=mp4][height<=720]/bestvideo,bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio",
                    "-o", tempDir.resolve("dash.f%(format_id)s.%(ext)s").toAbsolutePath().toString(),
                    url
            ));
            YtRunResult rDual = runYtDlpProcess(dualCmd);
            if (rDual.exitCode != 0) {
                throw new IllegalArgumentException(formatFriendlyYtDlpError(rDual.output));
            }

            List<Path> files;
            try (var s = Files.list(tempDir)) {
                files = s.filter(Files::isRegularFile)
                        .sorted(Comparator.comparingLong(p -> {
                            try { return -Files.size(p); } catch (Exception e) { return 0L; }
                        }))
                        .toList();
            }
            if (files.isEmpty()) {
                throw new IllegalArgumentException("yt-dlp không tạo được file video sau khi tải.");
            }
            if (files.size() == 1) {
                return buildSingleFileResult(files.get(0), rDual.title, "yt-dlp");
            }

            Path videoPath = null;
            Path audioPath = null;
            for (Path p : files) {
                String n = p.getFileName().toString().toLowerCase(Locale.ROOT);
                if (videoPath == null && (n.endsWith(".mp4") || n.endsWith(".mov"))) {
                    videoPath = p;
                } else if (audioPath == null && (n.endsWith(".webm") || n.endsWith(".m4a") || n.endsWith(".mp3") || n.endsWith(".opus") || n.endsWith(".ogg"))) {
                    audioPath = p;
                }
            }
            if (videoPath == null) videoPath = files.get(0);
            if (audioPath == null) {
                for (Path p : files) {
                    if (!p.equals(videoPath)) { audioPath = p; break; }
                }
            }

            long vSize = Files.size(videoPath);
            if (vSize > MAX_VIDEO_BYTES) {
                throw new IllegalArgumentException("Luồng hình ảnh vượt quá giới hạn 260 MB.");
            }
            byte[] videoBytes = Files.readAllBytes(videoPath);
            String videoMime = guessMimeFromPath(videoPath.getFileName().toString());
            String cleanTitle = (rDual.title != null && !rDual.title.isBlank()) ? rDual.title : "youtube_video";
            String outName = sanitizeFileName(cleanTitle) + (videoMime.contains("webm") ? ".webm" : ".mp4");

            String audioToken = null;
            String audioMime = null;
            if (audioPath != null && Files.isRegularFile(audioPath)) {
                long aSize = Files.size(audioPath);
                if (aSize > 0 && aSize <= MAX_VIDEO_BYTES) {
                    byte[] audioBytes = Files.readAllBytes(audioPath);
                    audioMime = guessAudioMimeFromPath(audioPath.getFileName().toString());
                    audioToken = UUID.randomUUID().toString();
                    separateAudioCache.put(audioToken, new CachedAudio(audioBytes, audioMime, System.currentTimeMillis()));
                }
            }
            return new FetchedVideo(videoBytes, videoMime, outName, cleanTitle, "yt-dlp (YouTube HD)", audioToken, audioMime);
        } finally {
            clearDirectoryFiles(tempDir);
            try { Files.deleteIfExists(tempDir); } catch (Exception ignored) {}
        }
    }

    private record YtRunResult(int exitCode, String title, String output) {}

    private YtRunResult runYtDlpProcess(List<String> cmd) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(cmd);
        pb.redirectErrorStream(true);
        Process proc = pb.start();
        String rawOut;
        try (InputStream in = proc.getInputStream()) {
            rawOut = new String(readBounded(in, 512 * 1024), StandardCharsets.UTF_8);
        }
        boolean finished = proc.waitFor(180, TimeUnit.SECONDS);
        if (!finished) {
            proc.destroyForcibly();
            throw new IllegalArgumentException("Quá thời gian tải video từ link (180 giây).");
        }
        String title = "";
        for (String line : rawOut.split("\\r?\\n")) {
            String t = line.trim();
            if (!t.isEmpty() && !t.startsWith("[") && !t.startsWith("WARNING:") && !t.startsWith("ERROR:")) {
                title = t;
                break;
            }
        }
        return new YtRunResult(proc.exitValue(), title, rawOut);
    }

    private FetchedVideo buildSingleFileResult(Path file, String printedTitle, String resolver) throws Exception {
        long size = Files.size(file);
        if (size > MAX_VIDEO_BYTES) {
            throw new IllegalArgumentException("Video vượt quá giới hạn 260 MB.");
        }
        byte[] bytes = Files.readAllBytes(file);
        String origName = file.getFileName().toString();
        String mime = guessMimeFromPath(origName);
        String ext = origName.contains(".") ? origName.substring(origName.lastIndexOf('.')) : ".mp4";
        String title = (printedTitle != null && !printedTitle.isBlank()) ? printedTitle : origName;
        String safeFile = sanitizeFileName(title) + ext;
        return new FetchedVideo(bytes, mime, safeFile, title, resolver, null, null);
    }

    private static Optional<Path> findFirstRegularFile(Path dir) throws Exception {
        try (var s = Files.list(dir)) {
            return s.filter(Files::isRegularFile).findFirst();
        }
    }

    private static void clearDirectoryFiles(Path dir) {
        try (var s = Files.list(dir)) {
            s.forEach(p -> { try { Files.deleteIfExists(p); } catch (Exception ignored) {} });
        } catch (Exception ignored) {}
    }

    private static String formatFriendlyYtDlpError(String log) {
        String summary = summarizeYtDlpLog(log);
        String lower = summary.toLowerCase(Locale.ROOT);
        if (lower.contains("sign in to confirm") || lower.contains("cookies-from-browser") || lower.contains("--cookies")) {
            return "YouTube yêu cầu xác thực tài khoản đăng nhập cho video này. Hãy chọn trình duyệt (Firefox/Edge/Chrome) ở mục '🔑 Xác thực YouTube' ngay dưới ô Link, HOẶC xuất file cookies.txt (tiện ích 'Get cookies.txt LOCALLY') rồi bấm '🍪 Nạp cookies.txt'.";
        }
        if (lower.contains("could not copy") && lower.contains("cookie") || lower.contains("dpapi") || lower.contains("decrypt")) {
            return "Trình duyệt Chrome/Edge đang mở nên khóa file Cookie trên Windows. Hãy đóng hẳn Chrome/Edge rồi bấm tải lại, HOẶC dùng tiện ích 'Get cookies.txt LOCALLY' xuất file rồi bấm '🍪 Nạp cookies.txt' (dùng được ngay cả khi đang mở trình duyệt!).";
        }
        return "yt-dlp không tải được video này: " + summary;
    }

    private static String summarizeYtDlpLog(String log) {
        if (log == null || log.isBlank()) return "Không rõ nguyên nhân.";
        String[] lines = log.split("\\r?\\n");
        for (int i = lines.length - 1; i >= 0; i--) {
            String l = lines[i].trim();
            if (l.startsWith("ERROR:")) return l.substring(6).trim();
        }
        return lines[lines.length - 1].trim();
    }

    private byte[] downloadBinaryMedia(URI mediaUri, String referer) throws Exception {
        HttpRequest.Builder rb = HttpRequest.newBuilder()
                .uri(mediaUri)
                .timeout(Duration.ofSeconds(90))
                .header("User-Agent", USER_AGENT)
                .GET();
        if (referer != null && !referer.isBlank()) {
            rb.header("Referer", referer);
        }
        HttpResponse<InputStream> resp = httpClient.send(rb.build(), HttpResponse.BodyHandlers.ofInputStream());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            throw new IllegalArgumentException("Không tải được luồng video (HTTP " + resp.statusCode() + ").");
        }
        try (InputStream in = resp.body()) {
            byte[] data = readBounded(in, MAX_VIDEO_BYTES);
            if (data.length < 1024) {
                throw new IllegalArgumentException("Dữ liệu video trả về quá nhỏ hoặc bị chặn quyền truy cập.");
            }
            return data;
        }
    }

    private static String extractMediaUrlFromDocument(Document doc, String rawHtml) {
        String[] metaSelectors = {
                "meta[property=og:video:secure_url]",
                "meta[property=og:video:url]",
                "meta[property=og:video]",
                "meta[name=twitter:player:stream]"
        };
        for (String sel : metaSelectors) {
            Element el = doc.selectFirst(sel);
            if (el != null) {
                String c = el.absUrl("content");
                if (c.isBlank()) c = el.attr("content");
                if (isLikelyDirectMedia(c)) return unescapeUrl(c);
            }
        }
        Element videoEl = doc.selectFirst("video[src]");
        if (videoEl != null) {
            String src = videoEl.absUrl("src");
            if (!src.isBlank()) return unescapeUrl(src);
        }
        Element sourceEl = doc.selectFirst("video source[src], source[type^=video/][src]");
        if (sourceEl != null) {
            String src = sourceEl.absUrl("src");
            if (!src.isBlank()) return unescapeUrl(src);
        }

        Matcher m1 = CONTENT_URL_PATTERN.matcher(rawHtml);
        if (m1.find()) {
            String cand = unescapeUrl(m1.group(1));
            if (cand.startsWith("http")) return cand;
        }

        Matcher m2 = JSON_MP4_PATTERN.matcher(rawHtml);
        if (m2.find()) {
            String cand = unescapeUrl(m2.group(1));
            if (cand.startsWith("http")) return cand;
        }
        return null;
    }

    private static String unescapeUrl(String raw) {
        if (raw == null) return "";
        return raw.trim()
                .replace("\\/", "/")
                .replace("\\u0026", "&")
                .replace("\\u002F", "/")
                .replace("&amp;", "&");
    }

    private static boolean isLikelyDirectMedia(String u) {
        if (u == null || !u.startsWith("http")) return false;
        String lower = u.toLowerCase(Locale.ROOT);
        if (lower.contains("youtube.com/embed") || lower.contains("player.vimeo.com")) return false;
        return hasVideoExtension(lower) || lower.contains("video") || lower.contains("mp4") || lower.contains("stream");
    }

    private static boolean hasVideoExtension(String path) {
        if (path == null) return false;
        String p = path.toLowerCase(Locale.ROOT);
        return p.endsWith(".mp4") || p.endsWith(".webm") || p.endsWith(".mov") || p.endsWith(".m4v") || p.endsWith(".mkv");
    }

    private static String guessMimeFromPath(String path) {
        if (path == null) return "video/mp4";
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".webm")) return "video/webm";
        if (p.endsWith(".mov")) return "video/quicktime";
        return "video/mp4";
    }

    private static String guessAudioMimeFromPath(String path) {
        if (path == null) return "audio/webm";
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".m4a") || p.endsWith(".mp4")) return "audio/mp4";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".ogg") || p.endsWith(".opus")) return "audio/ogg";
        return "audio/webm";
    }

    private static String deriveFileName(URI uri, String title, String mime) {
        String ext = "video/webm".equals(mime) ? ".webm" : ".mp4";
        if (title != null && !title.isBlank()) {
            String clean = sanitizeFileName(title);
            if (!clean.isEmpty()) return clean + ext;
        }
        String path = uri.getPath();
        if (path != null && !path.isBlank()) {
            int slash = path.lastIndexOf('/');
            String base = slash >= 0 ? path.substring(slash + 1) : path;
            base = base.replaceAll("\\?.*$", "");
            if (!base.isBlank()) {
                String clean = sanitizeFileName(base.replaceFirst("\\.[^.]+$", ""));
                if (!clean.isEmpty()) return clean + ext;
            }
        }
        return "video_long_tieng" + ext;
    }

    private static String sanitizeFileName(String s) {
        String cleaned = s.replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]+", "_").trim();
        if (cleaned.length() > 60) cleaned = cleaned.substring(0, 60).trim();
        return cleaned.isEmpty() ? "video_long_tieng" : cleaned;
    }

    private static byte[] readBounded(InputStream in, long maxBytes) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(64 * 1024);
        byte[] buf = new byte[32 * 1024];
        long total = 0;
        int r;
        while ((r = in.read(buf)) != -1) {
            total += r;
            if (total > maxBytes) {
                throw new IllegalArgumentException("Dung lượng video vượt quá giới hạn cho phép (" + (maxBytes / (1024 * 1024)) + " MB).");
            }
            bos.write(buf, 0, r);
        }
        return bos.toByteArray();
    }

    private static void validatePublicUri(URI uri) {
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        if (!scheme.equals("http") && !scheme.equals("https")) {
            throw new IllegalArgumentException("Chỉ hỗ trợ giao thức http:// hoặc https://.");
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("URL thiếu tên miền hợp lệ.");
        }
        try {
            InetAddress[] addrs = InetAddress.getAllByName(host);
            for (InetAddress addr : addrs) {
                if (addr.isAnyLocalAddress()
                        || addr.isLoopbackAddress()
                        || addr.isLinkLocalAddress()
                        || addr.isSiteLocalAddress()) {
                    throw new IllegalArgumentException("Không cho phép truy cập địa chỉ mạng nội bộ.");
                }
            }
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Không phân giải được tên miền: " + host);
        }
    }
}
