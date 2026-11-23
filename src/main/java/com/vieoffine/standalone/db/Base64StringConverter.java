package com.vieoffine.standalone.db;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

/**
 * Tự động mã hoá Base64 (UTF-8) khi ghi xuống Oracle DB và giải mã khi đọc lên
 * (tương thích 100% với dữ liệu hiện có của story-tts-web).
 */
@Converter
public class Base64StringConverter implements AttributeConverter<String, String> {

    @Override
    public String convertToDatabaseColumn(String attribute) {
        if (attribute == null || attribute.isEmpty()) {
            return attribute;
        }
        return Base64.getEncoder().encodeToString(attribute.getBytes(StandardCharsets.UTF_8));
    }

    @Override
    public String convertToEntityAttribute(String dbData) {
        if (dbData == null || dbData.isEmpty()) {
            return dbData;
        }
        try {
            byte[] decoded = Base64.getDecoder().decode(dbData.trim());
            return new String(decoded, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            return dbData;
        }
    }
}
