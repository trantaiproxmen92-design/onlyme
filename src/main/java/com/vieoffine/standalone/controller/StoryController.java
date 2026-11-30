package com.vieoffine.standalone.controller;

import com.vieoffine.standalone.db.ChapterEntity;
import com.vieoffine.standalone.db.ChapterJpaRepository;
import com.vieoffine.standalone.db.StoryEntity;
import com.vieoffine.standalone.db.StoryJpaRepository;
import com.vieoffine.standalone.engine.EpubGenerator;
import com.vieoffine.standalone.engine.EpubParser;
import com.vieoffine.standalone.engine.ScraperService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class StoryController {

    public record StoryReq(String title, String author, String genre, String description) {}
    public record ChapterReq(Long id, Integer chapterNumber, String title, String content) {}

    public record StorySummaryDto(
            Long id,
            String title,
            String author,
            String genre,
            String description,
            long chapterCount,
            String createdAt
    ) {}

    public record ChapterMetaDto(
            Long id,
            Integer chapterNumber,
            String title,
            String createdAt
    ) {}

    public record ChapterDto(
            Long id,
            Integer chapterNumber,
            String title,
            String content,
            String createdAt
    ) {}

    public record StoryDetailDto(
            Long id,
            String title,
            String author,
            String genre,
            String description,
            String createdAt,
            List<ChapterMetaDto> chapters
    ) {}

    private final StoryJpaRepository storyRepo;
    private final ChapterJpaRepository chapterRepo;
    private final ScraperService scraperService;

    public StoryController(
            StoryJpaRepository storyRepo,
            ChapterJpaRepository chapterRepo,
            ScraperService scraperService
    ) {
        this.storyRepo = storyRepo;
        this.chapterRepo = chapterRepo;
        this.scraperService = scraperService;
    }

    @PostMapping("/scrape")
    public ScraperService.ScrapeResult scrapeUrl(@RequestBody Map<String, Object> payload) {
        String url = payload.get("url") != null ? String.valueOf(payload.get("url")) : "";
        String selector = payload.get("selector") != null ? String.valueOf(payload.get("selector")) : "";
        boolean autoDetect = payload.get("autoDetect") == null || Boolean.parseBoolean(String.valueOf(payload.get("autoDetect")));
        return scraperService.scrape(url, selector, autoDetect);
    }

    @PostMapping(value = "/epub/parse", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> parseExternalEpub(@RequestParam("file") MultipartFile file) {
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng chọn file .epub."));
        }
        try {
            return ResponseEntity.ok(EpubParser.parse(file.getBytes(), file.getOriginalFilename()));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Lỗi đọc file EPUB: " + e.getMessage()));
        }
    }

    @GetMapping("/stories")
    public List<StorySummaryDto> listStories() {
        List<StorySummaryDto> out = new ArrayList<>();
        try {
            for (StoryEntity s : storyRepo.findAllByOrderByIdDesc()) {
                long count = chapterRepo.countByStoryId(s.getId());
                out.add(new StorySummaryDto(
                        s.getId(),
                        s.getTitle(),
                        s.getAuthor(),
                        s.getGenre(),
                        s.getDescription(),
                        count,
                        s.getCreatedAt() != null ? s.getCreatedAt().toString() : ""
                ));
            }
        } catch (Exception ignored) {
            // Cho phép ứng dụng vẫn hoạt động mượt khi mạng nội bộ Oracle DB tạm thời không kết nối được
        }
        return out;
    }

    @GetMapping("/stories/{id}")
    @Transactional(readOnly = true)
    public ResponseEntity<?> getStory(@PathVariable("id") Long id) {
        return storyRepo.findById(id)
                .<ResponseEntity<?>>map(s -> {
                    // Chỉ lấy metadata chương (id, chapterNumber, title), KHÔNG load cột CLOB content
                    List<ChapterMetaDto> chDtos = chapterRepo.findProjectedByStoryIdOrderByChapterNumberAsc(s.getId())
                            .stream()
                            .map(c -> new ChapterMetaDto(
                                    c.getId(),
                                    c.getChapterNumber(),
                                    c.getTitle(),
                                    c.getCreatedAt() != null ? c.getCreatedAt().toString() : ""
                            ))
                            .toList();
                    return ResponseEntity.ok(new StoryDetailDto(
                            s.getId(),
                            s.getTitle(),
                            s.getAuthor(),
                            s.getGenre(),
                            s.getDescription(),
                            s.getCreatedAt() != null ? s.getCreatedAt().toString() : "",
                            chDtos
                    ));
                })
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Không tìm thấy truyện.")));
    }

    @GetMapping("/stories/{storyId}/chapters/{chId}")
    @Transactional(readOnly = true)
    public ResponseEntity<?> getChapterDetail(
            @PathVariable("storyId") Long storyId,
            @PathVariable("chId") Long chId
    ) {
        return chapterRepo.findById(chId)
                .<ResponseEntity<?>>map(c -> ResponseEntity.ok(new ChapterDto(
                        c.getId(),
                        c.getChapterNumber(),
                        c.getTitle(),
                        c.getContent(),
                        c.getCreatedAt() != null ? c.getCreatedAt().toString() : ""
                )))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Không tìm thấy chương.")));
    }

    @PostMapping("/stories")
    @Transactional
    public ResponseEntity<?> createStory(@RequestBody StoryReq req) {
        if (req.title() == null || req.title().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Tên truyện không được để trống."));
        }
        StoryEntity s = new StoryEntity();
        s.setTitle(req.title().trim());
        s.setAuthor((req.author() == null || req.author().isBlank()) ? "Chưa rõ" : req.author().trim());
        s.setGenre(req.genre() != null ? req.genre().trim() : "");
        s.setDescription(req.description() != null ? req.description().trim() : "");
        StoryEntity saved = storyRepo.save(s);
        return ResponseEntity.ok(new StorySummaryDto(
                saved.getId(), saved.getTitle(), saved.getAuthor(), saved.getGenre(),
                saved.getDescription(), 0, saved.getCreatedAt() != null ? saved.getCreatedAt().toString() : ""
        ));
    }

    @PutMapping("/stories/{id}")
    @Transactional
    public ResponseEntity<?> updateStory(@PathVariable("id") Long id, @RequestBody StoryReq req) {
        var opt = storyRepo.findById(id);
        if (opt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Không tìm thấy truyện."));
        }
        StoryEntity s = opt.get();
        if (req.title() != null && !req.title().isBlank()) s.setTitle(req.title().trim());
        if (req.author() != null) s.setAuthor(req.author().trim());
        if (req.genre() != null) s.setGenre(req.genre().trim());
        if (req.description() != null) s.setDescription(req.description().trim());
        storyRepo.save(s);
        return ResponseEntity.ok(Map.of("id", s.getId(), "title", s.getTitle()));
    }

    @DeleteMapping("/stories/{id}")
    @Transactional
    public ResponseEntity<?> deleteStory(@PathVariable("id") Long id) {
        if (!storyRepo.existsById(id)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Không tìm thấy truyện."));
        }
        storyRepo.deleteById(id);
        return ResponseEntity.ok(Map.of("deleted", id));
    }

    @PostMapping("/stories/{id}/chapters")
    @Transactional
    public ResponseEntity<?> saveChapter(@PathVariable("id") Long id, @RequestBody ChapterReq req) {
        var storyOpt = storyRepo.findById(id);
        if (storyOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Không tìm thấy truyện."));
        }
        if (req.title() == null || req.title().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Tiêu đề chương không được để trống."));
        }
        if (req.content() == null || req.content().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Nội dung chương không được để trống."));
        }

        StoryEntity story = storyOpt.get();
        ChapterEntity ch;
        if (req.id() != null) {
            ch = chapterRepo.findById(req.id()).orElseGet(ChapterEntity::new);
            ch.setStory(story);
        } else {
            ch = new ChapterEntity();
            ch.setStory(story);
        }

        if (req.chapterNumber() != null && req.chapterNumber() > 0) {
            ch.setChapterNumber(req.chapterNumber());
        } else if (ch.getChapterNumber() == null) {
            int nextNum = chapterRepo.findByStoryIdOrderByChapterNumberAsc(id)
                    .stream().mapToInt(ChapterEntity::getChapterNumber).max().orElse(0) + 1;
            ch.setChapterNumber(nextNum);
        }
        ch.setTitle(req.title().trim());
        ch.setContent(req.content().trim());

        ChapterEntity saved = chapterRepo.save(ch);
        return ResponseEntity.ok(new ChapterDto(
                saved.getId(),
                saved.getChapterNumber(),
                saved.getTitle(),
                saved.getContent(),
                saved.getCreatedAt() != null ? saved.getCreatedAt().toString() : ""
        ));
    }

    @DeleteMapping("/stories/{id}/chapters/{chId}")
    @Transactional
    public ResponseEntity<?> deleteChapter(@PathVariable("id") Long id, @PathVariable("chId") Long chId) {
        if (!chapterRepo.existsById(chId)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Không tìm thấy chương."));
        }
        chapterRepo.deleteById(chId);
        return ResponseEntity.ok(Map.of("deleted", chId));
    }

    @GetMapping("/stories/{id}/epub")
    @Transactional(readOnly = true)
    public ResponseEntity<?> exportEpub(
            @PathVariable("id") Long id,
            @RequestParam(value = "from", required = false) Integer from,
            @RequestParam(value = "to", required = false) Integer to
    ) {
        var storyOpt = storyRepo.findById(id);
        if (storyOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Không tìm thấy truyện."));
        }
        StoryEntity story = storyOpt.get();
        List<ChapterEntity> selected = chapterRepo.findByStoryIdOrderByChapterNumberAsc(id).stream()
                .filter(c -> (from == null || c.getChapterNumber() >= from) && (to == null || c.getChapterNumber() <= to))
                .toList();
        if (selected.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Không có chương nào trong khoảng đã chọn."));
        }
        try {
            byte[] epub = EpubGenerator.generate(story, selected);
            String baseName = buildSafeEpubBaseName(story.getTitle(), from, to);
            String asciiName = toAsciiFilename(baseName) + ".epub";
            String utf8Name = URLEncoder.encode(baseName + ".epub", StandardCharsets.UTF_8).replace("+", "%20");
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType("application/epub+zip"))
                    .header(HttpHeaders.CONTENT_DISPOSITION,
                            "attachment; filename=\"" + asciiName + "\"; filename*=UTF-8''" + utf8Name)
                    .body(epub);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Map.of("error", "Lỗi tạo EPUB: " + e.getMessage()));
        }
    }

    private static String buildSafeEpubBaseName(String title, Integer from, Integer to) {
        String raw = title != null ? title : "";
        String clean = raw.replaceAll("[^\\p{L}\\p{N}_-]+", "_")
                .replaceAll("_+", "_")
                .replaceAll("^_+|_+$", "");
        if (clean.isEmpty()) {
            clean = "truyen";
        }
        if (from != null && to != null) {
            clean += "_Chuong_" + from + "-" + to;
        } else if (from != null) {
            clean += "_Tu_Chuong_" + from;
        } else if (to != null) {
            clean += "_Den_Chuong_" + to;
        }
        return clean;
    }

    private static String toAsciiFilename(String name) {
        String normalized = Normalizer.normalize(name, Normalizer.Form.NFD)
                .replaceAll("\\p{InCombiningDiacriticalMarks}+", "")
                .replace('đ', 'd')
                .replace('Đ', 'D')
                .replaceAll("[^A-Za-z0-9_.-]+", "_")
                .replaceAll("_+", "_")
                .replaceAll("^_+|_+$", "");
        return normalized.isEmpty() ? "truyen" : normalized;
    }
}
