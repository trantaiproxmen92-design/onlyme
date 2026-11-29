package com.vieoffine.standalone.auth;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.nio.charset.StandardCharsets;

@Component
public class AuthInterceptor implements HandlerInterceptor {

    private final AuthService authService;

    public AuthInterceptor(AuthService authService) {
        this.authService = authService;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        if (!authService.isAuthEnabled()) {
            return true;
        }
        HttpSession session = request.getSession(false);
        if (session != null && session.getAttribute(AuthService.SESSION_USER_KEY) != null) {
            return true;
        }

        String uri = request.getRequestURI();
        String ctx = request.getContextPath();
        String relPath = (ctx != null && !ctx.isEmpty() && uri.startsWith(ctx)) ? uri.substring(ctx.length()) : uri;

        if (relPath.startsWith("/api/")) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json; charset=UTF-8");
            byte[] bytes = "{\"error\":\"Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.\",\"unauthorized\":true}"
                    .getBytes(StandardCharsets.UTF_8);
            response.getOutputStream().write(bytes);
            return false;
        }

        response.sendRedirect((ctx != null ? ctx : "") + "/login");
        return false;
    }
}
