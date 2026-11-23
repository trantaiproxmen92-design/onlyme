package com.vieoffine.standalone.db;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface StoryJpaRepository extends JpaRepository<StoryEntity, Long> {
    List<StoryEntity> findAllByOrderByIdDesc();
}
