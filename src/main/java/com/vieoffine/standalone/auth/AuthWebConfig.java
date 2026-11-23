package com.vieoffine.standalone.auth;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class AuthWebConfig implements WebMvcConfigurer {

    private final AuthInterceptor authInterceptor;

    public AuthWebConfig(AuthInterceptor authInterceptor) {
        this.authInterceptor = authInterceptor;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(authInterceptor)
                .addPathPatterns("/", "/api/**")
                .excludePathPatterns(
                        "/login",
                        "/api/auth/**",
                        "/api/health",
                        "/css/**",
                        "/js/**",
                        "/img/**",
                        "/error",
                        "/favicon.ico"
                );
    }
}
