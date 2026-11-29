(function () {
    // Homoglyphs map (Latin -> Cyrillic lookalikes)
    const homoglyphMap = {
        'a': 'а', 'c': 'с', 'e': 'е', 'i': 'і', 'o': 'о',
        'p': 'р', 's': 'ѕ', 'x': 'х', 'y': 'у',
        'A': 'А', 'C': 'С', 'E': 'Е', 'I': 'І', 'O': 'О',
        'P': 'Р', 'S': 'Ѕ', 'X': 'Х', 'Y': 'Ү'
    };

    // Zero-width characters
    const invisibleChars = ['\u200b', '\u200c', '\u200d', '\u2060'];

    // Vietnamese initial consonants sorted by descending length
    const VIETNAMESE_ONSETS = [
        'ngh', 'ng', 'tr', 'th', 'ch', 'nh', 'ph', 'kh', 'gh', 'gi', 'qu',
        'b', 'c', 'd', 'đ', 'g', 'h', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'x'
    ];

    const DEFAULT_EXCLUSIONS =
        'lên, nên, nói, lòng, nỗi, lo, nắng, lạnh, non, nơi, lại, nào, trời, chờ, trăng, chân, tròn, chưa, trước, chỉ, trách, chạy, sao, xanh, sương, xa, sông, xuống, sầu, xưa, sáng, xin, rừng, dòng, gió, ra, dù, gần, rơi, đường, duyên, giấc, về, vẫn, vào, với, vui, vàng, mắt, mắc, biết, tiếc, yêu, thương, anh, em, đâu, đây, nhớ, khóc, cười, đi, một, người, đời, tình, mẹ, cha, con, quê, hương, nhà, đêm, ngày, chiều, sớm, mơ, mộng, hát, bài, ca, nhạc, sầu';

    // App State
    const state = {
        inputType: 'text',
        output: '',
        level: 'medium',
        bypassMethod: 'hyphen',
        hyphenStyle: 'phonetic',
        skipConfusing: true,
        customExclusions: DEFAULT_EXCLUSIONS,
        showAdvanced: false,
        showInvisibleMarkers: true,
        isLoading: false,
        copied: false,
        copyTimer: null
    };

    // DOM Elements
    const el = {
        btnQuickHyphen: document.getElementById('btn-quick-hyphen'),
        btnQuickInvisible: document.getElementById('btn-quick-invisible'),
        btnClear: document.getElementById('btn-clear'),
        tabText: document.getElementById('tab-text'),
        tabUrl: document.getElementById('tab-url'),
        inputTextWrap: document.getElementById('input-text-wrap'),
        inputUrlWrap: document.getElementById('input-url-wrap'),
        inputTextarea: document.getElementById('input-textarea'),
        inputUrl: document.getElementById('input-url'),
        inputApiKey: document.getElementById('input-api-key'),
        methodBtns: document.querySelectorAll('.method-btn'),
        hyphenStylePanel: document.getElementById('hyphen-style-panel'),
        styleBtns: document.querySelectorAll('.style-btn'),
        levelBtns: document.querySelectorAll('.level-btn'),
        toggleSkipConfusing: document.getElementById('toggle-skip-confusing'),
        toggleSkipKnob: document.getElementById('toggle-skip-knob'),
        exclusionsWrapper: document.getElementById('exclusions-wrapper'),
        btnToggleAdvanced: document.getElementById('btn-toggle-advanced'),
        advancedPanel: document.getElementById('advanced-panel'),
        customExclusions: document.getElementById('custom-exclusions'),
        btnProcess: document.getElementById('btn-process'),
        errorBox: document.getElementById('error-box'),
        errorText: document.getElementById('error-text'),
        btnToggleMarkers: document.getElementById('btn-toggle-markers'),
        btnCopy: document.getElementById('btn-copy'),
        outputEmpty: document.getElementById('output-empty'),
        outputContent: document.getElementById('output-content'),
        outputTips: document.getElementById('output-tips')
    };

    // Restore saved API key safely
    try {
        const savedKey = localStorage.getItem('duro_gemini_api_key');
        if (savedKey) el.inputApiKey.value = savedKey;
    } catch (e) {}

    el.customExclusions.value = state.customExclusions;

    function refreshIcons() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    function setError(msg) {
        if (msg) {
            el.errorText.textContent = msg;
            el.errorBox.classList.remove('hidden');
        } else {
            el.errorText.textContent = '';
            el.errorBox.classList.add('hidden');
        }
    }

    function updateExclusionCountLabel() {
        const words = state.customExclusions
            .split(',')
            .map(w => w.trim())
            .filter(Boolean);
        el.btnToggleAdvanced.textContent = state.showAdvanced
            ? '▼ Thu nhỏ danh sách từ giữ nguyên'
            : `▶ Hiển thị danh sách từ giữ nguyên (${words.length} từ)`;
    }

    function renderControls() {
        // Tabs
        const activeTabCls = ['bg-slate-800', 'text-white', 'shadow-md', 'border-slate-750'];
        const inactiveTabCls = ['text-slate-400', 'hover:text-slate-200', 'border-transparent'];

        if (state.inputType === 'text') {
            el.tabText.classList.add(...activeTabCls);
            el.tabText.classList.remove(...inactiveTabCls);
            el.tabUrl.classList.remove(...activeTabCls);
            el.tabUrl.classList.add(...inactiveTabCls);
            el.inputTextWrap.classList.remove('hidden');
            el.inputUrlWrap.classList.add('hidden');
        } else {
            el.tabUrl.classList.add(...activeTabCls);
            el.tabUrl.classList.remove(...inactiveTabCls);
            el.tabText.classList.remove(...activeTabCls);
            el.tabText.classList.add(...inactiveTabCls);
            el.inputUrlWrap.classList.remove('hidden');
            el.inputTextWrap.classList.add('hidden');
        }

        // Method cards
        el.methodBtns.forEach(btn => {
            const isSelected = btn.dataset.method === state.bypassMethod;
            btn.classList.toggle('bg-indigo-500/20', isSelected);
            btn.classList.toggle('border-indigo-500', isSelected);
            btn.classList.toggle('text-white', isSelected);
            btn.classList.toggle('shadow-lg', isSelected);

            btn.classList.toggle('bg-slate-950', !isSelected);
            btn.classList.toggle('border-slate-900', !isSelected);
            btn.classList.toggle('text-slate-400', !isSelected);
            btn.classList.toggle('hover:border-slate-800', !isSelected);
        });

        // Hyphen style panel visibility
        const showHyphenStyle = state.bypassMethod === 'hyphen' || state.bypassMethod === 'dot';
        el.hyphenStylePanel.classList.toggle('hidden', !showHyphenStyle);

        // Hyphen style buttons
        el.styleBtns.forEach(btn => {
            const isSelected = btn.dataset.style === state.hyphenStyle;
            btn.classList.toggle('bg-indigo-500/20', isSelected);
            btn.classList.toggle('border-indigo-500', isSelected);
            btn.classList.toggle('text-white', isSelected);
            btn.classList.toggle('shadow-md', isSelected);
            btn.classList.toggle('font-bold', isSelected);

            btn.classList.toggle('bg-slate-900', !isSelected);
            btn.classList.toggle('border-slate-800', !isSelected);
            btn.classList.toggle('text-slate-400', !isSelected);
            btn.classList.toggle('hover:border-slate-700', !isSelected);
        });

        // Level buttons
        el.levelBtns.forEach(btn => {
            const isSelected = btn.dataset.level === state.level;
            btn.classList.toggle('bg-indigo-500/25', isSelected);
            btn.classList.toggle('border-indigo-500', isSelected);
            btn.classList.toggle('text-indigo-300', isSelected);
            btn.classList.toggle('shadow-sm', isSelected);

            btn.classList.toggle('bg-slate-950', !isSelected);
            btn.classList.toggle('border-slate-900', !isSelected);
            btn.classList.toggle('text-slate-400', !isSelected);
            btn.classList.toggle('hover:border-slate-800', !isSelected);
        });

        // Skip confusing toggle
        el.toggleSkipConfusing.setAttribute('aria-checked', String(state.skipConfusing));
        el.toggleSkipConfusing.classList.toggle('bg-indigo-600', state.skipConfusing);
        el.toggleSkipConfusing.classList.toggle('bg-slate-850', !state.skipConfusing);
        el.toggleSkipKnob.classList.toggle('translate-x-5', state.skipConfusing);
        el.toggleSkipKnob.classList.toggle('translate-x-0', !state.skipConfusing);

        el.exclusionsWrapper.classList.toggle('hidden', !state.skipConfusing);
        el.advancedPanel.classList.toggle('hidden', !state.showAdvanced);
        updateExclusionCountLabel();

        // Process button loading state
        el.btnProcess.disabled = state.isLoading;
        if (state.isLoading) {
            el.btnProcess.innerHTML = '<i data-lucide="loader-2" class="w-5 h-5 animate-spin"></i><span>Đang xử lý...</span>';
        } else {
            el.btnProcess.innerHTML = '<i data-lucide="wand-2" class="w-5 h-5"></i><span>Lách lời cho Duro AI ngay</span>';
        }
        refreshIcons();
    }

    function renderOutput() {
        const hasOutput = Boolean(state.output);

        el.outputEmpty.classList.toggle('hidden', hasOutput);
        el.outputContent.classList.toggle('hidden', !hasOutput);
        el.outputTips.classList.toggle('hidden', !hasOutput);

        // Copy button
        el.btnCopy.classList.toggle('hidden', !hasOutput);
        el.btnCopy.classList.toggle('flex', hasOutput);

        // Invisible markers toggle button
        const showMarkerBtn = hasOutput && state.bypassMethod === 'invisible';
        el.btnToggleMarkers.classList.toggle('hidden', !showMarkerBtn);
        el.btnToggleMarkers.classList.toggle('flex', showMarkerBtn);

        if (showMarkerBtn) {
            el.btnToggleMarkers.innerHTML = state.showInvisibleMarkers
                ? '<i data-lucide="eye-off" class="w-3.5 h-3.5"></i><span>Ẩn vị trí</span>'
                : '<i data-lucide="eye" class="w-3.5 h-3.5"></i><span>Hiện vị trí</span>';
        }

        if (!hasOutput) {
            el.outputContent.innerHTML = '';
            el.outputTips.innerHTML = '';
            refreshIcons();
            return;
        }

        // Render text content safely via DOM nodes
        el.outputContent.innerHTML = '';
        if (state.bypassMethod === 'invisible' && state.showInvisibleMarkers) {
            const lines = state.output.split('\n');
            const frag = document.createDocumentFragment();
            lines.forEach(line => {
                const lineDiv = document.createElement('div');
                lineDiv.className = 'min-h-[1.5rem]';
                const parts = line.split(/([\u200b\u200c\u200d\u2060])/);
                parts.forEach(part => {
                    if (invisibleChars.includes(part)) {
                        const dot = document.createElement('span');
                        dot.className = 'inline-block w-1.5 h-1.5 rounded-full bg-indigo-400 mx-0.5 align-middle';
                        dot.title = `Ký tự tàng hình định dạng Hex (Unicode): U+${part.charCodeAt(0).toString(16).toUpperCase()}`;
                        lineDiv.appendChild(dot);
                    } else if (part) {
                        lineDiv.appendChild(document.createTextNode(part));
                    }
                });
                frag.appendChild(lineDiv);
            });
            el.outputContent.appendChild(frag);
        } else {
            const preDiv = document.createElement('div');
            preDiv.className = 'whitespace-pre-wrap';
            preDiv.textContent = state.output;
            el.outputContent.appendChild(preDiv);
        }

        // Render method tip
        const tipsMap = {
            invisible: {
                cls: 'bg-indigo-500/5 text-indigo-300 p-3 rounded-xl border border-indigo-500/10 text-[11px] leading-relaxed',
                html: '💡 <strong>Ký tự tàng hình đã áp dụng:</strong> Chúng tôi chèn các mã zero-width (như hiển thị bên trên bằng các chấm xanh dương). Khi copy và dán vào Duro AI, chúng sẽ hoàn toàn vô hình, giúp Duro đọc liền một mạch nguyên vẹn, hát chuẩn mực mà bot quét vẫn bị qua mặt.'
            },
            homoglyph: {
                cls: 'bg-emerald-500/5 text-emerald-300 p-3 rounded-xl border border-emerald-500/10 text-[11px] leading-relaxed',
                html: '💡 <strong>Homoglyphs chuẩn không vấp:</strong> Một số ký tự chuẩn Latin đã chuyển sang ký tự unicode đồng dạng. Trông giống hệt nguyên bản, máy quét tự sinh mã hash lỗi khác thường nên dễ dàng chui lọt bộ lọc của Duro / Rudio. Sẵn sàng generate nhạc ngay!'
            },
            mixedCase: {
                cls: 'bg-slate-500/5 text-slate-300 p-3 rounded-xl border border-slate-800 text-[11px] leading-relaxed',
                html: '💡 <strong>Chữ Hoa/Thường đan xen:</strong> Thích hợp cho bộ quét cứng. Duro AI nhận diện được nguyên âm tương đồng để tiếp tục phát ra giọng hát tự nhiên mà không bị nghẹn hay dừng bất thường.'
            },
            hyphen: {
                cls: 'bg-emerald-500/5 text-emerald-300 p-3 rounded-xl border border-emerald-500/10 text-[11px] leading-relaxed',
                html: '💡 <strong>Dấu gạch ngang tối ưu hát mượt:</strong> Đã chuyển đổi lời bài hát bằng cách chèn dấu gạch ngang ngay sau phụ âm đầu tiếng Việt (hoặc giữa từ). Đây là mẹo thực tế hiệu quả nhất giúp vượt qua bộ quét bản quyền của Duro và cho ra giọng ca mượt mà, đầy cảm xúc nhất!'
            }
        };

        const tip = tipsMap[state.bypassMethod];
        if (tip) {
            el.outputTips.innerHTML = `<div class="${tip.cls}">${tip.html}</div>`;
        } else {
            el.outputTips.innerHTML = '';
        }

        refreshIcons();
    }

    // Core bypass transformation algorithm
    function hyphenateText(text, intensity, method, style, skipConfusingActive, exclusionsStr) {
        const lines = text.split('\n');
        const probability = intensity === 'low' ? 0.35 : intensity === 'medium' ? 0.65 : 0.95;

        const exclusionSet = new Set(
            exclusionsStr
                .toLowerCase()
                .split(/[,;\s\n\u200b]+/)
                .map(w => w.trim())
                .filter(Boolean)
        );

        const processedLines = lines.map(line => {
            const trimmed = line.trim();

            // Shield structural bracket tags (e.g., [Chorus], [Verse], [Guitar Solo])
            if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
                return line;
            }

            const words = line.split(/(\s+)/);
            const processedWords = words.map(token => {
                if (!token || /^\s+$/.test(token) || token.length <= 1) return token;

                // Split leading/trailing punctuation while preserving Unicode Vietnamese letters
                const match = token.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u);
                if (!match) return token;
                const prefix = match[1];
                const core = match[2];
                const suffix = match[3];

                if (core.length <= 1) return token;

                if (skipConfusingActive && exclusionSet.has(core.toLowerCase())) {
                    return token;
                }

                if (Math.random() < probability) {
                    let processedCore = core;

                    if (method === 'mixedCase') {
                        processedCore = core
                            .split('')
                            .map((char, index) => (index % 2 === 0 ? char.toLowerCase() : char.toUpperCase()))
                            .join('');
                    } else if (method === 'homoglyph') {
                        const decomposed = core.normalize('NFD');
                        const processedDecomposed = decomposed
                            .split('')
                            .map(char => homoglyphMap[char] || char)
                            .join('');
                        processedCore = processedDecomposed.normalize('NFC');
                    } else {
                        const separator = method === 'invisible'
                            ? invisibleChars[Math.floor(Math.random() * invisibleChars.length)]
                            : method === 'dot' ? '·' : '-';

                        if (style === 'phonetic') {
                            const lowerCore = core.toLowerCase();
                            let foundOnset = '';
                            for (const onset of VIETNAMESE_ONSETS) {
                                if (lowerCore.startsWith(onset)) {
                                    foundOnset = core.slice(0, onset.length);
                                    break;
                                }
                            }

                            if (foundOnset && foundOnset.length < core.length) {
                                processedCore = foundOnset + separator + core.slice(foundOnset.length);
                            } else if (core.length > 1) {
                                processedCore = core.slice(0, 1) + separator + core.slice(1);
                            }
                        } else {
                            if (intensity === 'high' && Math.random() > 0.6 && core.length > 4) {
                                const pos1 = 1;
                                const pos2 = Math.floor(core.length / 2) + 1;
                                processedCore = core.slice(0, pos1) + separator + core.slice(pos1, pos2) + separator + core.slice(pos2);
                            } else {
                                const splitPos = core.length > 3 ? (Math.random() > 0.5 ? 1 : 2) : 1;
                                processedCore = core.slice(0, splitPos) + separator + core.slice(splitPos);
                            }
                        }

                        if (method !== 'invisible' && intensity !== 'low' && Math.random() > 0.92) {
                            const lastChar = processedCore.slice(-1);
                            if (/[a-zA-Zà-ỹÀ-Ỹ]/.test(lastChar)) {
                                processedCore += lastChar;
                            }
                        }
                    }

                    return prefix + processedCore + suffix;
                }

                return token;
            });

            return processedWords.join('');
        });

        return processedLines.join('\n');
    }

    async function extractLyricsFromUrl(url, apiKey) {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{
                    parts: [{
                        text: `Extract the lyrics of the song from this URL: ${url}. Return ONLY the lyrics, do not include any intro, outro commentary, or explanation.`
                    }]
                }],
                tools: [{ url_context: {} }]
            })
        });

        if (!response.ok) {
            let errMsg = `Lỗi gọi Gemini API (${response.status}).`;
            try {
                const errData = await response.json();
                if (errData && errData.error && errData.error.message) {
                    errMsg = errData.error.message;
                }
            } catch (e) {}
            throw new Error(errMsg);
        }

        const data = await response.json();
        const text = data && data.candidates && data.candidates[0] &&
        data.candidates[0].content && data.candidates[0].content.parts
            ? data.candidates[0].content.parts.map(p => p.text || '').join('').trim()
            : '';

        if (!text) {
            throw new Error('Không thể trích xuất lời bài hát từ link này.');
        }
        return text;
    }

    async function handleProcess() {
        const rawInput = state.inputType === 'text' ? el.inputTextarea.value : el.inputUrl.value;
        if (!rawInput.trim()) {
            setError('Vui lòng nhập lời bài hát hoặc link.');
            return;
        }

        state.isLoading = true;
        setError(null);
        renderControls();

        try {
            let textToProcess = rawInput;

            if (state.inputType === 'url') {
                const apiKey = el.inputApiKey.value.trim();
                if (!apiKey) {
                    throw new Error('Vui lòng nhập Gemini API Key để trích xuất lời từ link, hoặc chuyển sang tab "Dán lời bài hát".');
                }
                try {
                    localStorage.setItem('duro_gemini_api_key', apiKey);
                } catch (e) {}
                textToProcess = await extractLyricsFromUrl(rawInput.trim(), apiKey);
            }

            state.output = hyphenateText(
                textToProcess,
                state.level,
                state.bypassMethod,
                state.hyphenStyle,
                state.skipConfusing,
                state.customExclusions
            );
            renderOutput();
        } catch (err) {
            setError((err && err.message) ? err.message : 'Có lỗi xảy ra khi xử lý.');
        } finally {
            state.isLoading = false;
            renderControls();
        }
    }

    function handleCopy() {
        if (!state.output) return;

        const markCopied = () => {
            state.copied = true;
            el.btnCopy.innerHTML = '<i data-lucide="check" class="w-3.5 h-3.5 text-emerald-300 animate-bounce"></i><span>Đã copy</span>';
            refreshIcons();
            if (state.copyTimer) clearTimeout(state.copyTimer);
            state.copyTimer = setTimeout(() => {
                state.copied = false;
                el.btnCopy.innerHTML = '<i data-lucide="copy" class="w-3.5 h-3.5"></i><span>Copy</span>';
                refreshIcons();
            }, 2000);
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(state.output).then(markCopied).catch(() => {
                fallbackCopy(state.output);
                markCopied();
            });
        } else {
            fallbackCopy(state.output);
            markCopied();
        }
    }

    function fallbackCopy(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
        } catch (e) {}
        document.body.removeChild(ta);
    }

    function handleClear() {
        el.inputTextarea.value = '';
        el.inputUrl.value = '';
        state.output = '';
        setError(null);
        renderOutput();
    }

    // Event Listeners
    el.btnQuickHyphen.addEventListener('click', () => {
        state.bypassMethod = 'hyphen';
        state.hyphenStyle = 'phonetic';
        state.level = 'medium';
        renderControls();
        if (state.output) renderOutput();
    });

    el.btnQuickInvisible.addEventListener('click', () => {
        state.bypassMethod = 'invisible';
        state.level = 'medium';
        renderControls();
        if (state.output) renderOutput();
    });

    el.btnClear.addEventListener('click', handleClear);

    el.tabText.addEventListener('click', () => {
        state.inputType = 'text';
        setError(null);
        renderControls();
    });

    el.tabUrl.addEventListener('click', () => {
        state.inputType = 'url';
        setError(null);
        renderControls();
    });

    el.methodBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            state.bypassMethod = btn.dataset.method;
            renderControls();
            if (state.output) renderOutput();
        });
    });

    el.styleBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            state.hyphenStyle = btn.dataset.style;
            renderControls();
        });
    });

    el.levelBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            state.level = btn.dataset.level;
            renderControls();
        });
    });

    el.toggleSkipConfusing.addEventListener('click', () => {
        state.skipConfusing = !state.skipConfusing;
        renderControls();
    });

    el.btnToggleAdvanced.addEventListener('click', () => {
        state.showAdvanced = !state.showAdvanced;
        renderControls();
    });

    el.customExclusions.addEventListener('input', (e) => {
        state.customExclusions = e.target.value;
        updateExclusionCountLabel();
    });

    el.btnProcess.addEventListener('click', handleProcess);

    el.btnToggleMarkers.addEventListener('click', () => {
        state.showInvisibleMarkers = !state.showInvisibleMarkers;
        renderOutput();
    });

    el.btnCopy.addEventListener('click', handleCopy);

    // Initial render
    renderControls();
    renderOutput();
})();