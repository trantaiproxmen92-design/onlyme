package com.vieoffine.standalone.db;

import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDateTime;
import java.util.List;

public interface ChapterJpaRepository extends JpaRepository<ChapterEntity, Long> {

    interface ChapterSummaryView {
        Long getId();
        Integer getChapterNumber();
        String getTitle();
        LocalDateTime getCreatedAt();
    }

    List<ChapterEntity> findByStoryIdOrderByChapterNumberAsc(Long storyId);
    List<ChapterSummaryView> findProjectedByStoryIdOrderByChapterNumberAsc(Long storyId);
    long countByStoryId(Long storyId);
}
