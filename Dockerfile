FROM localhost/eclipse-temurin:17-jre-jammy
WORKDIR /app

ENV TZ=Asia/Ho_Chi_Minh \
    HOME=/app/data \
    USER_VOICES_PATH=/app/data/user_voices_v3_turbo.json \
    VIEOFFINE_ORT_THREADS=4

																				
COPY models /app/models
COPY tthc-tts-0.0.1-SNAPSHOT.war /app/tthc-tts-0.0.1-SNAPSHOT.war

														 
RUN mkdir -p /app/data \
    && chgrp -R 0 /app \
    && chmod -R g=u /app

EXPOSE 8080

USER 1001

ENTRYPOINT ["java", "-Xms256m", "-Xmx512m", "-XX:+UseG1GC", "-jar", "/app/tthc-tts-0.0.1-SNAPSHOT.war"]
