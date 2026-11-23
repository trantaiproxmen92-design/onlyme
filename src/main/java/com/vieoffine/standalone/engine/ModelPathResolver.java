package com.vieoffine.standalone.engine;

import com.vieoffine.standalone.VieOffineStandaloneApplication;
import org.springframework.boot.system.ApplicationHome;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Tự động tìm thư mục/file models theo thứ tự ưu tiên:
 * 1. Đường dẫn cấu hình (application.properties / biến môi trường)
 * 2. Thư mục `models/` nằm ngay cạnh file `tthc-tts.war` (hỗ trợ cả `java -jar` và Tomcat `webapps/`)
 * 3. Thư mục `models/` theo working directory hiện tại
 */
public final class ModelPathResolver {

    private ModelPathResolver() {}

    public static List<Path> candidateBaseDirs() {
        Set<Path> dirs = new LinkedHashSet<>();

        // 1. Thư mục chứa file .war/.jar (ApplicationHome)
        try {
            ApplicationHome home = new ApplicationHome(VieOffineStandaloneApplication.class);
            File homeDir = home.getDir();
            if (homeDir != null) {
                Path p = homeDir.toPath().toAbsolutePath().normalize();
                dirs.add(p);
                // Nếu đang chạy dưới dạng exploded WAR trong Tomcat (webapps/tthc-tts/WEB-INF/classes):
                // duyệt lên tối đa 3 cấp để bắt được webapps/tthc-tts/ và webapps/ (cạnh tthc-tts.war)
                Path cur = p;
                for (int i = 0; i < 3 && cur.getParent() != null; i++) {
                    cur = cur.getParent();
                    dirs.add(cur);
                }
            }
        } catch (Exception ignored) {
        }

        // 2. Working directory hiện tại
        dirs.add(Path.of("").toAbsolutePath().normalize());

        return new ArrayList<>(dirs);
    }

    public static Path resolveDir(String configured, String envVar, String relativeSubPath, String markerFile) {
        Path direct = checkDirect(configured, envVar, markerFile, true);
        if (direct != null) return direct;

        for (Path base : candidateBaseDirs()) {
            Path candidate = base.resolve(relativeSubPath).normalize();
            if (Files.isDirectory(candidate)
                    && (markerFile == null || Files.isRegularFile(candidate.resolve(markerFile)))) {
                return candidate;
            }
        }
        return null;
    }

    public static Path resolveFile(String configured, String envVar, String relativeSubPath) {
        Path direct = checkDirect(configured, envVar, null, false);
        if (direct != null) return direct;

        for (Path base : candidateBaseDirs()) {
            Path candidate = base.resolve(relativeSubPath).normalize();
            if (Files.isRegularFile(candidate)) {
                return candidate;
            }
        }
        return null;
    }

    private static Path checkDirect(String configured, String envVar, String markerFile, boolean expectDir) {
        String[] rawPaths = {
                configured,
                (envVar != null && !envVar.isBlank()) ? System.getenv(envVar) : null
        };
        for (String raw : rawPaths) {
            if (raw == null || raw.isBlank()) continue;
            Path p = Path.of(raw);
            if (p.isAbsolute()) {
                if (matches(p, markerFile, expectDir)) return p.normalize();
            } else {
                for (Path base : candidateBaseDirs()) {
                    Path candidate = base.resolve(p).normalize();
                    if (matches(candidate, markerFile, expectDir)) return candidate;
                }
            }
        }
        return null;
    }

    private static boolean matches(Path p, String markerFile, boolean expectDir) {
        if (expectDir) {
            return Files.isDirectory(p) && (markerFile == null || Files.isRegularFile(p.resolve(markerFile)));
        }
        return Files.isRegularFile(p);
    }
}
