package com.vieoffine.standalone.controller;

import com.vieoffine.standalone.auth.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    public record LoginRequest(String username, String password, String mode) {}

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody LoginRequest req, HttpServletRequest request) {
        if (req == null) {
            return ResponseEntity.badRequest().body(Map.of("authenticated", false, "error", "Thiếu thông tin đăng nhập."));
        }
        AuthService.AuthResult result = authService.authenticate(req.username(), req.password(), req.mode());
        if (!result.success()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of(
                    "authenticated", false,
                    "error", result.errorMessage() != null ? result.errorMessage() : "Đăng nhập thất bại."
            ));
        }

        HttpSession session = request.getSession(true);
        session.setAttribute(AuthService.SESSION_USER_KEY, result.user());

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("authenticated", true);
        body.put("user", result.user());
        return ResponseEntity.ok(body);
    }

    @GetMapping("/me")
    public Map<String, Object> me(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        Object user = session != null ? session.getAttribute(AuthService.SESSION_USER_KEY) : null;
        if (user == null && !authService.isAuthEnabled()) {
            user = authService.defaultLocalUser();
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("authenticated", user != null);
        if (user != null) {
            body.put("user", user);
        }
        return body;
    }

    @PostMapping("/logout")
    public Map<String, Object> logout(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.invalidate();
        }
        return Map.of("ok", true);
    }
}
