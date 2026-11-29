package com.vieoffine.standalone.controller;

import com.vieoffine.standalone.auth.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;

@Controller
public class ViewController {

    private final AuthService authService;

    public ViewController(AuthService authService) {
        this.authService = authService;
    }

    @GetMapping({"", "/"})
    public String index(HttpServletRequest request, Model model) {
        HttpSession session = request.getSession(false);
        Object user = session != null ? session.getAttribute(AuthService.SESSION_USER_KEY) : null;
        if (user == null) {
            if (!authService.isAuthEnabled()) {
                user = authService.defaultLocalUser();
            } else {
                return "redirect:/login";
            }
        }
        model.addAttribute("authUser", user);
        return "index";
    }

    @GetMapping("/login")
    public String loginPage(HttpServletRequest request) {
        if (!authService.isAuthEnabled()) {
            return "redirect:/";
        }
        HttpSession session = request.getSession(false);
        if (session != null && session.getAttribute(AuthService.SESSION_USER_KEY) != null) {
            return "redirect:/";
        }
        return "login";
    }
}
