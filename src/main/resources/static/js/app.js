(() => {
    const SAMPLE_RATE = 48000;
    const BYTES_PER_SAMPLE = 2;
    const API_BASE = window.location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '');

    // Tự động chuyển về trang đăng nhập nếu phiên hết hạn (HTTP 401)
    const _origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const res = await _origFetch(input, init);
        const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        if (res.status === 401 && urlStr.includes('/api/') && !urlStr.includes('/api/auth/')) {
            window.location.href = `${API_BASE}/login`;
        }
        return res;
    };

    let allVoices = [];
    let voiceMap = new Map();
    const speakerVoiceChoice = new Map();
    let activeTab = 'tts';
    const previewAudio = new Audio();

    // ==================== INDEXEDDB BROWSER CACHE (AUDIO + USER VOICES + EXTERNAL EPUBS) ====================
    const LocalDB = (() => {
        const DB_NAME = 'vieoffine_tts_cache_v1';
        const AUDIO_STORE = 'wavs';
        const VOICE_STORE = 'user_voices';
        const EPUB_STORE = 'local_epubs';
        let dbPromise = null;

        function open() {
            if (dbPromise) return dbPromise;
            dbPromise = new Promise((resolve, reject) => {
                const req = indexedDB.open(DB_NAME, 3);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(AUDIO_STORE)) {
                        db.createObjectStore(AUDIO_STORE);
                    }
                    if (!db.objectStoreNames.contains(VOICE_STORE)) {
                        db.createObjectStore(VOICE_STORE, { keyPath: 'id' });
                    }
                    if (!db.objectStoreNames.contains(EPUB_STORE)) {
                        db.createObjectStore(EPUB_STORE, { keyPath: 'id' });
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            return dbPromise;
        }

        async function getAudio(key) {
            try {
                const db = await open();
                return await new Promise((resolve) => {
                    const tx = db.transaction(AUDIO_STORE, 'readonly');
                    const r = tx.objectStore(AUDIO_STORE).get(key);
                    r.onsuccess = () => resolve(r.result || null);
                    r.onerror = () => resolve(null);
                });
            } catch (_) { return null; }
        }

        async function putAudio(key, arrayBuffer) {
            try {
                const db = await open();
                await new Promise((resolve) => {
                    const tx = db.transaction(AUDIO_STORE, 'readwrite');
                    tx.objectStore(AUDIO_STORE).put(arrayBuffer, key);
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                });
            } catch (_) {}
        }

        async function clearAudio() {
            try {
                const db = await open();
                await new Promise((resolve) => {
                    const tx = db.transaction(AUDIO_STORE, 'readwrite');
                    tx.objectStore(AUDIO_STORE).clear();
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                });
            } catch (_) {}
        }

        async function getAudioStats() {
            try {
                const db = await open();
                return await new Promise((resolve) => {
                    let fileCount = 0;
                    let sizeBytes = 0;
                    const tx = db.transaction(AUDIO_STORE, 'readonly');
                    const req = tx.objectStore(AUDIO_STORE).openCursor();
                    req.onsuccess = (e) => {
                        const cursor = e.target.result;
                        if (cursor) {
                            fileCount++;
                            const val = cursor.value;
                            if (val && typeof val.byteLength === 'number') sizeBytes += val.byteLength;
                            cursor.continue();
                        } else {
                            resolve({
                                fileCount,
                                sizeBytes,
                                sizeMB: Math.round((sizeBytes / (1024 * 1024)) * 100) / 100
                            });
                        }
                    };
                    req.onerror = () => resolve({ fileCount: 0, sizeBytes: 0, sizeMB: 0 });
                });
            } catch (_) {
                return { fileCount: 0, sizeBytes: 0, sizeMB: 0 };
            }
        }

        async function getAllVoices() {
            try {
                const db = await open();
                return await new Promise((resolve) => {
                    const tx = db.transaction(VOICE_STORE, 'readonly');
                    const r = tx.objectStore(VOICE_STORE).getAll();
                    r.onsuccess = () => resolve(r.result || []);
                    r.onerror = () => resolve([]);
                });
            } catch (_) { return []; }
        }

        async function putVoice(voiceObj) {
            const db = await open();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(VOICE_STORE, 'readwrite');
                tx.objectStore(VOICE_STORE).put(voiceObj);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        }

        async function deleteVoice(id) {
            const db = await open();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(VOICE_STORE, 'readwrite');
                tx.objectStore(VOICE_STORE).delete(id);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        }

        async function getAllEpubs() {
            try {
                const db = await open();
                return await new Promise((resolve) => {
                    const tx = db.transaction(EPUB_STORE, 'readonly');
                    const r = tx.objectStore(EPUB_STORE).getAll();
                    r.onsuccess = () => resolve(r.result || []);
                    r.onerror = () => resolve([]);
                });
            } catch (_) { return []; }
        }

        async function putEpub(epubObj) {
            const db = await open();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(EPUB_STORE, 'readwrite');
                tx.objectStore(EPUB_STORE).put(epubObj);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        }

        async function deleteEpub(id) {
            const db = await open();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(EPUB_STORE, 'readwrite');
                tx.objectStore(EPUB_STORE).delete(id);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        }

        return { getAudio, putAudio, clearAudio, getAudioStats, getAllVoices, putVoice, deleteVoice, getAllEpubs, putEpub, deleteEpub };
    })();

    const VOICE_STYLES = [
        { id: 'tu_nhien', label: '🙂 Tự nhiên' },
        { id: 'doc_truyen', label: '📖 Kể chuyện / Truyền cảm' },
        { id: 'tin_tuc', label: '📰 Tin tức / Trang trọng' },
        { id: 'vui_ve', label: '😄 Vui vẻ / Hào hứng' },
        { id: 'buon_cham', label: '😔 Trầm lắng / Sâu lắng' },
        { id: 'kich_tinh', label: '🔥 Kịch tính / Mạnh mẽ' },
        { id: 'thi_tham', label: '🤫 Dịu nhẹ / Êm ái' }
    ];

    async function fetchTtsWithCache(text, voice, temperature, signal, style = 'tu_nhien', engineMode = '') {
        const cleanStyle = style || 'tu_nhien';
        const cleanEngine = engineMode || document.getElementById('ttsEngineSelect')?.value || 'vieoffine';
        const key = `${cleanEngine}|${voice}|${cleanStyle}|${temperature.toFixed(2)}|${text}`;
        const localHit = await LocalDB.getAudio(key);
        if (localHit) {
            return { arrayBuffer: localHit, fromCache: true };
        }

        const payload = { text, voice, temperature, style: cleanStyle, engine: cleanEngine };
        const voiceObj = voiceMap.get(voice);
        if (voiceObj && voiceObj.speaker_emb && voiceObj.speaker_emb.length) {
            payload.customVoice = {
                speaker_emb: voiceObj.speaker_emb,
                codes: voiceObj.codes || null
            };
        }

        const res = await fetch(`${API_BASE}/api/tts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal
        });
        if (!res.ok) {
            let msg = 'Lỗi tổng hợp giọng nói';
            try { msg = (await res.json()).error || msg; } catch (_) {}
            throw new Error(msg);
        }
        const buf = await res.arrayBuffer();
        await LocalDB.putAudio(key, buf.slice(0));
        return { arrayBuffer: buf, fromCache: false };
    }

    // ==================== NAVIGATION & EFFECTS BAR ====================
    function switchTab(tab) {
        activeTab = tab;
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab));
        const showFx = (tab === 'tts' || tab === 'conv' || tab === 'dub' || tab === 'srt' || tab === 'stories');
        document.getElementById('fxPanel').style.display = showFx ? 'block' : 'none';
        syncOmniTagButtonsState();
        if (tab === 'voices') refreshCacheStats();
        if (tab === 'dub' && window.VieDubStudio && typeof window.VieDubStudio.onTabActivated === 'function') {
            window.VieDubStudio.onTabActivated();
        }
    }

    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    let lastActiveConvTextarea = null;
    let lastActiveSrtInput = null;

    function getActiveTextarea() {
        if (activeTab === 'conv') return lastActiveConvTextarea || document.querySelector('#convSegList textarea');
        if (activeTab === 'dub') return (window.VieDubStudio && window.VieDubStudio.getActiveInput()) || document.getElementById('dubRewrittenSrtBox');
        if (activeTab === 'srt') return lastActiveSrtInput || document.getElementById('srtInput');
        if (activeTab === 'stories') return document.getElementById('chapterContentInput');
        return document.getElementById('textInput');
    }

    function insertTagAtCursor(tag) {
        const ta = getActiveTextarea();
        if (!ta) return;
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        const before = ta.value.slice(0, start);
        const after = ta.value.slice(end);
        const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
        const snippet = lead + tag + ' ';
        ta.value = before + snippet + after;
        const nextPos = start + snippet.length;
        ta.focus();
        ta.selectionStart = ta.selectionEnd = nextPos;
        ta.dispatchEvent(new Event('input'));
    }

    function isOmniVoiceSelectedForCurrentTab() {
        if (activeTab === 'dub') {
            return (document.getElementById('dubDefaultEngineSelect')?.value || 'vieoffine') === 'omnivoice';
        }
        return (document.getElementById('ttsEngineSelect')?.value || 'vieoffine') === 'omnivoice';
    }

    function syncOmniTagButtonsState() {
        const isOmni = isOmniVoiceSelectedForCurrentTab();
        const hint = document.getElementById('omniTagsHint');
        if (hint) {
            hint.textContent = isOmni ? '(OmniVoice đang bật)' : '(chỉ chọn được khi dùng OmniVoice)';
            hint.style.color = isOmni ? '#4ade80' : '#94a3b8';
        }
        document.querySelectorAll('#omniTagsGroup .fx-chip.omni-tag').forEach(btn => {
            btn.disabled = !isOmni;
            btn.title = isOmni
                ? `Bấm để chèn ${btn.dataset.insert}`
                : 'Chỉ chọn được khi bật kiểu đọc OmniVoice';
        });
    }

    document.querySelectorAll('.fx-chip[data-insert]').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.disabled) return;
            insertTagAtCursor(btn.dataset.insert);
        });
    });

    document.getElementById('ttsEngineSelect')?.addEventListener('change', syncOmniTagButtonsState);
    document.getElementById('dubDefaultEngineSelect')?.addEventListener('change', syncOmniTagButtonsState);
    syncOmniTagButtonsState();

    function setElStatus(el, msg, type = 'info') {
        el.textContent = msg;
        el.className = 'status ' + type;
    }

    function populateVoiceSelect(selectEl, preferredId = null) {
        const prevVal = preferredId || selectEl.value;
        selectEl.innerHTML = '';
        if (!allVoices.length) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = '(Chưa có giọng nào)';
            selectEl.appendChild(opt);
            return;
        }
        const saved = allVoices.filter(v => v.isSaved);
        const piper = allVoices.filter(v => v.engine === 'piper');
        const builtIn = allVoices.filter(v => !v.isSaved && v.engine !== 'piper');

        const addGroup = (label, list, prefixFn) => {
            if (!list.length) return;
            const grp = document.createElement('optgroup');
            grp.label = `${label} (${list.length})`;
            for (const v of list) {
                const opt = document.createElement('option');
                opt.value = v.id;
                const name = v.name || v.id;
                const pfx = prefixFn(v);
                opt.textContent = v.description ? `${pfx}${name} — ${v.description}` : `${pfx}${name}`;
                grp.appendChild(opt);
            }
            selectEl.appendChild(grp);
        };

        addGroup('Giọng tự lưu', saved, () => '💾 ');
        addGroup('Giọng Piper ONNX — Siêu nhanh', piper, () => '⚡ ');
        addGroup('Giọng mặc định VieOffine v3 Turbo', builtIn, v => v.featured ? '⭐ ' : '');

        if (prevVal && voiceMap.has(prevVal)) {
            selectEl.value = prevVal;
        }
    }

    // ==================== REUSABLE PROGRESSIVE QUEUE ====================
    function createQueuePlayer({ prefix, statusEl, playerBox, nowPlayingEl, audioEl, lineListEl, startBtn, stopBtn, downloadAllBtn }) {
        let abortCtrl = null;
        let items = [];
        let playingIdx = -1;
        let autoPlay = true;

        function cleanup() {
            items.forEach(it => { if (it.url) URL.revokeObjectURL(it.url); });
            items = [];
            playingIdx = -1;
            lineListEl.innerHTML = '';
            downloadAllBtn.style.display = 'none';
        }

        function renderItem(it) {
            let el = document.getElementById(`${prefix}-item-${it.index}`);
            if (!el) {
                el = document.createElement('div');
                el.id = `${prefix}-item-${it.index}`;
                el.className = 'line-item';
                lineListEl.appendChild(el);
            }
            const isPlaying = (playingIdx === it.index);
            el.className = 'line-item' + (isPlaying ? ' playing' : '');

            let badgeClass = it.status;
            let badgeText = 'Chờ';
            if (it.status === 'generating') badgeText = 'Đang tạo...';
            else if (isPlaying) { badgeClass = 'playing'; badgeText = 'Đang phát'; }
            else if (it.status === 'ready') badgeText = it.fromCache ? `Cache (${it.elapsed}s)` : `Xong (${it.elapsed}s)`;
            else if (it.status === 'error') badgeText = 'Lỗi';

            const metaHtml = it.meta ? `<span class="line-meta">${it.meta}</span>` : '';
            el.innerHTML = `
                <span class="line-num">#${it.index + 1}</span>
                ${metaHtml}
                <span class="line-text" title="${it.text.replace(/"/g, '&quot;')}">${it.text}</span>
                <span class="line-badge ${badgeClass}">${badgeText}</span>
            `;

            if (it.url) {
                const playBtn = document.createElement('button');
                playBtn.type = 'button';
                playBtn.className = 'btn-secondary btn-sm';
                playBtn.textContent = isPlaying ? 'Phát lại' : 'Nghe';
                playBtn.onclick = () => playAt(it.index, true);
                el.appendChild(playBtn);

                const dl = document.createElement('a');
                dl.className = 'download-link';
                dl.href = it.url;
                dl.download = `${prefix}-${it.index + 1}.wav`;
                dl.textContent = 'WAV';
                el.appendChild(dl);
            }
        }

        function playAt(idx, manual = false) {
            const it = items[idx];
            if (!it || !it.url) return;
            const prev = playingIdx;
            playingIdx = idx;
            if (prev >= 0 && items[prev]) renderItem(items[prev]);
            renderItem(it);
            const label = it.meta ? `[${it.meta}] ` : '';
            nowPlayingEl.textContent = `Đang phát #${idx + 1}/${items.length}: ${label}${it.text.slice(0, 60)}${it.text.length > 60 ? '...' : ''}`;
            audioEl.src = it.url;
            audioEl.play().catch(() => {});
            if (manual) autoPlay = true;
        }

        audioEl.addEventListener('ended', () => {
            if (!autoPlay) return;
            const next = playingIdx + 1;
            if (next < items.length) {
                if (items[next].status === 'ready') playAt(next);
                else nowPlayingEl.textContent = `Đang chờ tạo xong #${next + 1}...`;
            } else {
                const prev = playingIdx;
                playingIdx = -1;
                if (prev >= 0 && items[prev]) renderItem(items[prev]);
                nowPlayingEl.textContent = `Đã phát xong toàn bộ ${items.length} đoạn.`;
            }
        });

        stopBtn.addEventListener('click', () => {
            if (abortCtrl) { abortCtrl.abort(); abortCtrl = null; }
            autoPlay = false;
            audioEl.pause();
            stopBtn.style.display = 'none';
            startBtn.disabled = false;
            setElStatus(statusEl, 'Đã dừng tạo giọng.', 'info');
        });

        async function run(jobList, temperature) {
            if (abortCtrl) abortCtrl.abort();
            abortCtrl = new AbortController();
            cleanup();

            autoPlay = true;
            startBtn.disabled = true;
            stopBtn.style.display = 'inline-flex';
            playerBox.classList.add('visible');
            nowPlayingEl.textContent = `Đang tạo đoạn #1/${jobList.length}...`;

            items = jobList.map((job, index) => ({
                index,
                text: job.text,
                voice: job.voice,
                style: job.style || 'tu_nhien',
                meta: job.meta || '',
                startMs: job.startMs ?? null,
                endMs: job.endMs ?? null,
                status: 'pending',
                arrayBuffer: null,
                url: null,
                fromCache: false,
                elapsed: '0.00'
            }));
            items.forEach(renderItem);

            let doneCount = 0;
            for (let i = 0; i < items.length; i++) {
                if (abortCtrl.signal.aborted) break;
                const it = items[i];
                it.status = 'generating';
                renderItem(it);
                setElStatus(statusEl, `Đang tạo đoạn ${i + 1}/${items.length}...`, 'info');

                const t0 = performance.now();
                try {
                    const { arrayBuffer, fromCache } = await fetchTtsWithCache(it.text, it.voice, temperature, abortCtrl.signal, it.style || 'tu_nhien');
                    it.arrayBuffer = arrayBuffer;
                    it.fromCache = fromCache;
                    it.url = URL.createObjectURL(new Blob([arrayBuffer], { type: 'audio/wav' }));
                    it.elapsed = ((performance.now() - t0) / 1000).toFixed(2);
                    it.status = 'ready';
                    doneCount++;
                    renderItem(it);

                    if (doneCount >= 1) downloadAllBtn.style.display = 'inline-flex';
                    if (autoPlay && playingIdx === -1 && i === 0) playAt(0);
                    else if (autoPlay && audioEl.ended && playingIdx + 1 === i) playAt(i);
                } catch (err) {
                    if (err.name === 'AbortError') break;
                    it.status = 'error';
                    renderItem(it);
                    setElStatus(statusEl, `Lỗi ở đoạn #${i + 1}: ${err.message}`, 'error');
                }
            }

            if (abortCtrl && !abortCtrl.signal.aborted) {
                setElStatus(statusEl, `Hoàn tất ${doneCount}/${items.length} đoạn.`, 'ok');
                refreshCacheStats();
            }
            stopBtn.style.display = 'none';
            startBtn.disabled = false;
        }

        return { run, getItems: () => items };
    }

    function buildWavFromPcmChunks(chunks, gapMs, filename) {
        const ready = chunks.filter(it => it.arrayBuffer && it.arrayBuffer.byteLength > 44);
        if (!ready.length) return;
        const gapBytes = Math.round(SAMPLE_RATE * (gapMs / 1000)) * BYTES_PER_SAMPLE;
        let totalPcm = 0;
        ready.forEach((it, i) => {
            totalPcm += (it.arrayBuffer.byteLength - 44) + (i + 1 < ready.length ? gapBytes : 0);
        });
        const out = new ArrayBuffer(44 + totalPcm);
        const view = new DataView(out);
        const bytes = new Uint8Array(out);
        bytes.set(new Uint8Array(ready[0].arrayBuffer, 0, 44), 0);
        view.setUint32(4, 36 + totalPcm, true);
        view.setUint32(40, totalPcm, true);

        let offset = 44;
        ready.forEach((it, i) => {
            const pcm = new Uint8Array(it.arrayBuffer, 44);
            bytes.set(pcm, offset);
            offset += pcm.length;
            if (i + 1 < ready.length) offset += gapBytes;
        });
        triggerDownload(out, filename);
    }

    // ==================== AUDIO DSP FOR SRT TIMELINE (48kHz + WSOLA TIME-FIT) ====================
    function parseWavToFloat32Mono(arrayBuffer) {
        const view = new DataView(arrayBuffer);
        const len = arrayBuffer.byteLength;
        let sampleRate = SAMPLE_RATE;
        let numChannels = 1;
        let bitsPerSample = 16;
        let dataOffset = 44;
        let dataSize = Math.max(0, len - 44);

        if (len >= 44 && view.getUint32(0, false) === 0x52494646) { // 'RIFF'
            let pos = 12;
            while (pos + 8 <= len) {
                const chunkId = view.getUint32(pos, false);
                const chunkSize = view.getUint32(pos + 4, true);
                if (chunkId === 0x666d7420) { // 'fmt '
                    numChannels = view.getUint16(pos + 10, true) || 1;
                    sampleRate = view.getUint32(pos + 12, true) || SAMPLE_RATE;
                    bitsPerSample = view.getUint16(pos + 22, true) || 16;
                } else if (chunkId === 0x64617461) { // 'data'
                    dataOffset = pos + 8;
                    dataSize = Math.min(chunkSize, len - dataOffset);
                    break;
                }
                pos += 8 + chunkSize + (chunkSize & 1);
            }
        }

        const bytesPerSample = Math.max(1, bitsPerSample >> 3);
        const frameSize = numChannels * bytesPerSample;
        const numFrames = Math.floor(dataSize / frameSize);
        const mono = new Float32Array(numFrames);

        if (bitsPerSample === 16) {
            for (let i = 0; i < numFrames; i++) {
                let sum = 0;
                const base = dataOffset + i * frameSize;
                for (let ch = 0; ch < numChannels; ch++) {
                    sum += view.getInt16(base + ch * 2, true) / 32768;
                }
                mono[i] = sum / numChannels;
            }
        } else {
            for (let i = 0; i < numFrames; i++) {
                mono[i] = (view.getUint8(dataOffset + i * frameSize) - 128) / 128;
            }
        }
        return { samples: mono, sampleRate };
    }

    function resampleFloat32(samples, fromRate, toRate) {
        if (!samples.length || fromRate === toRate) return samples;
        const ratio = fromRate / toRate;
        const outLen = Math.max(1, Math.round(samples.length / ratio));
        const out = new Float32Array(outLen);
        const last = samples.length - 1;
        for (let i = 0; i < outLen; i++) {
            const pos = i * ratio;
            const idx = Math.floor(pos);
            const frac = pos - idx;
            const s0 = samples[idx < last ? idx : last];
            const s1 = samples[idx + 1 < last ? idx + 1 : last];
            out[i] = s0 + (s1 - s0) * frac;
        }
        return out;
    }

    // Pitch-preserving WSOLA time-scale (hỗ trợ cả nhanh hơn >1.0 và chậm hơn <1.0, giữ nguyên cao độ giọng)
    function timeScaleWsola(samples, rate, sampleRate) {
        if (!samples.length || Math.abs(rate - 1.0) <= 0.01) return samples;
        const winSize = Math.round(sampleRate * 0.024) & ~1; // ~24ms Hann window
        const synHop = winSize >> 1;                         // 50% overlap
        const anaHop = Math.max(1, Math.round(synHop * rate));
        const search = Math.round(sampleRate * 0.006);       // ±6ms cross-correlation search

        if (samples.length <= winSize + search * 2) {
            return resampleFloat32(samples, Math.round(sampleRate * rate), sampleRate);
        }

        const outLen = Math.max(winSize, Math.round(samples.length / rate));
        const out = new Float32Array(outLen);
        const norm = new Float32Array(outLen);
        const hann = new Float32Array(winSize);
        for (let i = 0; i < winSize; i++) {
            hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winSize - 1)));
        }

        let inPos = 0;
        let outPos = 0;
        let prevBestIn = 0;

        while (outPos + winSize <= outLen && inPos + winSize <= samples.length) {
            let bestIn = inPos;
            if (outPos > 0) {
                const refStart = prevBestIn + synHop;
                if (refStart + synHop <= samples.length) {
                    const minOff = Math.max(0, inPos - search);
                    const maxOff = Math.min(samples.length - winSize, inPos + search);
                    let bestCorr = -Infinity;
                    for (let cand = minOff; cand <= maxOff; cand += 4) {
                        let corr = 0;
                        for (let k = 0; k < synHop; k += 4) {
                            corr += samples[cand + k] * samples[refStart + k];
                        }
                        if (corr > bestCorr) {
                            bestCorr = corr;
                            bestIn = cand;
                        }
                    }
                }
            }

            for (let i = 0; i < winSize; i++) {
                const w = hann[i];
                out[outPos + i] += samples[bestIn + i] * w;
                norm[outPos + i] += w;
            }
            prevBestIn = bestIn;
            inPos += anaHop;
            outPos += synHop;
        }

        for (let i = 0; i < outLen; i++) {
            if (norm[i] > 1e-4) out[i] /= norm[i];
        }
        return out;
    }

    function encodeMonoWav16(samples, sampleRate) {
        const dataBytes = samples.length * 2;
        const buf = new ArrayBuffer(44 + dataBytes);
        const view = new DataView(buf);
        const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + dataBytes, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true); // PCM
        view.setUint16(22, 1, true); // Mono
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, dataBytes, true);

        const pcm = new Int16Array(buf, 44, samples.length);
        for (let i = 0; i < samples.length; i++) {
            const v = Math.max(-1, Math.min(1, samples[i]));
            pcm[i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
        }
        return buf;
    }

    function buildTimelineSrtWavBuffer(cues, opts) {
        const syncMode = opts.syncMode || 'fit_slot';
        const maxSpeed = Math.max(1.0, Math.min(2.5, parseFloat(opts.maxSpeed || '1.4')));
        const offsetMs = parseInt(opts.offsetMs || '0', 10) || 0;
        const ready = cues.filter(c => c.arrayBuffer && c.arrayBuffer.byteLength > 44);
        if (!ready.length) return null;

        const placements = [];
        let cursorSample = 0;
        let maxEndSample = 0;
        let fittedCount = 0;
        let overflowCount = 0;

        for (let idx = 0; idx < ready.length; idx++) {
            const c = ready[idx];
            const parsed = parseWavToFloat32Mono(c.arrayBuffer);
            let pcm = resampleFloat32(parsed.samples, parsed.sampleRate, SAMPLE_RATE);
            const rawSec = pcm.length / SAMPLE_RATE;

            const startMsAdj = Math.max(0, (c.startMs || 0) + offsetMs);
            const endMsAdj = Math.max(startMsAdj + 200, (c.endMs || (startMsAdj + 2000)) + offsetMs);
            const nextCue = ready[idx + 1];
            const nextStartMs = nextCue ? Math.max(endMsAdj, (nextCue.startMs || 0) + offsetMs) : endMsAdj;
            const slotSec = Math.max(0.25, (endMsAdj - startMsAdj) / 1000);
            // Khi fit_slot, cho phép mượn thêm tối đa 0.12s khoảng trống tới câu kế tiếp trước khi tăng tốc
            const availSec = Math.max(slotSec, Math.min(slotSec + 0.12, (nextStartMs - startMsAdj) / 1000 - 0.04));

            let appliedSpeed = 1.0;
            if (syncMode === 'fit_slot' && rawSec > availSec) {
                appliedSpeed = Math.min(maxSpeed, rawSec / availSec);
                if (appliedSpeed > 1.02) {
                    pcm = timeScaleWsola(pcm, appliedSpeed, SAMPLE_RATE);
                    fittedCount++;
                }
            }

            let startSample = Math.round((startMsAdj / 1000) * SAMPLE_RATE);
            if (syncMode === 'push_next' && startSample < cursorSample) {
                startSample = cursorSample;
                overflowCount++;
            } else if (syncMode === 'fit_slot' && startSample < cursorSample) {
                startSample = cursorSample;
                overflowCount++;
            }

            const endSample = startSample + pcm.length;
            const slotEndSample = Math.round((endMsAdj / 1000) * SAMPLE_RATE);
            c.rawDurationSec = rawSec;
            c.finalDurationSec = pcm.length / SAMPLE_RATE;
            c.appliedSpeed = appliedSpeed;
            c.overflowed = endSample > slotEndSample + Math.round(0.18 * SAMPLE_RATE);
            if (c.overflowed && syncMode === 'exact_start') overflowCount++;

            placements.push({ pcm, startSample });
            cursorSample = endSample + Math.round(0.04 * SAMPLE_RATE);
            if (endSample > maxEndSample) maxEndSample = endSample;
            if (slotEndSample > maxEndSample) maxEndSample = slotEndSample;
        }

        const outFloat = new Float32Array(maxEndSample);
        for (const p of placements) {
            const len = p.pcm.length;
            for (let s = 0; s < len; s++) {
                const i = p.startSample + s;
                if (i < maxEndSample) {
                    outFloat[i] = Math.max(-1, Math.min(1, outFloat[i] + p.pcm[s]));
                }
            }
        }
        const wavBuffer = encodeMonoWav16(outFloat, SAMPLE_RATE);
        return {
            wavBuffer,
            totalDurationSec: maxEndSample / SAMPLE_RATE,
            readyCount: ready.length,
            fittedCount,
            overflowCount
        };
    }

    function triggerDownload(arrayBuffer, filename) {
        const url = URL.createObjectURL(new Blob([arrayBuffer], { type: 'audio/wav' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    // ==================== TAB 1: TTS ====================
    const voiceSelect = document.getElementById('voiceSelect');
    const textInput = document.getElementById('textInput');
    const tempRange = document.getElementById('tempRange');
    const tempVal = document.getElementById('tempVal');
    const ttsStatus = document.getElementById('ttsStatus');

    const ttsQueue = createQueuePlayer({
        prefix: 'tts',
        statusEl: ttsStatus,
        playerBox: document.getElementById('ttsPlayerBox'),
        nowPlayingEl: document.getElementById('ttsNowPlaying'),
        audioEl: document.getElementById('ttsAudio'),
        lineListEl: document.getElementById('ttsLineList'),
        startBtn: document.getElementById('ttsStartBtn'),
        stopBtn: document.getElementById('ttsStopBtn'),
        downloadAllBtn: document.getElementById('ttsDownloadAllBtn')
    });

    tempRange.addEventListener('input', () => { tempVal.textContent = tempRange.value; });

    const ttsStyleSelect = document.getElementById('ttsStyleSelect');
    document.getElementById('ttsStartBtn').addEventListener('click', () => {
        const voice = voiceSelect.value;
        const style = ttsStyleSelect ? ttsStyleSelect.value : 'tu_nhien';
        const lines = textInput.value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (!voice) return setElStatus(ttsStatus, 'Vui lòng chọn giọng đọc.', 'error');
        if (!lines.length) return setElStatus(ttsStatus, 'Vui lòng nhập ít nhất 1 dòng văn bản.', 'error');
        ttsQueue.run(lines.map(text => ({ text, voice, style })), parseFloat(tempRange.value));
    });

    document.getElementById('ttsDownloadAllBtn').addEventListener('click', () => {
        buildWavFromPcmChunks(ttsQueue.getItems(), 150, 'vieoffine-tts-full.wav');
    });

    // ==================== TAB 2: CONVERSATION STUDIO (MULTI-CHARACTER) ====================
    const CONV_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#ec4899'];
    const CONV_SAMPLE_SCRIPT = `Người kể chuyện: Chiều thứ Bảy, cả nhà đang yên tĩnh.
Mẹ: Miếng bánh cuối cùng của mẹ đâu rồi?
Tí: Con không biết đâu ạ!
    Lúc đó con đang học bài mà!
Bà nội: Ờ thì... bà nếm thử một miếng. [cười]`;

    const convCharEmptyHint = document.getElementById('convCharEmptyHint');
    const convCharGrid = document.getElementById('convCharGrid');
    const convSegEmptyBox = document.getElementById('convSegEmptyBox');
    const convSegList = document.getElementById('convSegList');
    const convGenAllBtn = document.getElementById('convGenAllBtn');
    const convStopAllBtn = document.getElementById('convStopAllBtn');
    const convGapMs = document.getElementById('convGapMs');
    const convGapLabel = document.getElementById('convGapLabel');
    const convFooterInfo = document.getElementById('convFooterInfo');
    const convExportBtn = document.getElementById('convExportBtn');
    const convPlayAllBtn = document.getElementById('convPlayAllBtn');
    const convPreviewAudio = document.getElementById('convPreviewAudio');
    const convStatus = document.getElementById('convStatus');

    const convPasteModal = document.getElementById('convPasteModal');
    const convPasteTextarea = document.getElementById('convPasteTextarea');
    const convPasteSummary = document.getElementById('convPasteSummary');
    const convPasteNewChars = document.getElementById('convPasteNewChars');

    let convCharacters = []; // { id, name, color, voiceId, editing }
    let convSegments = [];   // { id, charId, text, speed, status, arrayBuffer, url, durationSec }
    let convNextId = 1;
    let convAbortCtrl = null;
    let convMergedUrl = null;
    let convDragSegIdx = -1;

    function getConvChar(charId) {
        return convCharacters.find(c => c.id === charId) || convCharacters[0] || null;
    }

    function getVoiceDisplayLabel(voiceId) {
        if (!voiceId) return 'Chưa chọn giọng';
        const v = voiceMap.get(voiceId);
        return v ? (v.name || v.id) : voiceId;
    }

    function pickAutoVoice(index) {
        if (!allVoices.length) return '';
        return allVoices[index % allVoices.length].id;
    }

    function parseScriptToTurns(raw) {
        const result = [];
        for (const line of (raw || '').split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const colonIdx = trimmed.indexOf(':');
            if (colonIdx > 0 && colonIdx <= 35) {
                const speaker = trimmed.slice(0, colonIdx).trim();
                const text = trimmed.slice(colonIdx + 1).trim();
                if (speaker && text) {
                    result.push({ speaker, text });
                    continue;
                }
            }
            // Dòng không có tên sẽ nối vào lời thoại ngay phía trên
            if (result.length) {
                result[result.length - 1].text += ' ' + trimmed;
            } else {
                result.push({ speaker: 'Người kể chuyện', text: trimmed });
            }
        }
        return result;
    }

    function renderConvCharacters() {
        convCharEmptyHint.style.display = convCharacters.length ? 'none' : 'block';
        convCharGrid.style.display = convCharacters.length ? 'grid' : 'none';
        convCharGrid.innerHTML = '';

        convCharacters.forEach((ch) => {
            const card = document.createElement('div');
            card.className = 'conv-char-card' + (ch.editing ? ' editing' : '');

            if (!ch.editing) {
                const row = document.createElement('div');
                row.className = 'conv-char-compact';
                row.innerHTML = `
                    <span class="conv-dot" style="background:${ch.color};"></span>
                    <span class="conv-char-name">${ch.name || 'Chưa đặt tên'}</span>
                    <span class="conv-char-voice">${getVoiceDisplayLabel(ch.voiceId)}</span>
                    <button type="button" class="btn-secondary btn-sm" style="margin-left:auto; padding:3px 7px; background:transparent; border:none; color:var(--muted);" title="Chỉnh sửa nhân vật">✎</button>
                `;
                row.addEventListener('click', () => {
                    ch.editing = true;
                    renderConvCharacters();
                });
                card.appendChild(row);
            } else {
                // Header: Tên nhân vật + nút Xong + nút Xoá
                const topRow = document.createElement('div');
                topRow.className = 'row';
                topRow.style.marginBottom = '8px';

                const nameIn = document.createElement('input');
                nameIn.type = 'text';
                nameIn.placeholder = 'Tên nhân vật';
                nameIn.value = ch.name;
                nameIn.addEventListener('input', () => {
                    ch.name = nameIn.value;
                    renderConvSegments();
                });

                const doneBtn = document.createElement('button');
                doneBtn.type = 'button';
                doneBtn.className = 'btn-secondary btn-sm';
                doneBtn.textContent = '✓';
                doneBtn.title = 'Thu gọn';
                doneBtn.addEventListener('click', () => {
                    if (!ch.name.trim()) ch.name = `Nhân vật ${convCharacters.indexOf(ch) + 1}`;
                    ch.editing = false;
                    renderConvCharacters();
                    renderConvSegments();
                });

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn-secondary btn-sm';
                delBtn.textContent = '🗑';
                delBtn.title = 'Xoá nhân vật';
                delBtn.style.color = '#fca5a5';
                delBtn.addEventListener('click', () => {
                    convCharacters = convCharacters.filter(c => c.id !== ch.id);
                    const fallbackId = convCharacters[0]?.id || null;
                    convSegments.forEach(s => { if (s.charId === ch.id) s.charId = fallbackId; });
                    renderConvCharacters();
                    renderConvSegments();
                });

                topRow.append(nameIn, doneBtn, delBtn);
                card.appendChild(topRow);

                // Swatch màu
                const swRow = document.createElement('div');
                swRow.className = 'conv-swatches';
                const swLabel = document.createElement('span');
                swLabel.style.cssText = 'font-size:0.8rem; color:var(--muted); margin-right:2px;';
                swLabel.textContent = 'Màu:';
                swRow.appendChild(swLabel);

                CONV_COLORS.forEach((hex) => {
                    const sw = document.createElement('button');
                    sw.type = 'button';
                    sw.className = 'conv-swatch' + (ch.color === hex ? ' active' : '');
                    sw.style.background = hex;
                    sw.title = hex;
                    sw.addEventListener('click', () => {
                        ch.color = hex;
                        renderConvCharacters();
                        renderConvSegments();
                    });
                    swRow.appendChild(sw);
                });
                card.appendChild(swRow);

                // Nút mở Modal Chọn giọng nói cho nhân vật này
                const vBtn = document.createElement('button');
                vBtn.type = 'button';
                vBtn.className = 'vp-trigger-btn';
                vBtn.style.width = '100%';
                const curV = ch.voiceId ? voiceMap.get(ch.voiceId) : null;
                if (curV) {
                    const letter = (curV.name || curV.id || '?').trim().charAt(0).toUpperCase();
                    vBtn.innerHTML = `
                        <span class="vp-trigger-left">
                            <span class="vp-avatar vp-avatar-sm" style="background:${ch.color};">${letter}</span>
                            <span style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${curV.name || curV.id}</span>
                            <span class="vp-trigger-meta">${curV.description || ''}</span>
                        </span>
                        <span style="color:var(--muted);">▾</span>
                    `;
                } else {
                    vBtn.innerHTML = `<span style="color:var(--muted); font-style:italic; font-weight:500;">Chọn một giọng cho nhân vật này</span><span style="color:var(--muted);">▾</span>`;
                }
                vBtn.addEventListener('click', () => {
                    VoicePicker.open({
                        currentVoiceId: ch.voiceId,
                        onSelect: (voiceId) => {
                            ch.voiceId = voiceId;
                            renderConvCharacters();
                            renderConvSegments();
                        }
                    });
                });
                card.appendChild(vBtn);

                if (!ch.voiceId) {
                    const warn = document.createElement('div');
                    warn.className = 'conv-warn-hint';
                    warn.textContent = 'ⓘ Chọn một giọng cho nhân vật này';
                    card.appendChild(warn);
                }
            }
            convCharGrid.appendChild(card);
        });
    }

    function updateConvFooterState() {
        const readySegs = convSegments.filter(s => s.status === 'ready' && s.arrayBuffer);
        convGenAllBtn.style.display = convSegments.length ? 'inline-flex' : 'none';
        convExportBtn.disabled = readySegs.length === 0;
        convPlayAllBtn.style.display = readySegs.length ? 'inline-flex' : 'none';

        if (!readySegs.length) {
            convFooterInfo.textContent = 'ⓘ Chưa có đoạn nào được tạo';
            convFooterInfo.style.color = 'var(--muted)';
        } else {
            const totalSec = readySegs.reduce((sum, s) => sum + ((s.durationSec || 0) / (s.speed || 1)), 0)
                + (Math.max(0, readySegs.length - 1) * (parseInt(convGapMs.value || '400', 10) / 1000));
            convFooterInfo.textContent = `✓ Đã tạo ${readySegs.length}/${convSegments.length} đoạn · ~${totalSec.toFixed(1)}s`;
            convFooterInfo.style.color = '#86efac';
        }
    }

    function insertTagIntoInput(el, tag) {
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? el.value.length;
        const before = el.value.slice(0, start);
        const after = el.value.slice(end);
        const needPre = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
        const needPost = after.length > 0 && !/^\s/.test(after) ? ' ' : '';
        el.value = before + needPre + tag + needPost + after;
        const pos = (before + needPre + tag + needPost).length;
        el.focus();
        el.setSelectionRange(pos, pos);
        el.dispatchEvent(new Event('input'));
    }

    function renderConvSegments() {
        convSegEmptyBox.style.display = convSegments.length ? 'none' : 'block';
        convSegList.innerHTML = '';

        convSegments.forEach((seg, idx) => {
            const ch = getConvChar(seg.charId);
            if (ch && seg.charId !== ch.id) seg.charId = ch.id;

            const card = document.createElement('div');
            card.className = 'conv-seg-card';
            card.draggable = true;

            card.addEventListener('dragstart', () => { convDragSegIdx = idx; });
            card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('dragover'); });
            card.addEventListener('dragleave', () => card.classList.remove('dragover'));
            card.addEventListener('drop', (e) => {
                e.preventDefault();
                card.classList.remove('dragover');
                if (convDragSegIdx >= 0 && convDragSegIdx !== idx) {
                    const [moved] = convSegments.splice(convDragSegIdx, 1);
                    convSegments.splice(idx, 0, moved);
                    convDragSegIdx = -1;
                    renderConvSegments();
                }
            });

            // Header
            const head = document.createElement('div');
            head.className = 'conv-seg-head';

            const handle = document.createElement('span');
            handle.className = 'conv-drag-handle';
            handle.textContent = '⋮⋮';
            handle.title = 'Kéo để đổi thứ tự đoạn';

            const numSpan = document.createElement('span');
            numSpan.style.cssText = 'font-size:0.82rem; font-weight:700; color:var(--muted); min-width:18px;';
            numSpan.textContent = `${idx + 1}`;

            const charWrap = document.createElement('div');
            charWrap.className = 'conv-seg-char-wrap';
            const dot = document.createElement('span');
            dot.className = 'conv-dot';
            dot.style.background = ch ? ch.color : '#64748b';

            const charSel = document.createElement('select');
            if (!convCharacters.length) {
                const o = document.createElement('option');
                o.value = '';
                o.textContent = 'Chưa có nhân vật';
                charSel.appendChild(o);
            } else {
                convCharacters.forEach((c) => {
                    const o = document.createElement('option');
                    o.value = String(c.id);
                    o.textContent = c.name || 'Nhân vật';
                    charSel.appendChild(o);
                });
                charSel.value = String(seg.charId || convCharacters[0].id);
            }
            charSel.addEventListener('change', () => {
                seg.charId = Number(charSel.value);
                seg.status = 'draft';
                renderConvSegments();
            });
            charWrap.append(dot, charSel);

            const badge = document.createElement('span');
            badge.className = 'conv-seg-badge' + (seg.status !== 'draft' ? ' ' + seg.status : '');
            if (seg.status === 'generating') badge.textContent = '⏳ Đang tạo...';
            else if (seg.status === 'ready') badge.textContent = `✓ Đã tạo (${(seg.durationSec || 0).toFixed(1)}s)`;
            else if (seg.status === 'error') badge.textContent = '❌ Lỗi';
            else badge.textContent = '✎ Nháp';

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-secondary btn-sm';
            delBtn.textContent = '🗑';
            delBtn.title = 'Xoá phân đoạn';
            delBtn.style.cssText = 'margin-left:auto; background:transparent; border:none; color:var(--muted); padding:4px 7px;';
            delBtn.addEventListener('click', () => {
                if (seg.url) URL.revokeObjectURL(seg.url);
                convSegments.splice(idx, 1);
                renderConvSegments();
            });

            head.append(handle, numSpan, charWrap, badge, delBtn);
            card.appendChild(head);

            // Textarea
            const ta = document.createElement('textarea');
            ta.className = 'conv-seg-textarea';
            ta.placeholder = 'Nhập lời thoại của nhân vật tại đây...';
            ta.value = seg.text;
            ta.addEventListener('focus', () => { lastActiveConvTextarea = ta; });
            ta.addEventListener('input', () => {
                seg.text = ta.value;
                if (seg.status === 'ready') {
                    seg.status = 'draft';
                    badge.className = 'conv-seg-badge';
                    badge.textContent = '✎ Nháp';
                }
            });
            card.appendChild(ta);

            // Emotion quick chips
            const emoRow = document.createElement('div');
            emoRow.className = 'conv-emo-row';
            emoRow.innerHTML = '<span>😊 Chèn cảm xúc:</span>';
            [
                { label: '+ Cười', tag: '[cười]' },
                { label: '+ Thở dài', tag: '[thở dài]' },
                { label: '+ Hắng giọng', tag: '[hắng giọng]' }
            ].forEach((e) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'conv-emo-chip';
                b.textContent = e.label;
                b.addEventListener('click', () => insertTagIntoInput(ta, e.tag));
                emoRow.appendChild(b);
            });
            card.appendChild(emoRow);

            // Footer: Tạo giọng + Nghe thử + Tốc độ
            const foot = document.createElement('div');
            foot.className = 'conv-seg-foot';

            const leftFoot = document.createElement('div');
            leftFoot.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';

            const genBtn = document.createElement('button');
            genBtn.type = 'button';
            genBtn.className = 'btn-purple btn-sm';
            genBtn.textContent = seg.status === 'ready' ? '↻ Tạo lại giọng' : '✨ Tạo giọng';
            genBtn.disabled = seg.status === 'generating';
            genBtn.addEventListener('click', () => synthesizeConvSegment(idx));
            leftFoot.appendChild(genBtn);

            if (seg.url) {
                const miniAudio = document.createElement('audio');
                miniAudio.controls = true;
                miniAudio.src = seg.url;
                miniAudio.playbackRate = seg.speed || 1.0;
                miniAudio.style.cssText = 'height:32px; max-width:250px;';
                leftFoot.appendChild(miniAudio);
            }

            const rightFoot = document.createElement('div');
            rightFoot.style.cssText = 'display:flex; align-items:center; gap:10px; flex-wrap:wrap;';

            const styleSel = document.createElement('select');
            styleSel.title = 'Cảm xúc giọng của phân đoạn này';
            styleSel.style.cssText = 'min-width:145px; padding:4px 8px; font-size:0.8rem;';
            VOICE_STYLES.forEach(st => {
                const o = document.createElement('option');
                o.value = st.id;
                o.textContent = st.label;
                styleSel.appendChild(o);
            });
            styleSel.value = seg.style || 'tu_nhien';
            styleSel.addEventListener('change', () => {
                seg.style = styleSel.value;
                if (seg.status === 'ready') {
                    seg.status = 'draft';
                    badge.className = 'conv-seg-badge';
                    badge.textContent = '✎ Nháp';
                }
            });

            const speedWrap = document.createElement('label');
            speedWrap.style.cssText = 'margin:0; font-size:0.8rem; color:var(--muted); display:inline-flex; align-items:center; gap:8px;';
            const speedText = document.createElement('span');
            speedText.textContent = 'Tốc độ';
            const speedRange = document.createElement('input');
            speedRange.type = 'range';
            speedRange.min = '0.75';
            speedRange.max = '1.5';
            speedRange.step = '0.05';
            speedRange.value = String(seg.speed || 1.0);
            speedRange.style.width = '96px';
            const speedValEl = document.createElement('strong');
            speedValEl.style.cssText = 'color:var(--text); min-width:38px;';
            speedValEl.textContent = `${(seg.speed || 1.0).toFixed(2)}x`;
            speedRange.addEventListener('input', () => {
                seg.speed = parseFloat(speedRange.value);
                speedValEl.textContent = `${seg.speed.toFixed(2)}x`;
                const au = leftFoot.querySelector('audio');
                if (au) au.playbackRate = seg.speed;
                updateConvFooterState();
            });
            speedWrap.append(speedText, speedRange, speedValEl);

            rightFoot.append(styleSel, speedWrap);
            foot.append(leftFoot, rightFoot);
            card.appendChild(foot);
            convSegList.appendChild(card);
        });

        updateConvFooterState();
    }

    async function synthesizeConvSegment(idx, signal = undefined) {
        const seg = convSegments[idx];
        if (!seg) return false;
        const text = (seg.text || '').trim();
        if (!text) {
            setElStatus(convStatus, `Đoạn #${idx + 1} chưa có nội dung lời thoại.`, 'error');
            return false;
        }
        const ch = getConvChar(seg.charId);
        const voiceId = ch?.voiceId || voiceSelect.value;
        if (!voiceId) {
            setElStatus(convStatus, `Vui lòng chọn giọng cho nhân vật "${ch?.name || ''}".`, 'error');
            return false;
        }

        seg.status = 'generating';
        renderConvSegments();
        try {
            const { arrayBuffer } = await fetchTtsWithCache(text, voiceId, parseFloat(tempRange.value), signal, seg.style || 'tu_nhien');
            if (seg.url) URL.revokeObjectURL(seg.url);
            seg.arrayBuffer = arrayBuffer;
            seg.url = URL.createObjectURL(new Blob([arrayBuffer], { type: 'audio/wav' }));
            const parsed = parseWavToFloat32Mono(arrayBuffer);
            seg.durationSec = parsed.samples.length / parsed.sampleRate;
            seg.status = 'ready';
            renderConvSegments();
            refreshCacheStats();
            return true;
        } catch (err) {
            if (err.name === 'AbortError') {
                seg.status = seg.arrayBuffer ? 'ready' : 'draft';
                renderConvSegments();
                throw err;
            }
            seg.status = 'error';
            renderConvSegments();
            setElStatus(convStatus, `Lỗi tạo đoạn #${idx + 1}: ${err.message}`, 'error');
            return false;
        }
    }

    function buildConvMergedWavBuffer() {
        const ready = convSegments.filter(s => s.status === 'ready' && s.arrayBuffer && s.arrayBuffer.byteLength > 44);
        if (!ready.length) return null;
        const gapSamples = Math.round((Math.max(0, parseInt(convGapMs.value || '400', 10)) / 1000) * SAMPLE_RATE);

        const parts = [];
        let totalSamples = 0;
        ready.forEach((seg, i) => {
            const parsed = parseWavToFloat32Mono(seg.arrayBuffer);
            let pcm = resampleFloat32(parsed.samples, parsed.sampleRate, SAMPLE_RATE);
            const spd = seg.speed || 1.0;
            if (Math.abs(spd - 1.0) > 0.01) {
                pcm = timeScaleWsola(pcm, spd, SAMPLE_RATE);
            }
            parts.push(pcm);
            totalSamples += pcm.length + (i + 1 < ready.length ? gapSamples : 0);
        });

        const out = new Float32Array(totalSamples);
        let offset = 0;
        parts.forEach((pcm, i) => {
            out.set(pcm, offset);
            offset += pcm.length + (i + 1 < parts.length ? gapSamples : 0);
        });
        return encodeMonoWav16(out, SAMPLE_RATE);
    }

    // Thêm nhân vật
    document.getElementById('convAddCharBtn').addEventListener('click', () => {
        convCharacters.forEach(c => { c.editing = false; });
        const color = CONV_COLORS[convCharacters.length % CONV_COLORS.length];
        convCharacters.push({
            id: convNextId++,
            name: '',
            color,
            voiceId: '',
            editing: true
        });
        renderConvCharacters();
        renderConvSegments();
    });

    // Thêm đoạn
    document.getElementById('convAddSegBtn').addEventListener('click', () => {
        if (!convCharacters.length) {
            convCharacters.push({
                id: convNextId++,
                name: 'Người kể chuyện',
                color: CONV_COLORS[0],
                voiceId: pickAutoVoice(0),
                editing: false
            });
            renderConvCharacters();
        }
        const defaultCharId = convSegments.length
            ? convSegments[convSegments.length - 1].charId
            : convCharacters[0].id;
        convSegments.push({
            id: convNextId++,
            charId: defaultCharId,
            text: '',
            speed: 1.0,
            status: 'draft',
            arrayBuffer: null,
            url: null,
            durationSec: 0
        });
        renderConvSegments();
    });

    // Tạo tất cả phân đoạn
    convGenAllBtn.addEventListener('click', async () => {
        if (!convSegments.length) return;
        if (convAbortCtrl) convAbortCtrl.abort();
        convAbortCtrl = new AbortController();
        convGenAllBtn.disabled = true;
        convStopAllBtn.style.display = 'inline-flex';
        let ok = 0;
        try {
            for (let i = 0; i < convSegments.length; i++) {
                if (convAbortCtrl.signal.aborted) break;
                setElStatus(convStatus, `Đang tạo đoạn ${i + 1}/${convSegments.length}...`, 'info');
                if (await synthesizeConvSegment(i, convAbortCtrl.signal)) ok++;
            }
            setElStatus(convStatus, `✅ Đã tạo xong ${ok}/${convSegments.length} đoạn hội thoại!`, 'ok');
        } catch (err) {
            if (err.name === 'AbortError') {
                setElStatus(convStatus, `Đã dừng (hoàn thành ${ok}/${convSegments.length} đoạn).`, 'info');
            }
        } finally {
            convGenAllBtn.disabled = false;
            convStopAllBtn.style.display = 'none';
        }
    });
    convStopAllBtn.addEventListener('click', () => { if (convAbortCtrl) convAbortCtrl.abort(); });

    // Khoảng lặng slider
    convGapMs.addEventListener('input', () => {
        convGapLabel.textContent = `${convGapMs.value}ms`;
        updateConvFooterState();
    });

    // Nghe nối tiếp & Xuất truyện
    convPlayAllBtn.addEventListener('click', () => {
        const wav = buildConvMergedWavBuffer();
        if (!wav) return;
        if (convMergedUrl) URL.revokeObjectURL(convMergedUrl);
        convMergedUrl = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
        convPreviewAudio.src = convMergedUrl;
        convPreviewAudio.style.display = 'block';
        convPreviewAudio.play().catch(() => {});
    });

    convExportBtn.addEventListener('click', () => {
        const wav = buildConvMergedWavBuffer();
        if (!wav) return setElStatus(convStatus, 'Chưa có đoạn nào được tạo để xuất.', 'error');
        triggerDownload(wav, 'vieoffine-hoithoai.wav');
        setElStatus(convStatus, '✅ Đã xuất file hội thoại WAV 48 kHz thành công!', 'ok');
    });

    // Modal Dán cả kịch bản
    function updatePasteModalPreview() {
        const turns = parseScriptToTurns(convPasteTextarea.value);
        const speakers = [...new Set(turns.map(t => t.speaker))];
        const existingNames = new Set(convCharacters.map(c => c.name.trim().toLowerCase()));
        const newNames = speakers.filter(s => !existingNames.has(s.toLowerCase()));
        convPasteSummary.textContent = turns.length
            ? `Sẽ tạo ${turns.length} đoạn cho ${speakers.length} nhân vật`
            : 'Nhập hoặc dán kịch bản để xem trước...';
        convPasteNewChars.textContent = newNames.length
            ? `Nhân vật mới sẽ được thêm: ${newNames.join(', ')}`
            : '';
    }

    const openPasteModal = () => {
        convPasteModal.classList.add('open');
        updatePasteModalPreview();
        convPasteTextarea.focus();
    };
    const closePasteModal = () => convPasteModal.classList.remove('open');

    document.getElementById('convOpenPasteBtn').addEventListener('click', openPasteModal);
    document.getElementById('convClosePasteModalBtn').addEventListener('click', closePasteModal);
    convPasteModal.addEventListener('click', (e) => { if (e.target === convPasteModal) closePasteModal(); });
    convPasteTextarea.addEventListener('input', updatePasteModalPreview);
    document.getElementById('convUseSampleBtn').addEventListener('click', () => {
        convPasteTextarea.value = CONV_SAMPLE_SCRIPT;
        updatePasteModalPreview();
    });

    document.getElementById('convInsertScriptBtn').addEventListener('click', () => {
        const turns = parseScriptToTurns(convPasteTextarea.value);
        if (!turns.length) return;
        const mode = document.querySelector('input[name="convPasteMode"]:checked')?.value || 'append';
        if (mode === 'replace') {
            convSegments.forEach(s => { if (s.url) URL.revokeObjectURL(s.url); });
            convSegments = [];
        }
        convCharacters.forEach(c => { c.editing = false; });

        for (const t of turns) {
            let ch = convCharacters.find(c => c.name.trim().toLowerCase() === t.speaker.toLowerCase());
            if (!ch) {
                const idx = convCharacters.length;
                ch = {
                    id: convNextId++,
                    name: t.speaker,
                    color: CONV_COLORS[idx % CONV_COLORS.length],
                    voiceId: pickAutoVoice(idx),
                    editing: false
                };
                convCharacters.push(ch);
            }
            convSegments.push({
                id: convNextId++,
                charId: ch.id,
                text: t.text,
                speed: 1.0,
                status: 'draft',
                arrayBuffer: null,
                url: null,
                durationSec: 0
            });
        }
        closePasteModal();
        renderConvCharacters();
        renderConvSegments();
        setElStatus(convStatus, `✅ Đã chèn ${turns.length} đoạn hội thoại.`, 'ok');
    });

    function refreshSpeakerGrid() {
        convCharacters.forEach((ch, idx) => {
            if (!ch.voiceId && !ch.editing && allVoices.length) {
                ch.voiceId = pickAutoVoice(idx);
            }
        });
        renderConvCharacters();
        renderConvSegments();
    }

    // ==================== TAB 3: SRT DUBBING STUDIO ====================
    const srtVoiceSelect = document.getElementById('srtVoiceSelect');
    const srtFileInput = document.getElementById('srtFileInput');
    const srtDropZone = document.getElementById('srtDropZone');
    const srtFileMeta = document.getElementById('srtFileMeta');
    const srtInput = document.getElementById('srtInput');
    const srtSyncMode = document.getElementById('srtSyncMode');
    const srtMaxSpeed = document.getElementById('srtMaxSpeed');
    const srtOffsetMs = document.getElementById('srtOffsetMs');
    const srtStatus = document.getElementById('srtStatus');
    const srtStartBtn = document.getElementById('srtStartBtn');
    const srtStopBtn = document.getElementById('srtStopBtn');
    const srtProgressWrap = document.getElementById('srtProgressWrap');
    const srtProgressFill = document.getElementById('srtProgressFill');
    const srtCueCount = document.getElementById('srtCueCount');
    const srtCueTableBody = document.getElementById('srtCueTableBody');
    const srtCueAudio = document.getElementById('srtCueAudio');
    const srtMasterCard = document.getElementById('srtMasterCard');
    const srtMasterSummary = document.getElementById('srtMasterSummary');
    const srtMasterAudio = document.getElementById('srtMasterAudio');
    const srtVideoDropZone = document.getElementById('srtVideoDropZone');
    const srtVideoFileInput = document.getElementById('srtVideoFileInput');
    const srtVideoCard = document.getElementById('srtVideoCard');
    const srtVideoInfo = document.getElementById('srtVideoInfo');
    const srtPreviewVideo = document.getElementById('srtPreviewVideo');
    const srtVideoName = document.getElementById('srtVideoName');
    const srtVideoVol = document.getElementById('srtVideoVol');
    const srtDubVol = document.getElementById('srtDubVol');
    const srtOrigVolLabel = document.getElementById('srtOrigVolLabel');
    const srtDubVolLabel = document.getElementById('srtDubVolLabel');
    const srtExportVideoBtn = document.getElementById('srtExportVideoBtn');
    const srtCancelExportBtn = document.getElementById('srtCancelExportBtn');
    const srtDownloadVideoBtn = document.getElementById('srtDownloadVideoBtn');
    const srtExportProgressWrap = document.getElementById('srtExportProgressWrap');
    const srtExportProgressFill = document.getElementById('srtExportProgressFill');
    const srtExportStatus = document.getElementById('srtExportStatus');

    let srtCues = [];
    let srtUploadedName = 'vieoffine-srt';
    let srtAbortCtrl = null;
    let srtMasterWavBuffer = null;
    let srtMasterUrl = null;
    let srtVideoFile = null;
    let srtVideoUrl = null;
    let srtExportedVideoUrl = null;
    let srtExportedVideoFilename = null;
    let srtExportCancelFn = null;
    let srtRawDirty = false;

    function parseSrtTimeToMs(ts) {
        const m = ts.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
        if (!m) return 0;
        return ((+m[1] * 3600) + (+m[2] * 60) + +m[3]) * 1000 + parseInt(m[4].padEnd(3, '0'), 10);
    }

    function formatMsSrt(ms) {
        const clamped = Math.max(0, Math.round(ms));
        const h = Math.floor(clamped / 3600000);
        const m = Math.floor((clamped % 3600000) / 60000);
        const s = Math.floor((clamped % 60000) / 1000);
        const rem = clamped % 1000;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
    }

    function formatMsShort(ms) {
        const s = Math.floor(ms / 1000);
        return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;
    }

    function parseSrt(raw) {
        const cleaned = (raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
        if (!cleaned) return [];
        const entries = [];
        for (const block of cleaned.split(/\n\s*\n/)) {
            const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
            const ti = lines.findIndex(l => l.includes('-->'));
            if (ti < 0) continue;
            const [sStr, eStr] = lines[ti].split('-->');
            const text = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').trim();
            if (!text) continue;
            entries.push({
                index: entries.length + 1,
                startMs: parseSrtTimeToMs(sStr),
                endMs: parseSrtTimeToMs(eStr),
                text,
                status: 'pending',
                arrayBuffer: null,
                url: null,
                rawDurationSec: null,
                finalDurationSec: null,
                appliedSpeed: 1.0,
                overflowed: false
            });
        }
        return entries;
    }

    function parseFlexibleTimeToMs(str) {
        const s = (str || '').trim();
        if (!s) return null;
        // HH:MM:SS,mmm hoặc HH:MM:SS.mmm
        let m = s.match(/^(\d{1,2}):(\d{2}):(\d{2})(?:[,.](\d{1,3}))?$/);
        if (m) {
            return ((+m[1] * 3600) + (+m[2] * 60) + +m[3]) * 1000 + parseInt((m[4] || '0').padEnd(3, '0'), 10);
        }
        // MM:SS,mmm hoặc MM:SS.mmm
        m = s.match(/^(\d{1,2}):(\d{2})(?:[,.](\d{1,3}))?$/);
        if (m) {
            return ((+m[1] * 60) + +m[2]) * 1000 + parseInt((m[3] || '0').padEnd(3, '0'), 10);
        }
        // Số giây trực tiếp (vd: 12.5 hoặc 12,5)
        const sec = parseFloat(s.replace(',', '.'));
        if (isFinite(sec) && sec >= 0) return Math.round(sec * 1000);
        return null;
    }

    function syncRawSrtFromCues() {
        srtInput.value = srtCues.map((c, i) =>
            `${i + 1}\n${formatMsSrt(c.startMs)} --> ${formatMsSrt(c.endMs)}\n${c.text}`
        ).join('\n\n');
    }

    function updateSrtFileMetaSummary() {
        const totalMs = srtCues.length ? Math.max(...srtCues.map(c => c.endMs)) : 0;
        srtFileMeta.textContent = srtCues.length
            ? `${srtCues.length} câu phụ đề · Tổng timeline: ${formatMsSrt(totalMs)}`
            : 'Không tìm thấy câu phụ đề hợp lệ.';
    }

    function renderSrtCueTable() {
        srtCueCount.textContent = srtCues.length;
        srtCueTableBody.innerHTML = '';
        if (!srtCues.length) {
            srtCueTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--muted); padding:20px;">Chưa có câu phụ đề nào. Hãy tải file .srt hoặc dán nội dung vào tab Mã nguồn SRT.</td></tr>';
            return;
        }
        srtCues.forEach((c, idx) => {
            const slotSec = Math.max(0.1, (c.endMs - c.startMs) / 1000).toFixed(2);
            const tr = document.createElement('tr');

            let badgeHtml = '<span class="srt-badge pending">Chờ tạo</span>';
            if (c.status === 'generating') {
                badgeHtml = '<span class="srt-badge generating">⏳ Đang tạo...</span>';
            } else if (c.status === 'error') {
                badgeHtml = '<span class="srt-badge warn">❌ Lỗi</span>';
            } else if (c.status === 'ready') {
                if (c.appliedSpeed > 1.02) {
                    badgeHtml = `<span class="srt-badge fit" title="Gốc ${c.rawDurationSec?.toFixed(2)}s → co về ${c.finalDurationSec?.toFixed(2)}s">⚡ ${c.finalDurationSec?.toFixed(2)}s (${c.appliedSpeed.toFixed(2)}x)</span>`;
                } else if (c.overflowed) {
                    badgeHtml = `<span class="srt-badge warn" title="Dài hơn khe SRT">${c.finalDurationSec?.toFixed(2)}s (tràn khe)</span>`;
                } else {
                    badgeHtml = `<span class="srt-badge ok">✓ ${(c.finalDurationSec ?? c.rawDurationSec ?? 0).toFixed(2)}s</span>`;
                }
            }

            tr.innerHTML = `
                <td style="color:var(--muted); font-weight:700;">#${idx + 1}</td>
                <td></td>
                <td></td>
                <td>${badgeHtml}</td>
                <td style="text-align:right; white-space:nowrap;"></td>
            `;

            // Ô sửa mốc thời gian Start -> End cho từng đoạn
            const timeTd = tr.children[1];
            const timeRow = document.createElement('div');
            timeRow.className = 'srt-time-row';

            const startIn = document.createElement('input');
            startIn.type = 'text';
            startIn.className = 'srt-time-input';
            startIn.value = formatMsSrt(c.startMs);
            startIn.title = 'Mốc bắt đầu (HH:MM:SS,mmm hoặc MM:SS.m hoặc số giây)';

            const arrowSpan = document.createElement('span');
            arrowSpan.textContent = '→';
            arrowSpan.style.cssText = 'color:var(--muted); font-size:0.75rem;';

            const endIn = document.createElement('input');
            endIn.type = 'text';
            endIn.className = 'srt-time-input';
            endIn.value = formatMsSrt(c.endMs);
            endIn.title = 'Mốc kết thúc (HH:MM:SS,mmm hoặc MM:SS.m hoặc số giây)';

            const slotInfo = document.createElement('div');
            slotInfo.style.cssText = 'color:var(--muted); font-size:0.72rem; margin-top:3px;';
            slotInfo.textContent = `Khe: ${slotSec}s`;

            const applyTimeEdit = () => {
                const newStart = parseFlexibleTimeToMs(startIn.value);
                const newEnd = parseFlexibleTimeToMs(endIn.value);
                if (newStart === null || newEnd === null) {
                    startIn.value = formatMsSrt(c.startMs);
                    endIn.value = formatMsSrt(c.endMs);
                    setElStatus(srtStatus, 'Định dạng thời gian không hợp lệ (ví dụ: 00:00:03,200 hoặc 00:03.2 hoặc 3.2).', 'error');
                    return;
                }
                c.startMs = newStart;
                c.endMs = Math.max(newStart + 100, newEnd);
                startIn.value = formatMsSrt(c.startMs);
                endIn.value = formatMsSrt(c.endMs);
                slotInfo.textContent = `Khe: ${((c.endMs - c.startMs) / 1000).toFixed(2)}s`;
                syncRawSrtFromCues();
                updateSrtFileMetaSummary();
                if (srtCues.some(x => x.arrayBuffer)) {
                    rebuildSrtMasterTimeline();
                    setElStatus(srtStatus, `✅ Đã cập nhật mốc câu #${idx + 1} và tự ghép lại timeline WAV.`, 'ok');
                } else if (typeof SrtTimeline !== 'undefined') {
                    SrtTimeline.render(false);
                }
            };
            startIn.addEventListener('change', applyTimeEdit);
            endIn.addEventListener('change', applyTimeEdit);

            timeRow.append(startIn, arrowSpan, endIn);
            timeTd.append(timeRow, slotInfo);

            const textInputEl = document.createElement('input');
            textInputEl.type = 'text';
            textInputEl.className = 'srt-cue-input';
            textInputEl.value = c.text;
            textInputEl.dataset.cueIdx = String(idx);
            textInputEl.addEventListener('focus', () => { lastActiveSrtInput = textInputEl; });
            textInputEl.addEventListener('input', () => {
                c.text = textInputEl.value;
                syncRawSrtFromCues();
                if (typeof SrtTimeline !== 'undefined') SrtTimeline.syncCueTextOnly(idx, c.text);
            });
            textInputEl.addEventListener('change', () => {
                c.text = textInputEl.value.trim();
                textInputEl.value = c.text;
                syncRawSrtFromCues();
                if (typeof SrtTimeline !== 'undefined') SrtTimeline.render(false);
            });
            tr.children[2].appendChild(textInputEl);

            const actTd = tr.children[4];
            const playBtn = document.createElement('button');
            playBtn.type = 'button';
            playBtn.className = 'btn-secondary btn-sm';
            playBtn.textContent = '▶';
            playBtn.title = 'Nghe thử câu này';
            playBtn.disabled = !c.url;
            playBtn.onclick = () => {
                if (!c.url) return;
                srtCueAudio.src = c.url;
                srtCueAudio.play().catch(() => {});
            };

            const regenBtn = document.createElement('button');
            regenBtn.type = 'button';
            regenBtn.className = 'btn-secondary btn-sm';
            regenBtn.textContent = '↻';
            regenBtn.title = 'Tạo lại riêng câu này';
            regenBtn.style.marginLeft = '4px';
            regenBtn.onclick = async () => {
                const voice = srtVoiceSelect.value;
                if (!voice) return setElStatus(srtStatus, 'Vui lòng chọn giọng đọc phụ đề.', 'error');
                await synthesizeSingleSrtCue(idx, voice, parseFloat(tempRange.value));
                rebuildSrtMasterTimeline();
            };

            actTd.append(playBtn, regenBtn);
            srtCueTableBody.appendChild(tr);
        });
    }

    function loadSrtText(rawText, fileNameLabel = null) {
        srtCues.forEach(c => { if (c.url) URL.revokeObjectURL(c.url); });
        srtCues = parseSrt(rawText);
        if (fileNameLabel) {
            srtUploadedName = fileNameLabel.replace(/\.srt$/i, '');
        }
        const totalMs = srtCues.length ? Math.max(...srtCues.map(c => c.endMs)) : 0;
        srtFileMeta.textContent = srtCues.length
            ? `${fileNameLabel ? 'File: ' + fileNameLabel + ' · ' : ''}${srtCues.length} câu phụ đề · Tổng timeline: ${formatMsSrt(totalMs)}`
            : 'Không tìm thấy câu phụ đề hợp lệ.';
        srtMasterCard.classList.remove('visible');
        srtMasterWavBuffer = null;
        renderSrtCueTable();
        if (typeof SrtTimeline !== 'undefined') SrtTimeline.render(true);
    }

    async function handleSrtFile(file) {
        if (!file) return;
        const text = await file.text();
        srtInput.value = text;
        loadSrtText(text, file.name);
        setElStatus(srtStatus, `✅ Đã tải "${file.name}" (${srtCues.length} câu phụ đề). Chọn giọng rồi bấm "▶ Tạo lồng tiếng SRT".`, 'ok');
    }

    document.getElementById('srtPickFileBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        srtFileInput.click();
    });
    srtDropZone.addEventListener('click', () => srtFileInput.click());
    srtDropZone.addEventListener('dragover', (e) => { e.preventDefault(); srtDropZone.classList.add('dragover'); });
    srtDropZone.addEventListener('dragleave', () => srtDropZone.classList.remove('dragover'));
    srtDropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        srtDropZone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) handleSrtFile(e.dataTransfer.files[0]);
    });
    srtFileInput.addEventListener('change', () => {
        if (srtFileInput.files[0]) handleSrtFile(srtFileInput.files[0]);
    });

    srtInput.addEventListener('input', () => { srtRawDirty = true; });
    srtInput.addEventListener('change', () => {
        srtRawDirty = false;
        loadSrtText(srtInput.value);
    });

    document.querySelectorAll('#tab-srt .srt-subtab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const target = btn.dataset.srttab;
            document.querySelectorAll('#tab-srt .srt-subtab-btn').forEach(b => b.classList.toggle('active', b === btn));
            document.querySelectorAll('#tab-srt .srt-subpane').forEach(p => p.classList.toggle('active', p.id === 'srtpane-' + target));
            if (target === 'table' && srtRawDirty) {
                srtRawDirty = false;
                loadSrtText(srtInput.value);
            }
        });
    });

    async function synthesizeSingleSrtCue(idx, voice, temperature, signal = undefined) {
        const c = srtCues[idx];
        if (!c || !c.text) return;
        c.status = 'generating';
        renderSrtCueTable();
        try {
            const srtStyle = document.getElementById('srtStyleSelect')?.value || 'tu_nhien';
            const { arrayBuffer } = await fetchTtsWithCache(c.text, voice, temperature, signal, srtStyle);
            if (c.url) URL.revokeObjectURL(c.url);
            c.arrayBuffer = arrayBuffer;
            c.url = URL.createObjectURL(new Blob([arrayBuffer], { type: 'audio/wav' }));
            const parsed = parseWavToFloat32Mono(arrayBuffer);
            c.rawDurationSec = parsed.samples.length / parsed.sampleRate;
            c.finalDurationSec = c.rawDurationSec;
            c.status = 'ready';
        } catch (err) {
            if (err.name === 'AbortError') throw err;
            c.status = 'error';
            setElStatus(srtStatus, `Lỗi ở câu #${idx + 1}: ${err.message}`, 'error');
        }
        renderSrtCueTable();
    }

    function rebuildSrtMasterTimeline() {
        const res = buildTimelineSrtWavBuffer(srtCues, {
            syncMode: srtSyncMode.value,
            maxSpeed: srtMaxSpeed.value,
            offsetMs: srtOffsetMs.value
        });
        if (!res) return;
        srtMasterWavBuffer = res.wavBuffer;
        if (srtMasterUrl) URL.revokeObjectURL(srtMasterUrl);
        srtMasterUrl = URL.createObjectURL(new Blob([srtMasterWavBuffer], { type: 'audio/wav' }));
        srtMasterAudio.src = srtMasterUrl;
        srtMasterCard.classList.add('visible');

        const sizeMB = (srtMasterWavBuffer.byteLength / (1024 * 1024)).toFixed(2);
        srtMasterSummary.textContent =
            `Đã ghép ${res.readyCount}/${srtCues.length} câu · Thời lượng: ${formatMsSrt(res.totalDurationSec * 1000)} · 48 kHz WAV (${sizeMB} MB)`
            + (res.fittedCount ? ` · Tự co tốc độ ${res.fittedCount} câu khớp khe` : '')
            + (res.overflowCount ? ` · ${res.overflowCount} câu đẩy nối tiếp` : '');
        renderSrtCueTable();
        if (typeof SrtTimeline !== 'undefined') SrtTimeline.render(true);
    }

    srtStartBtn.addEventListener('click', async () => {
        const voice = srtVoiceSelect.value;
        if (!voice) return setElStatus(srtStatus, 'Vui lòng chọn giọng đọc phụ đề.', 'error');
        if (!srtCues.length) loadSrtText(srtInput.value);
        if (!srtCues.length) return setElStatus(srtStatus, 'Không đọc được nội dung SRT hợp lệ.', 'error');

        if (srtAbortCtrl) srtAbortCtrl.abort();
        srtAbortCtrl = new AbortController();
        srtStartBtn.disabled = true;
        srtStopBtn.style.display = 'inline-flex';
        srtProgressWrap.classList.add('visible');
        srtProgressFill.style.width = '0%';

        const temp = parseFloat(tempRange.value);
        let done = 0;
        try {
            for (let i = 0; i < srtCues.length; i++) {
                if (srtAbortCtrl.signal.aborted) break;
                setElStatus(srtStatus, `Đang tổng hợp câu ${i + 1}/${srtCues.length} (${Math.round((i / srtCues.length) * 100)}%)...`, 'info');
                await synthesizeSingleSrtCue(i, voice, temp, srtAbortCtrl.signal);
                if (srtCues[i].status === 'ready') done++;
                srtProgressFill.style.width = `${Math.round(((i + 1) / srtCues.length) * 100)}%`;
            }
            if (done > 0) {
                rebuildSrtMasterTimeline();
                setElStatus(srtStatus, `✅ Hoàn tất lồng tiếng ${done}/${srtCues.length} câu! Bạn có thể nghe thử hoặc bấm "⬇ Tải WAV khớp timeline Video".`, 'ok');
                refreshCacheStats();
            }
        } catch (err) {
            if (err.name === 'AbortError') {
                setElStatus(srtStatus, `Đã dừng (hoàn thành ${done}/${srtCues.length} câu).`, 'info');
                if (done > 0) rebuildSrtMasterTimeline();
            }
        } finally {
            srtStartBtn.disabled = false;
            srtStopBtn.style.display = 'none';
        }
    });

    srtStopBtn.addEventListener('click', () => {
        if (srtAbortCtrl) srtAbortCtrl.abort();
    });

    document.getElementById('srtRebuildBtn').addEventListener('click', () => {
        rebuildSrtMasterTimeline();
        setElStatus(srtStatus, '✅ Đã ghép lại timeline theo cấu hình đồng bộ mới.', 'ok');
    });

    document.getElementById('srtDownloadSrtBtn').addEventListener('click', () => {
        if (!srtCues.length) return setElStatus(srtStatus, 'Chưa có nội dung SRT để tải.', 'error');
        syncRawSrtFromCues();
        const blob = new Blob([srtInput.value], { type: 'text/plain;charset=utf-8' });
        triggerBlobDownload(blob, `${srtUploadedName}_edited.srt`);
    });

    document.getElementById('srtDownloadAllBtn').addEventListener('click', () => {
        if (!srtMasterWavBuffer) rebuildSrtMasterTimeline();
        if (!srtMasterWavBuffer) return setElStatus(srtStatus, 'Chưa có dữ liệu âm thanh để xuất.', 'error');
        triggerDownload(srtMasterWavBuffer, `${srtUploadedName}_dubbed_48k.wav`);
    });

    // Upload Video + nghe thử đồng bộ + xuất Video đã lồng giọng WAV
    function handleSrtVideoFile(file) {
        if (!file) return;
        srtVideoFile = file;
        if (srtVideoUrl) URL.revokeObjectURL(srtVideoUrl);
        srtVideoUrl = URL.createObjectURL(file);
        srtPreviewVideo.src = srtVideoUrl;
        srtPreviewVideo.volume = parseFloat(srtVideoVol.value);
        srtVideoCard.style.display = 'block';
        srtDownloadVideoBtn.style.display = 'none';
        srtExportProgressWrap.classList.remove('visible');
        setElStatus(srtExportStatus, '', 'info');
        const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
        srtVideoName.textContent = `✅ ${file.name} (${sizeMB} MB)`;
        srtVideoInfo.textContent = `${file.name} · ${sizeMB} MB`;
        srtPreviewVideo.onloadedmetadata = () => {
            const dur = isFinite(srtPreviewVideo.duration) ? formatMsSrt(srtPreviewVideo.duration * 1000) : '?';
            srtVideoInfo.textContent = `${file.name} · ${srtPreviewVideo.videoWidth}×${srtPreviewVideo.videoHeight} · ${dur} · ${sizeMB} MB`;
            if (typeof SrtTimeline !== 'undefined') SrtTimeline.onVideoLoaded();
        };
    }

    document.getElementById('srtPickVideoBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        srtVideoFileInput.click();
    });
    srtVideoDropZone.addEventListener('click', () => srtVideoFileInput.click());
    srtVideoDropZone.addEventListener('dragover', (e) => { e.preventDefault(); srtVideoDropZone.classList.add('dragover'); });
    srtVideoDropZone.addEventListener('dragleave', () => srtVideoDropZone.classList.remove('dragover'));
    srtVideoDropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        srtVideoDropZone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) handleSrtVideoFile(e.dataTransfer.files[0]);
    });
    srtVideoFileInput.addEventListener('change', () => {
        if (srtVideoFileInput.files[0]) handleSrtVideoFile(srtVideoFileInput.files[0]);
    });

    srtVideoVol.addEventListener('input', () => {
        const v = parseFloat(srtVideoVol.value);
        srtOrigVolLabel.textContent = `${Math.round(v * 100)}%`;
        srtPreviewVideo.volume = v;
    });
    srtDubVol.addEventListener('input', () => {
        const v = parseFloat(srtDubVol.value);
        srtDubVolLabel.textContent = `${Math.round(v * 100)}%`;
        srtMasterAudio.volume = Math.min(1, v);
    });
    srtPreviewVideo.addEventListener('play', () => {
        if (srtMasterAudio.src) {
            srtMasterAudio.currentTime = srtPreviewVideo.currentTime;
            srtMasterAudio.volume = Math.min(1, parseFloat(srtDubVol.value));
            srtMasterAudio.play().catch(() => {});
        }
    });
    srtPreviewVideo.addEventListener('pause', () => {
        if (!srtMasterAudio.paused) srtMasterAudio.pause();
    });
    srtPreviewVideo.addEventListener('seeked', () => {
        if (srtMasterAudio.src) srtMasterAudio.currentTime = srtPreviewVideo.currentTime;
        if (typeof SrtTimeline !== 'undefined') SrtTimeline.updatePlayhead(srtPreviewVideo.currentTime);
    });
    srtPreviewVideo.addEventListener('timeupdate', () => {
        if (typeof SrtTimeline !== 'undefined') SrtTimeline.updatePlayhead(srtPreviewVideo.currentTime);
    });

    // ==================== VISUAL MULTI-TRACK TIMELINE (V1 Video + A1 Audio + T TS1) ====================
    const SrtTimeline = (() => {
        const tracksEl = document.getElementById('tlTracks');
        const rulerEl = document.getElementById('tlRuler');
        const videoCanvas = document.getElementById('tlVideoCanvas');
        const audioCanvas = document.getElementById('tlAudioCanvas');
        const ttsLaneEl = document.getElementById('tlLaneTts');
        const playheadEl = document.getElementById('tlPlayhead');
        const playheadTimeEl = document.getElementById('tlPlayheadTime');
        const zoomRange = document.getElementById('tlZoomRange');
        const undoBtn = document.getElementById('tlUndoBtn');
        const redoBtn = document.getElementById('tlRedoBtn');
        const splitBtn = document.getElementById('tlSplitBtn');
        const deleteBtn = document.getElementById('tlDeleteBtn');
        const addCueBtn = document.getElementById('tlAddCueBtn');
        const editBar = document.getElementById('tlEditBar');
        const selBadge = document.getElementById('tlSelBadge');
        const selStart = document.getElementById('tlSelStart');
        const selEnd = document.getElementById('tlSelEnd');
        const selText = document.getElementById('tlSelText');
        const selRegenBtn = document.getElementById('tlSelRegenBtn');
        const subOverlay = document.getElementById('srtVideoSubOverlay');
        const showSubChk = document.getElementById('srtShowSubOverlay');

        let pxPerSec = 90;
        let selectedIdx = -1;
        let playheadSec = 0;
        let undoStack = [];
        let redoStack = [];
        let filmstripThumbs = []; // { timeSec, canvas }
        let filmstripJobId = 0;

        function getTotalDurationSec() {
            const vidDur = (srtPreviewVideo && isFinite(srtPreviewVideo.duration) && srtPreviewVideo.duration > 0)
                ? srtPreviewVideo.duration : 0;
            const srtMax = srtCues.length ? Math.max(...srtCues.map(c => (c.endMs || 0) / 1000)) : 0;
            return Math.max(12, vidDur, srtMax + 2);
        }

        function snapshotCues() {
            return srtCues.map(c => ({
                startMs: c.startMs, endMs: c.endMs, text: c.text,
                status: c.status, arrayBuffer: c.arrayBuffer, url: c.url,
                rawDurationSec: c.rawDurationSec, finalDurationSec: c.finalDurationSec,
                appliedSpeed: c.appliedSpeed, overflowed: c.overflowed
            }));
        }

        function pushUndo() {
            undoStack.push(snapshotCues());
            if (undoStack.length > 30) undoStack.shift();
            redoStack = [];
            updateToolbarButtons();
        }

        function updateToolbarButtons() {
            undoBtn.disabled = undoStack.length === 0;
            redoBtn.disabled = redoStack.length === 0;
            const validSel = selectedIdx >= 0 && selectedIdx < srtCues.length;
            splitBtn.disabled = !validSel;
            deleteBtn.disabled = !validSel;
            if (validSel) {
                const c = srtCues[selectedIdx];
                editBar.style.display = 'flex';
                selBadge.textContent = `#${selectedIdx + 1}`;
                selStart.value = formatMsSrt(c.startMs);
                selEnd.value = formatMsSrt(c.endMs);
                selText.value = c.text;
            } else {
                editBar.style.display = 'none';
            }
        }

        function updateSubOverlay(sec) {
            if (!subOverlay) return;
            if (showSubChk && !showSubChk.checked) {
                subOverlay.classList.remove('visible');
                return;
            }
            const ms = sec * 1000;
            const active = srtCues.filter(c => ms >= c.startMs && ms <= c.endMs);
            if (active.length) {
                subOverlay.textContent = active.map(c => c.text).join('\n');
                subOverlay.classList.add('visible');
            } else {
                subOverlay.classList.remove('visible');
            }
        }

        function updatePlayhead(sec) {
            playheadSec = Math.max(0, sec || 0);
            if (playheadEl) playheadEl.style.left = `${Math.round(playheadSec * pxPerSec)}px`;
            if (playheadTimeEl) playheadTimeEl.textContent = formatMsShort(playheadSec * 1000);
            updateSubOverlay(playheadSec);
        }

        function drawRuler(totalSec, widthPx) {
            rulerEl.innerHTML = '';
            const stepSec = pxPerSec >= 120 ? 1 : (pxPerSec >= 60 ? 2 : 5);
            for (let s = 0; s <= totalSec; s += stepSec) {
                const tick = document.createElement('div');
                tick.className = 'tl-tick';
                tick.style.left = `${Math.round(s * pxPerSec)}px`;
                const m = Math.floor(s / 60);
                const rem = s % 60;
                tick.textContent = `${m}:${String(rem).padStart(2, '0')}`;
                rulerEl.appendChild(tick);
            }
        }

        function drawFilmstrip(totalSec, widthPx) {
            videoCanvas.width = Math.max(1, Math.min(16000, Math.round(widthPx)));
            videoCanvas.height = 54;
            const ctx = videoCanvas.getContext('2d');
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(0, 0, videoCanvas.width, 54);
            if (!filmstripThumbs.length) return;
            const thumbW = 96;
            const count = Math.ceil(videoCanvas.width / thumbW);
            for (let i = 0; i < count; i++) {
                const x = i * thumbW;
                const t = (x + thumbW / 2) / pxPerSec;
                let best = filmstripThumbs[0];
                let bestDist = Infinity;
                for (const th of filmstripThumbs) {
                    const d = Math.abs(th.timeSec - t);
                    if (d < bestDist) { bestDist = d; best = th; }
                }
                if (best && best.canvas) {
                    ctx.drawImage(best.canvas, x, 0, thumbW - 1, 54);
                }
            }
        }

        async function extractFilmstrip() {
            const jobId = ++filmstripJobId;
            filmstripThumbs = [];
            if (!srtVideoUrl || !srtPreviewVideo || !isFinite(srtPreviewVideo.duration) || srtPreviewVideo.duration <= 0) return;

            const dur = srtPreviewVideo.duration;
            const maxThumbs = Math.min(36, Math.max(8, Math.ceil(dur / 2)));
            const v = document.createElement('video');
            v.src = srtVideoUrl;
            v.muted = true;
            v.playsInline = true;
            v.preload = 'auto';

            await new Promise((resolve) => {
                v.onloadeddata = resolve;
                v.onerror = resolve;
            });
            if (jobId !== filmstripJobId) return;

            for (let i = 0; i < maxThumbs; i++) {
                if (jobId !== filmstripJobId) return;
                const t = (i / maxThumbs) * dur;
                await new Promise((resolve) => {
                    const done = () => { v.onseeked = null; resolve(); };
                    v.onseeked = done;
                    try { v.currentTime = Math.min(dur - 0.05, Math.max(0, t)); } catch (_) { resolve(); }
                    setTimeout(done, 400);
                });
                const c = document.createElement('canvas');
                c.width = 96;
                c.height = 54;
                try { c.getContext('2d').drawImage(v, 0, 0, 96, 54); } catch (_) {}
                filmstripThumbs.push({ timeSec: t, canvas: c });
            }
            if (jobId === filmstripJobId) {
                const totalSec = getTotalDurationSec();
                drawFilmstrip(totalSec, Math.ceil(totalSec * pxPerSec));
            }
        }

        function drawWaveform(totalSec, widthPx) {
            audioCanvas.width = Math.max(1, Math.min(16000, Math.round(widthPx)));
            audioCanvas.height = 52;
            const ctx = audioCanvas.getContext('2d');
            ctx.fillStyle = '#0e4429';
            ctx.fillRect(0, 0, audioCanvas.width, 52);

            // Đường trục giữa
            ctx.fillStyle = 'rgba(74, 222, 128, 0.25)';
            ctx.fillRect(0, 25, audioCanvas.width, 2);

            if (!srtMasterWavBuffer || srtMasterWavBuffer.byteLength <= 44) return;
            const parsed = parseWavToFloat32Mono(srtMasterWavBuffer);
            const samples = parsed.samples;
            const sr = parsed.sampleRate;
            const wavSec = samples.length / sr;
            const wavWidthPx = Math.min(audioCanvas.width, Math.round(wavSec * pxPerSec));

            ctx.fillStyle = '#22c55e';
            const barW = 2;
            for (let x = 0; x < wavWidthPx; x += barW) {
                const s0 = Math.floor((x / pxPerSec) * sr);
                const s1 = Math.min(samples.length, Math.floor(((x + barW) / pxPerSec) * sr));
                let peak = 0;
                const step = Math.max(1, Math.floor((s1 - s0) / 40));
                for (let i = s0; i < s1; i += step) {
                    const a = Math.abs(samples[i]);
                    if (a > peak) peak = a;
                }
                const h = Math.max(2, Math.round(peak * 44));
                ctx.fillRect(x, Math.round((52 - h) / 2), barW - 0.5, h);
            }
        }

        function commitTimelineEdit(rebuildWav = true) {
            syncRawSrtFromCues();
            updateSrtFileMetaSummary();
            renderSrtCueTable();
            if (rebuildWav && srtCues.some(c => c.arrayBuffer)) {
                rebuildSrtMasterTimeline();
            } else {
                render(false);
            }
        }

        function renderTtsBlocks() {
            ttsLaneEl.innerHTML = '';
            const rowEnds = [0, 0];

            srtCues.forEach((c, idx) => {
                const leftPx = Math.round((c.startMs / 1000) * pxPerSec);
                const widthPx = Math.max(26, Math.round(((c.endMs - c.startMs) / 1000) * pxPerSec));

                // Xếp 2 hàng nếu 2 câu sát/chồng nhau giống hệt ảnh mẫu
                let laneRow = 0;
                if (c.startMs < rowEnds[0] - 40 && c.startMs >= rowEnds[1] - 40) laneRow = 1;
                rowEnds[laneRow] = Math.max(rowEnds[laneRow], c.endMs);

                const block = document.createElement('div');
                block.className = 'tl-block ' + (idx % 2 === 0 ? 'mint' : 'amber') + (idx === selectedIdx ? ' selected' : '');
                block.dataset.cueIdx = String(idx);
                block.style.left = `${leftPx}px`;
                block.style.width = `${widthPx}px`;
                block.style.top = `${laneRow === 0 ? 7 : 49}px`;
                block.title = `#${idx + 1} (${formatMsShort(c.startMs)} → ${formatMsShort(c.endMs)}): ${c.text}`;

                const hL = document.createElement('div');
                hL.className = 'tl-handle tl-handle-l';
                const txt = document.createElement('span');
                txt.className = 'tl-block-text';
                txt.textContent = c.text;
                const hR = document.createElement('div');
                hR.className = 'tl-handle tl-handle-r';

                const pBtn = document.createElement('button');
                pBtn.type = 'button';
                pBtn.className = 'tl-block-play';
                pBtn.textContent = '🔊';
                pBtn.title = 'Nghe thử câu này';
                pBtn.addEventListener('mousedown', (e) => e.stopPropagation());
                pBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (c.url) {
                        srtCueAudio.src = c.url;
                        srtCueAudio.play().catch(() => {});
                    }
                });

                block.append(hL, txt, pBtn, hR);

                // Kéo thả khối (move) hoặc kéo 2 mép (resize-l / resize-r)
                const startDrag = (mode, e) => {
                    e.stopPropagation();
                    selectedIdx = idx;
                    updateToolbarButtons();
                    if (srtPreviewVideo && isFinite(srtPreviewVideo.duration)) {
                        srtPreviewVideo.currentTime = c.startMs / 1000;
                    }
                    const startX = e.clientX;
                    const origStart = c.startMs;
                    const origEnd = c.endMs;
                    let moved = false;

                    const onMove = (ev) => {
                        const dxPx = ev.clientX - startX;
                        if (Math.abs(dxPx) > 2 && !moved) {
                            moved = true;
                            pushUndo();
                        }
                        if (!moved) return;
                        const dMs = Math.round((dxPx / pxPerSec) * 1000);
                        if (mode === 'move') {
                            const dur = origEnd - origStart;
                            const ns = Math.max(0, origStart + dMs);
                            c.startMs = ns;
                            c.endMs = ns + dur;
                        } else if (mode === 'left') {
                            c.startMs = Math.max(0, Math.min(origEnd - 150, origStart + dMs));
                        } else if (mode === 'right') {
                            c.endMs = Math.max(origStart + 150, origEnd + dMs);
                        }
                        block.style.left = `${Math.round((c.startMs / 1000) * pxPerSec)}px`;
                        block.style.width = `${Math.max(26, Math.round(((c.endMs - c.startMs) / 1000) * pxPerSec))}px`;
                        selStart.value = formatMsSrt(c.startMs);
                        selEnd.value = formatMsSrt(c.endMs);
                    };

                    const onUp = () => {
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                        if (moved) commitTimelineEdit(true);
                        else render(false);
                    };

                    window.addEventListener('mousemove', onMove);
                    window.addEventListener('mouseup', onUp);
                };

                block.addEventListener('mousedown', (e) => startDrag('move', e));
                hL.addEventListener('mousedown', (e) => startDrag('left', e));
                hR.addEventListener('mousedown', (e) => startDrag('right', e));
                block.addEventListener('dblclick', (e) => {
                    e.stopPropagation();
                    selectedIdx = idx;
                    updateToolbarButtons();
                    selText.focus();
                    selText.select();
                });

                ttsLaneEl.appendChild(block);
            });
        }

        function render(redrawAudio = false) {
            if (!tracksEl) return;
            const totalSec = getTotalDurationSec();
            const widthPx = Math.max(600, Math.ceil(totalSec * pxPerSec));
            tracksEl.style.width = `${widthPx}px`;
            drawRuler(totalSec, widthPx);
            drawFilmstrip(totalSec, widthPx);
            if (redrawAudio || audioCanvas.width !== Math.min(16000, widthPx)) {
                drawWaveform(totalSec, widthPx);
            }
            renderTtsBlocks();
            updatePlayhead(playheadSec);
            updateToolbarButtons();
        }

        function onVideoLoaded() {
            render(true);
            extractFilmstrip();
        }

        // Tua video khi bấm/kéo trên thước thời gian
        if (rulerEl) {
            const scrubAt = (e) => {
                const rect = rulerEl.getBoundingClientRect();
                const x = Math.max(0, e.clientX - rect.left);
                const sec = x / pxPerSec;
                updatePlayhead(sec);
                if (srtPreviewVideo && isFinite(srtPreviewVideo.duration)) {
                    srtPreviewVideo.currentTime = Math.min(srtPreviewVideo.duration, sec);
                }
            };
            rulerEl.addEventListener('mousedown', (e) => {
                scrubAt(e);
                const onMove = (ev) => scrubAt(ev);
                const onUp = () => {
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
            });
        }

        if (zoomRange) {
            zoomRange.addEventListener('input', () => {
                pxPerSec = parseInt(zoomRange.value, 10) || 90;
                render(true);
            });
        }
        if (showSubChk) {
            showSubChk.addEventListener('change', () => updateSubOverlay(playheadSec));
        }

        if (undoBtn) {
            undoBtn.addEventListener('click', () => {
                if (!undoStack.length) return;
                redoStack.push(snapshotCues());
                srtCues = undoStack.pop();
                selectedIdx = Math.min(selectedIdx, srtCues.length - 1);
                commitTimelineEdit(true);
            });
        }
        if (redoBtn) {
            redoBtn.addEventListener('click', () => {
                if (!redoStack.length) return;
                undoStack.push(snapshotCues());
                srtCues = redoStack.pop();
                selectedIdx = Math.min(selectedIdx, srtCues.length - 1);
                commitTimelineEdit(true);
            });
        }
        if (splitBtn) {
            splitBtn.addEventListener('click', () => {
                if (selectedIdx < 0 || selectedIdx >= srtCues.length) return;
                const c = srtCues[selectedIdx];
                if (c.endMs - c.startMs < 300) return;
                pushUndo();
                let splitMs = Math.round(playheadSec * 1000);
                if (splitMs <= c.startMs + 120 || splitMs >= c.endMs - 120) {
                    splitMs = Math.round((c.startMs + c.endMs) / 2);
                }
                const words = (c.text || '').trim().split(/\s+/);
                const midW = Math.max(1, Math.floor(words.length / 2));
                const leftText = words.slice(0, midW).join(' ') || c.text;
                const rightText = words.slice(midW).join(' ') || c.text;
                const second = {
                    index: selectedIdx + 2,
                    startMs: splitMs,
                    endMs: c.endMs,
                    text: rightText,
                    status: 'pending',
                    arrayBuffer: null,
                    url: null,
                    rawDurationSec: null,
                    finalDurationSec: null,
                    appliedSpeed: 1.0,
                    overflowed: false
                };
                c.endMs = splitMs;
                c.text = leftText;
                c.status = 'pending';
                c.arrayBuffer = null;
                srtCues.splice(selectedIdx + 1, 0, second);
                commitTimelineEdit(true);
            });
        }
        if (deleteBtn) {
            deleteBtn.addEventListener('click', () => {
                if (selectedIdx < 0 || selectedIdx >= srtCues.length) return;
                pushUndo();
                srtCues.splice(selectedIdx, 1);
                selectedIdx = -1;
                commitTimelineEdit(true);
            });
        }
        if (addCueBtn) {
            addCueBtn.addEventListener('click', () => {
                pushUndo();
                const startMs = Math.round(playheadSec * 1000);
                const newCue = {
                    index: srtCues.length + 1,
                    startMs,
                    endMs: startMs + 2500,
                    text: 'Lời thoại mới...',
                    status: 'pending',
                    arrayBuffer: null,
                    url: null,
                    rawDurationSec: null,
                    finalDurationSec: null,
                    appliedSpeed: 1.0,
                    overflowed: false
                };
                srtCues.push(newCue);
                srtCues.sort((a, b) => a.startMs - b.startMs);
                selectedIdx = srtCues.indexOf(newCue);
                commitTimelineEdit(false);
                selText.focus();
                selText.select();
            });
        }

        // Thanh sửa nhanh câu đang chọn (đồng bộ tức thì xuống Bảng Timeline + Mã nguồn SRT + Khối T TS1)
        const syncCueTextOnly = (idx, text) => {
            const blkText = ttsLaneEl.querySelector(`.tl-block[data-cue-idx="${idx}"] .tl-block-text`);
            if (blkText) blkText.textContent = text;
            const tblInput = srtCueTableBody.querySelector(`input.srt-cue-input[data-cue-idx="${idx}"]`);
            if (tblInput && tblInput !== document.activeElement) tblInput.value = text;
            if (idx === selectedIdx && selText && selText !== document.activeElement) selText.value = text;
            updateSubOverlay(playheadSec);
        };

        const applySelEdit = (rebuildWav = true) => {
            if (selectedIdx < 0 || selectedIdx >= srtCues.length) return;
            const c = srtCues[selectedIdx];
            const ns = parseFlexibleTimeToMs(selStart.value);
            const ne = parseFlexibleTimeToMs(selEnd.value);
            if (ns === null || ne === null) return;
            pushUndo();
            c.startMs = ns;
            c.endMs = Math.max(ns + 150, ne);
            c.text = selText.value.trim();
            commitTimelineEdit(rebuildWav);
        };
        if (selStart) selStart.addEventListener('change', () => applySelEdit(true));
        if (selEnd) selEnd.addEventListener('change', () => applySelEdit(true));
        if (selText) {
            selText.addEventListener('focus', () => { lastActiveSrtInput = selText; });
            selText.addEventListener('input', () => {
                if (selectedIdx < 0 || selectedIdx >= srtCues.length) return;
                srtCues[selectedIdx].text = selText.value;
                syncRawSrtFromCues();
                syncCueTextOnly(selectedIdx, selText.value);
            });
            selText.addEventListener('change', () => applySelEdit(false));
        }
        if (selRegenBtn) {
            selRegenBtn.addEventListener('click', async () => {
                if (selectedIdx < 0 || selectedIdx >= srtCues.length) return;
                const voice = srtVoiceSelect.value;
                if (!voice) return setElStatus(srtStatus, 'Vui lòng chọn giọng đọc phụ đề.', 'error');
                // Đảm bảo lưu nội dung & mốc vừa gõ trước khi tạo lại giọng
                const c = srtCues[selectedIdx];
                const ns = parseFlexibleTimeToMs(selStart.value);
                const ne = parseFlexibleTimeToMs(selEnd.value);
                if (ns !== null && ne !== null) {
                    c.startMs = ns;
                    c.endMs = Math.max(ns + 150, ne);
                }
                c.text = selText.value.trim();
                syncRawSrtFromCues();
                renderSrtCueTable();
                await synthesizeSingleSrtCue(selectedIdx, voice, parseFloat(tempRange.value));
                rebuildSrtMasterTimeline();
            });
        }

        return { render, onVideoLoaded, updatePlayhead, syncCueTextOnly };
    })();

    function triggerBlobDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    srtDownloadVideoBtn.addEventListener('click', () => {
        if (!srtExportedVideoUrl || !srtExportedVideoFilename) return;
        const a = document.createElement('a');
        a.href = srtExportedVideoUrl;
        a.download = srtExportedVideoFilename;
        a.click();
    });

    srtCancelExportBtn.addEventListener('click', () => {
        if (srtExportCancelFn) srtExportCancelFn();
    });

    srtExportVideoBtn.addEventListener('click', async () => {
        if (!srtVideoFile || !srtVideoUrl) {
            return setElStatus(srtExportStatus, 'Vui lòng tải lên file Video trước.', 'error');
        }
        if (!srtMasterWavBuffer) rebuildSrtMasterTimeline();
        if (!srtMasterWavBuffer) {
            return setElStatus(srtExportStatus, 'Chưa có file âm thanh WAV. Hãy bấm "▶ Tạo lồng tiếng SRT" trước.', 'error');
        }

        const origVol = parseFloat(srtVideoVol.value);
        const dubVol = parseFloat(srtDubVol.value);
        let cancelled = false;

        srtExportVideoBtn.disabled = true;
        srtCancelExportBtn.style.display = 'inline-flex';
        srtDownloadVideoBtn.style.display = 'none';
        srtExportProgressWrap.classList.add('visible');
        srtExportProgressFill.style.width = '0%';
        setElStatus(srtExportStatus, '⏳ Đang chuẩn bị trộn âm thanh WAV vào video...', 'info');

        let audioCtx = null;
        let offVideo = null;
        let recorder = null;
        let dubSource = null;

        try {
            offVideo = document.createElement('video');
            offVideo.src = srtVideoUrl;
            offVideo.playsInline = true;
            offVideo.preload = 'auto';
            offVideo.muted = (origVol <= 0.001);
            offVideo.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:16px;height:16px;opacity:0.01;pointer-events:none;';
            document.body.appendChild(offVideo);

            await new Promise((resolve, reject) => {
                offVideo.onloadedmetadata = resolve;
                offVideo.onerror = () => reject(new Error('Không đọc được định dạng video này trên trình duyệt.'));
            });

            const duration = offVideo.duration || 1;
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            audioCtx = new AudioCtx({ sampleRate: SAMPLE_RATE });
            const dest = audioCtx.createMediaStreamDestination();

            // Giọng lồng tiếng WAV 48kHz
            const dubAudioBuf = await audioCtx.decodeAudioData(srtMasterWavBuffer.slice(0));
            dubSource = audioCtx.createBufferSource();
            dubSource.buffer = dubAudioBuf;
            const dubGain = audioCtx.createGain();
            dubGain.gain.value = dubVol;
            dubSource.connect(dubGain);
            dubGain.connect(dest);

            // Âm thanh gốc của video (nếu người dùng kéo > 0%)
            if (origVol > 0.001) {
                const vidAudioSrc = audioCtx.createMediaElementSource(offVideo);
                const origGain = audioCtx.createGain();
                origGain.gain.value = origVol;
                vidAudioSrc.connect(origGain);
                origGain.connect(dest);
            }

            const capStream = typeof offVideo.captureStream === 'function'
                ? offVideo.captureStream()
                : (typeof offVideo.mozCaptureStream === 'function' ? offVideo.mozCaptureStream() : null);
            if (!capStream) {
                throw new Error('Trình duyệt không hỗ trợ captureStream() để xuất video. Hãy dùng Chrome/Edge mới nhất.');
            }

            const combinedTracks = [...capStream.getVideoTracks(), ...dest.stream.getAudioTracks()];
            const combinedStream = new MediaStream(combinedTracks);

            const mimeCandidates = [
                { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
                { mime: 'video/mp4', ext: 'mp4' },
                { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
                { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
                { mime: 'video/webm', ext: 'webm' }
            ];
            const chosen = mimeCandidates.find(c => MediaRecorder.isTypeSupported(c.mime)) || { mime: '', ext: 'webm' };
            const recOpts = chosen.mime
                ? { mimeType: chosen.mime, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 192_000 }
                : { videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 192_000 };

            const chunks = [];
            recorder = new MediaRecorder(combinedStream, recOpts);
            recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

            const stoppedPromise = new Promise((resolve) => { recorder.onstop = resolve; });

            srtExportCancelFn = () => {
                cancelled = true;
                try { offVideo.pause(); } catch (_) {}
                try { dubSource.stop(); } catch (_) {}
                try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (_) {}
            };

            offVideo.ontimeupdate = () => {
                const pct = Math.min(99, Math.round((offVideo.currentTime / duration) * 100));
                srtExportProgressFill.style.width = `${pct}%`;
                setElStatus(srtExportStatus, `🎬 Đang lồng giọng vào video: ${formatMsShort(offVideo.currentTime * 1000)} / ${formatMsShort(duration * 1000)} (${pct}%)...`, 'info');
            };

            const videoEnded = new Promise((resolve) => { offVideo.onended = resolve; });

            recorder.start(250);
            if (audioCtx.state === 'suspended') await audioCtx.resume();
            dubSource.start(audioCtx.currentTime);
            await offVideo.play();
            await videoEnded;

            try { dubSource.stop(); } catch (_) {}
            if (recorder.state !== 'inactive') recorder.stop();
            await stoppedPromise;

            if (cancelled) {
                setElStatus(srtExportStatus, 'Đã huỷ xuất video.', 'info');
                return;
            }

            srtExportProgressFill.style.width = '100%';
            const outBlob = new Blob(chunks, { type: chosen.mime || 'video/webm' });
            const baseName = srtVideoFile.name.replace(/\.[^.]+$/, '');
            const outName = `${baseName}_dubbed.${chosen.ext}`;

            if (srtExportedVideoUrl) URL.revokeObjectURL(srtExportedVideoUrl);
            srtExportedVideoUrl = URL.createObjectURL(outBlob);
            srtExportedVideoFilename = outName;
            srtDownloadVideoBtn.style.display = 'inline-flex';

            triggerBlobDownload(outBlob, outName);
            const mb = (outBlob.size / (1024 * 1024)).toFixed(2);
            setElStatus(srtExportStatus, `✅ Đã lồng giọng và xuất video "${outName}" (${mb} MB) thành công!`, 'ok');
        } catch (err) {
            if (!cancelled) {
                setElStatus(srtExportStatus, 'Lỗi xuất video: ' + err.message, 'error');
            }
        } finally {
            srtExportCancelFn = null;
            srtExportVideoBtn.disabled = false;
            srtCancelExportBtn.style.display = 'none';
            if (offVideo && offVideo.parentNode) offVideo.parentNode.removeChild(offVideo);
            if (audioCtx) { try { await audioCtx.close(); } catch (_) {} }
        }
    });

    // Khởi tạo bảng timeline từ SRT mẫu ban đầu
    loadSrtText(srtInput.value);
    if (typeof SrtTimeline !== 'undefined') SrtTimeline.render(true);

    // ==================== TAB 4: STORIES, SCRAPER & EPUB ====================
    let storySummaries = [];
    let localEpubs = [];
    let selectedStory = null;
    const storyListEl = document.getElementById('storyList');
    const storyStatusEl = document.getElementById('storyStatus');
    const newStoryModal = document.getElementById('newStoryModal');

    // Nhập file EPUB ngoài (chỉ parse & lưu trên máy user bằng IndexedDB, KHÔNG lưu vào DB)
    const importEpubFile = document.getElementById('importEpubFile');
    const importEpubBtn = document.getElementById('importEpubBtn');
    importEpubBtn.addEventListener('click', () => importEpubFile.click());
    importEpubFile.addEventListener('change', async () => {
        const file = importEpubFile.files[0];
        if (!file) return;
        importEpubBtn.disabled = true;
        importEpubBtn.textContent = '⏳ Đang đọc EPUB...';
        try {
            const form = new FormData();
            form.append('file', file);
            const res = await fetch(`${API_BASE}/api/epub/parse`, { method: 'POST', body: form });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Không đọc được file EPUB.');
            data.isLocalEpub = true;
            await LocalDB.putEpub(data);
            await loadStories(data.id);
            setElStatus(storyStatusEl, `✅ Đã thêm EPUB "${data.title}" (${data.chapters.length} chương) vào máy bạn — không lưu DB!`, 'ok');
        } catch (err) {
            alert('Lỗi nhập EPUB: ' + err.message);
        } finally {
            importEpubBtn.disabled = false;
            importEpubBtn.textContent = '📂 Thêm EPUB ngoài';
            importEpubFile.value = '';
        }
    });

    // Modal Thêm truyện
    const openNewStoryModal = () => newStoryModal.classList.add('open');
    const closeNewStoryModal = () => newStoryModal.classList.remove('open');
    document.getElementById('openNewStoryModalBtn').addEventListener('click', openNewStoryModal);
    document.getElementById('closeNewStoryModalBtn').addEventListener('click', closeNewStoryModal);
    document.getElementById('cancelNewStoryBtn').addEventListener('click', closeNewStoryModal);
    newStoryModal.addEventListener('click', (e) => { if (e.target === newStoryModal) closeNewStoryModal(); });
    document.getElementById('refreshStoriesBtn').addEventListener('click', () => loadStories());

    // Sub-tabs (Danh sách Chương & Đoạn Chat Gemini)
    function switchSubTab(sub) {
        document.querySelectorAll('#tab-stories .sub-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.subtab === sub));
        document.querySelectorAll('#tab-stories .sub-pane').forEach(p => p.classList.toggle('active', p.id === 'subpane-' + sub));
    }
    document.querySelectorAll('#tab-stories .sub-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchSubTab(btn.dataset.subtab));
    });

    // Gemini iframe controls
    function loadGeminiIframeUrl() {
        const input = document.getElementById('geminiIframeUrl');
        let url = input.value.trim();
        if (!url) return;
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        input.value = url;
        document.getElementById('geminiFrame').src = url;
    }
    document.getElementById('geminiIframeUrl').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            loadGeminiIframeUrl();
        }
    });
    document.getElementById('reloadGeminiBtn').addEventListener('click', loadGeminiIframeUrl);
    document.getElementById('openGeminiExtBtn').addEventListener('click', () => {
        let url = document.getElementById('geminiIframeUrl').value.trim();
        if (!url) return;
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        window.open(url, '_blank');
    });

    // Scraper preset selector
    document.getElementById('scrapeSelectorPreset').addEventListener('change', (e) => {
        document.getElementById('scrapeSelectorInput').value = e.target.value;
    });

    // Scraper action (Jsoup + Pako/reading-page.js decodeChapterContent)
    document.getElementById('scrapeBtn').addEventListener('click', async () => {
        const url = document.getElementById('scrapeUrlInput').value.trim();
        const selector = document.getElementById('scrapeSelectorInput').value.trim();
        const autoDetect = document.getElementById('autoDetectContainer').checked;
        if (!url) return setElStatus(storyStatusEl, 'Vui lòng nhập URL cần cào dữ liệu.', 'error');

        const btn = document.getElementById('scrapeBtn');
        btn.disabled = true;
        btn.textContent = '⏳ Đang cào...';
        try {
            const res = await fetch(`${API_BASE}/api/scrape`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url, selector, autoDetect })
            });
            const data = await res.json();
            if (!data.success) {
                setElStatus(storyStatusEl, data.errorMessage || 'Không thể cào dữ liệu từ URL này.', 'error');
                return;
            }

            if (data.rawEncodedData && typeof window.decodeChapterContent === 'function') {
                try {
                    const decodedHtml = window.decodeChapterContent(data.rawEncodedData);
                    if (decodedHtml) {
                        const tempDiv = document.createElement('div');
                        tempDiv.innerHTML = decodedHtml;
                        tempDiv.querySelectorAll('script, style, noscript, .aam-ad-container, [class*="aam-"], .carousel').forEach(el => el.remove());
                        const pList = Array.from(tempDiv.querySelectorAll('p, div'))
                            .map(p => p.innerText.trim())
                            .filter(t => t.length > 5);
                        const bodyText = pList.join('\n\n') || tempDiv.innerText.trim();
                        data.cleanText = bodyText;
                        data.charCount = bodyText.length;
                        data.wordCount = bodyText ? bodyText.split(/\s+/).length : 0;
                    }
                } catch (decodeErr) {
                    console.error('Lỗi decodeChapterContent:', decodeErr);
                }
            }

            const titleEl = document.getElementById('chapterTitleInput');
            const contentEl = document.getElementById('chapterContentInput');
            if (titleEl && data.title) titleEl.value = data.title;
            if (contentEl) {
                contentEl.value = (data.title ? data.title + '\n\n' : '') + (data.cleanText || '');
            }

            document.getElementById('scrapeTagBadge').textContent = data.targetTagUsed || 'auto';
            document.getElementById('scrapeStats').textContent = `${data.wordCount || 0} từ (${data.charCount || 0} ký tự)`;
            document.getElementById('scrapeResultBar').classList.add('visible');
            setElStatus(storyStatusEl, `✅ Đã cào xong từ ${data.domain || url}!`, 'ok');
        } catch (err) {
            setElStatus(storyStatusEl, 'Lỗi kết nối khi cào dữ liệu: ' + err.message, 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = '⬇ Cào ngay';
        }
    });

    document.getElementById('copyToGeminiBtn').addEventListener('click', () => {
        const title = document.getElementById('chapterTitleInput')?.value.trim() || '';
        const text = document.getElementById('chapterContentInput')?.value.trim() || '';
        if (!text) return setElStatus(storyStatusEl, 'Chưa có nội dung chương để sao chép.', 'error');
        const promptText = `Nội dung: "${title}"\n\n${text}\n\n---\nHãy biên tập/tóm tắt nội dung trên.`;
        navigator.clipboard.writeText(promptText).then(() => {
            switchSubTab('gemini');
            const btn = document.getElementById('copyToGeminiBtn');
            btn.textContent = '✅ Đã chép! Dán (Ctrl+V) vào Gemini';
            setTimeout(() => { btn.textContent = '✨ Chép nội dung vào Gemini'; }, 2500);
        });
    });

    async function loadStories(selectId = null) {
        try {
            localEpubs = await LocalDB.getAllEpubs();
            let dbStories = [];
            try {
                const res = await fetch(`${API_BASE}/api/stories`);
                if (res.ok) dbStories = await res.json();
            } catch (_) {}

            storySummaries = dbStories;
            const totalStories = storySummaries.length + localEpubs.length;
            document.getElementById('statStories').textContent = `${totalStories} truyện`;
            renderStoryList();
            populateReaderStorySelect();

            const allIds = [...storySummaries.map(s => String(s.id)), ...localEpubs.map(e => String(e.id))];
            const targetId = selectId || (selectedStory ? selectedStory.id : (allIds[0] || null));
            if (targetId && allIds.includes(String(targetId))) {
                await selectStory(targetId);
            } else {
                selectedStory = null;
                document.getElementById('storyEmptyHint').style.display = 'block';
                document.getElementById('storyDetailArea').style.display = 'none';
                document.getElementById('storyWorkArea').style.display = 'grid';
                document.getElementById('chapterEditorCard').style.display = 'flex';
            }
        } catch (_) {}
    }

    function renderStoryList() {
        storyListEl.innerHTML = '';
        if (!localEpubs.length && !storySummaries.length) {
            storyListEl.innerHTML = '<div style="color:var(--muted); font-size:0.84rem; padding:10px 0;">Chưa có truyện nào. Bấm "+ Thêm truyện mới" hoặc "📂 Thêm EPUB ngoài".</div>';
            return;
        }
        for (const e of localEpubs) {
            const div = document.createElement('div');
            div.className = 'story-item' + (selectedStory && String(selectedStory.id) === String(e.id) ? ' selected' : '');
            div.innerHTML = `<h4>📖 ${e.title}</h4><p>${e.author || 'Chưa rõ'} · ${e.chapters.length} chương · <span style="color:var(--success);">EPUB ngoài (máy bạn)</span></p>`;
            div.addEventListener('click', () => selectStory(e.id));
            storyListEl.appendChild(div);
        }
        for (const s of storySummaries) {
            const div = document.createElement('div');
            div.className = 'story-item' + (selectedStory && String(selectedStory.id) === String(s.id) ? ' selected' : '');
            const meta = `${s.author || 'Khuyết danh'}${s.genre ? ' • ' + s.genre : ''} · ${s.chapterCount} chương`;
            div.innerHTML = `<h4>${s.title}</h4><p>${meta}</p>`;
            div.addEventListener('click', () => selectStory(s.id));
            storyListEl.appendChild(div);
        }
    }

    async function selectStory(id) {
        const localFound = localEpubs.find(e => String(e.id) === String(id));
        if (localFound) {
            selectedStory = localFound;
        } else {
            const res = await fetch(`${API_BASE}/api/stories/${encodeURIComponent(id)}`);
            if (!res.ok) return;
            selectedStory = await res.json();
        }
        renderStoryList();

        const isLocal = Boolean(selectedStory.isLocalEpub);
        document.getElementById('storyEmptyHint').style.display = 'none';
        document.getElementById('storyDetailArea').style.display = 'block';
        document.getElementById('epubExportBar').style.display = isLocal ? 'none' : 'flex';
        document.getElementById('scraperCard').style.display = 'block';
        document.getElementById('storyWorkArea').style.display = 'grid';
        document.getElementById('chapterEditorCard').style.display = 'flex';

        document.getElementById('detailStoryTitle').textContent = (isLocal ? '📖 ' : '') + selectedStory.title;
        document.getElementById('detailStoryMeta').textContent =
            `Tác giả: ${selectedStory.author || 'Khuyết danh'}`
            + (selectedStory.genre ? `  |  Thể loại: ${selectedStory.genre}` : '')
            + (isLocal ? '  |  Lưu tạm trên máy bạn (không lưu DB)' : '');
        document.getElementById('detailStoryDesc').textContent = selectedStory.description || '';
        document.getElementById('detailChapterCount').textContent = selectedStory.chapters.length;

        const tbody = document.getElementById('chapterTableBody');
        tbody.innerHTML = '';
        if (!selectedStory.chapters.length) {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:var(--muted); padding:20px;">Truyện này chưa có chương nào. Hãy cào hoặc thêm chương bên trái.</td></tr>';
        } else {
            for (const ch of selectedStory.chapters) {
                const tr = document.createElement('tr');
                const lenText = ch.content ? `${ch.content.length.toLocaleString()} kt` : 'Lazy';
                tr.innerHTML = `
                    <td><strong>Ch. ${ch.chapterNumber}</strong></td>
                    <td>${ch.title}</td>
                    <td style="color:var(--muted); font-size:0.8rem;">${lenText}</td>
                    <td style="text-align:right; white-space:nowrap;"></td>
                `;
                const actionTd = tr.lastElementChild;

                const readBtn = document.createElement('button');
                readBtn.type = 'button';
                readBtn.className = 'btn-success btn-sm';
                readBtn.textContent = '▶';
                readBtn.title = 'Đọc & Nghe';
                readBtn.onclick = () => openChapterInReader(selectedStory.id, ch.id);
                actionTd.appendChild(readBtn);

                if (!isLocal) {
                    const editBtn = document.createElement('button');
                    editBtn.type = 'button';
                    editBtn.className = 'btn-secondary btn-sm';
                    editBtn.textContent = '✎';
                    editBtn.title = 'Sửa chương';
                    editBtn.style.marginLeft = '4px';
                    editBtn.onclick = () => startEditChapter(ch);

                    const delBtn = document.createElement('button');
                    delBtn.type = 'button';
                    delBtn.className = 'btn-danger btn-sm';
                    delBtn.textContent = '🗑';
                    delBtn.title = 'Xoá chương';
                    delBtn.style.marginLeft = '4px';
                    delBtn.onclick = async () => {
                        if (!confirm(`Xoá "${ch.title}"?`)) return;
                        await fetch(`${API_BASE}/api/stories/${encodeURIComponent(selectedStory.id)}/chapters/${encodeURIComponent(ch.id)}`, { method: 'DELETE' });
                        await loadStories(selectedStory.id);
                    };
                    actionTd.append(editBtn, delBtn);
                }
                tbody.appendChild(tr);
            }
        }
        if (!isLocal) resetChapterForm();
    }

    async function startEditChapter(ch) {
        document.getElementById('chapterFormTitle').textContent = `✎ Chỉnh sửa Chương ${ch.chapterNumber}`;
        document.getElementById('editChapterId').value = ch.id;
        document.getElementById('chapterNumInput').value = ch.chapterNumber;
        document.getElementById('chapterTitleInput').value = ch.title;
        document.getElementById('cancelChapterEditBtn').style.display = 'inline-flex';

        if (ch.content != null) {
            document.getElementById('chapterContentInput').value = ch.content;
            return;
        }
        document.getElementById('chapterContentInput').value = 'Đang tải nội dung chương...';
        try {
            const res = await fetch(`${API_BASE}/api/stories/${encodeURIComponent(selectedStory.id)}/chapters/${encodeURIComponent(ch.id)}`);
            if (!res.ok) throw new Error('Không tải được nội dung chương.');
            const full = await res.json();
            document.getElementById('chapterContentInput').value = full.content || '';
        } catch (err) {
            document.getElementById('chapterContentInput').value = '';
            setElStatus(storyStatusEl, err.message, 'error');
        }
    }

    function resetChapterForm() {
        document.getElementById('chapterFormTitle').textContent = '➕ Thêm Chương Mới';
        document.getElementById('editChapterId').value = '';
        const nextNum = selectedStory && selectedStory.chapters.length
            ? Math.max(...selectedStory.chapters.map(c => c.chapterNumber)) + 1 : 1;
        document.getElementById('chapterNumInput').value = nextNum;
        document.getElementById('chapterTitleInput').value = '';
        document.getElementById('chapterContentInput').value = '';
        document.getElementById('cancelChapterEditBtn').style.display = 'none';
    }

    document.getElementById('cancelChapterEditBtn').addEventListener('click', resetChapterForm);

    document.getElementById('createStoryBtn').addEventListener('click', async () => {
        const title = document.getElementById('storyTitleInput').value.trim();
        const author = document.getElementById('storyAuthorInput').value.trim();
        const genre = document.getElementById('storyGenreInput').value.trim();
        const description = document.getElementById('storyDescInput').value.trim();
        if (!title) return alert('Vui lòng nhập tên truyện.');
        const res = await fetch(`${API_BASE}/api/stories`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, author, genre, description })
        });
        if (!res.ok) return alert('Không tạo được truyện.');
        const created = await res.json();
        document.getElementById('storyTitleInput').value = '';
        document.getElementById('storyAuthorInput').value = '';
        document.getElementById('storyGenreInput').value = '';
        document.getElementById('storyDescInput').value = '';
        closeNewStoryModal();
        await loadStories(created.id);
    });

    document.getElementById('deleteStoryBtn').addEventListener('click', async () => {
        if (!selectedStory) return;
        const msg = selectedStory.isLocalEpub
            ? `Xoá truyện EPUB "${selectedStory.title}" khỏi máy bạn?`
            : `Xoá toàn bộ truyện "${selectedStory.title}" khỏi Oracle DB?`;
        if (!confirm(msg)) return;
        if (selectedStory.isLocalEpub) {
            await LocalDB.deleteEpub(selectedStory.id);
        } else {
            await fetch(`${API_BASE}/api/stories/${encodeURIComponent(selectedStory.id)}`, { method: 'DELETE' });
        }
        selectedStory = null;
        await loadStories();
    });

    document.getElementById('saveChapterBtn').addEventListener('click', async () => {
        if (!selectedStory) return;
        const payload = {
            id: document.getElementById('editChapterId').value ? Number(document.getElementById('editChapterId').value) : null,
            chapterNumber: parseInt(document.getElementById('chapterNumInput').value || '0', 10) || null,
            title: document.getElementById('chapterTitleInput').value.trim(),
            content: document.getElementById('chapterContentInput').value.trim()
        };
        const res = await fetch(`${API_BASE}/api/stories/${encodeURIComponent(selectedStory.id)}/chapters`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) return setElStatus(storyStatusEl, data.error || 'Lỗi lưu chương.', 'error');
        setElStatus(storyStatusEl, `✅ Đã lưu "${data.title}".`, 'ok');
        await loadStories(selectedStory.id);
    });

    document.getElementById('exportEpubBtn').addEventListener('click', () => {
        if (!selectedStory) return;
        const from = document.getElementById('epubFrom').value.trim();
        const to = document.getElementById('epubTo').value.trim();
        const params = new URLSearchParams();
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        const qs = params.toString() ? '?' + params.toString() : '';
        window.location.href = `${API_BASE}/api/stories/${encodeURIComponent(selectedStory.id)}/epub${qs}`;
    });

    document.getElementById('openInReaderBtn').addEventListener('click', () => {
        if (selectedStory) openChapterInReader(selectedStory.id, selectedStory.chapters[0]?.id || null);
    });

    // ==================== TAB 5: STORY READER (HIGHLIGHT + AUTO-NEXT + CACHE) ====================
    const readerStorySelect = document.getElementById('readerStorySelect');
    const readerChapterSelect = document.getElementById('readerChapterSelect');
    const readerVoiceSelect = document.getElementById('readerVoiceSelect');
    const readerStyleSelect = document.getElementById('readerStyleSelect');
    if (readerStyleSelect) {
        const savedStyle = localStorage.getItem('reader_style');
        if (savedStyle) readerStyleSelect.value = savedStyle;
        readerStyleSelect.addEventListener('change', () => {
            localStorage.setItem('reader_style', readerStyleSelect.value);
            readerBuffers.forEach(u => URL.revokeObjectURL(u));
            readerBuffers.clear();
        });
    }
    const readerAudio = document.getElementById('readerAudio');
    const readerCanvas = document.getElementById('readerCanvas');
    const readerStatus = document.getElementById('readerStatus');
    const readerPlayBtn = document.getElementById('readerPlayBtn');
    const readerStopBtn = document.getElementById('readerStopBtn');
    const readerSpeed = document.getElementById('readerSpeed');
    const readerFontSize = document.getElementById('readerFontSize');
    const readerTheme = document.getElementById('readerTheme');
    const readerAutoNext = document.getElementById('readerAutoNext');

    let readerStory = null;
    let readerChapter = null;
    let readerParas = [];
    let readerAbort = null;
    let readerBuffers = new Map(); // idx -> objectUrl
    let readerPlayingIdx = -1;
    let readerRunning = false;

    function populateReaderStorySelect() {
        const prev = readerStorySelect.value || localStorage.getItem('reader_story');
        readerStorySelect.innerHTML = '';

        if (localEpubs.length) {
            const grp = document.createElement('optgroup');
            grp.label = `EPUB ngoài trên máy bạn (${localEpubs.length})`;
            for (const e of localEpubs) {
                const opt = document.createElement('option');
                opt.value = e.id;
                opt.textContent = `📖 ${e.title} (${e.chapters.length} ch)`;
                grp.appendChild(opt);
            }
            readerStorySelect.appendChild(grp);
        }
        if (storySummaries.length) {
            const grp = document.createElement('optgroup');
            grp.label = `Truyện trong Oracle DB (${storySummaries.length})`;
            for (const s of storySummaries) {
                const opt = document.createElement('option');
                opt.value = s.id;
                opt.textContent = `🗄️ ${s.title} (${s.chapterCount} ch)`;
                grp.appendChild(opt);
            }
            readerStorySelect.appendChild(grp);
        }

        const allIds = [...localEpubs.map(e => String(e.id)), ...storySummaries.map(s => String(s.id))];
        if (prev && allIds.includes(String(prev))) readerStorySelect.value = prev;
        if (readerStorySelect.value) loadReaderStory(readerStorySelect.value);
    }

    async function loadReaderStory(storyId, preferredChId = null) {
        const localFound = localEpubs.find(e => String(e.id) === String(storyId));
        if (localFound) {
            readerStory = localFound;
        } else {
            const res = await fetch(`${API_BASE}/api/stories/${encodeURIComponent(storyId)}`);
            if (!res.ok) return;
            readerStory = await res.json();
        }
        localStorage.setItem('reader_story', String(storyId));

        readerChapterSelect.innerHTML = '';
        for (const ch of readerStory.chapters) {
            const opt = document.createElement('option');
            opt.value = ch.id;
            opt.textContent = `#${ch.chapterNumber} — ${ch.title}`;
            readerChapterSelect.appendChild(opt);
        }
        const savedCh = preferredChId || localStorage.getItem('reader_ch_' + storyId);
        if (savedCh && readerStory.chapters.some(c => String(c.id) === String(savedCh))) {
            readerChapterSelect.value = savedCh;
        }
        renderReaderChapter();
    }

    function openChapterInReader(storyId, chapterId) {
        switchTab('reader');
        readerStorySelect.value = storyId;
        loadReaderStory(storyId, chapterId);
    }

    function stopReader() {
        readerRunning = false;
        if (readerAbort) { readerAbort.abort(); readerAbort = null; }
        readerAudio.pause();
        readerPlayBtn.style.display = 'inline-flex';
        readerStopBtn.style.display = 'none';
    }

    function clearReaderUrls() {
        readerBuffers.forEach(url => URL.revokeObjectURL(url));
        readerBuffers.clear();
    }

    async function renderReaderChapter() {
        stopReader();
        clearReaderUrls();
        readerPlayingIdx = -1;
        if (!readerStory || !readerStory.chapters.length) {
            readerCanvas.innerHTML = '<div style="color:var(--muted); text-align:center; padding:40px 0;">Truyện này chưa có chương nào.</div>';
            return;
        }
        const metaCh = readerStory.chapters.find(c => String(c.id) === String(readerChapterSelect.value)) || readerStory.chapters[0];
        localStorage.setItem('reader_ch_' + readerStory.id, String(metaCh.id));

        // Nếu chưa có content (truyện trong Oracle DB chỉ load metadata danh sách chương) -> tải riêng chương được chọn
        let fullContent = metaCh.content;
        if (fullContent == null && !readerStory.isLocalEpub) {
            readerCanvas.innerHTML = `<h3 class="reader-ch-title">${metaCh.title}</h3><div style="color:var(--muted); padding:20px 0;">⏳ Đang tải nội dung chương...</div>`;
            setElStatus(readerStatus, `Đang tải nội dung "${metaCh.title}"...`, 'info');
            try {
                const res = await fetch(`${API_BASE}/api/stories/${encodeURIComponent(readerStory.id)}/chapters/${encodeURIComponent(metaCh.id)}`);
                if (!res.ok) throw new Error('Không tải được nội dung chương.');
                const detail = await res.json();
                fullContent = detail.content || '';
                metaCh.content = fullContent; // Cache nhẹ trong phiên hiện tại
            } catch (err) {
                readerCanvas.innerHTML = `<div style="color:var(--danger); padding:20px 0;">${err.message}</div>`;
                setElStatus(readerStatus, err.message, 'error');
                return;
            }
        }
        readerChapter = metaCh;

        readerParas = (fullContent || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        readerCanvas.innerHTML = `<h3 class="reader-ch-title">${readerChapter.title}</h3>`;
        readerParas.forEach((p, idx) => {
            const el = document.createElement('p');
            el.className = 'reader-para';
            el.id = `rpara-${idx}`;
            el.textContent = p;
            el.style.fontSize = readerFontSize.value + 'px';
            el.addEventListener('click', () => startReaderFrom(idx));
            readerCanvas.appendChild(el);
        });
        setElStatus(readerStatus, `Sẵn sàng đọc "${readerChapter.title}" (${readerParas.length} đoạn). Bấm đoạn bất kỳ hoặc bấm Bắt đầu nghe.`, 'info');
    }

    async function startReaderFrom(startIdx = 0) {
        if (!readerParas.length) return;
        const voice = readerVoiceSelect.value;
        if (!voice) return setElStatus(readerStatus, 'Vui lòng chọn giọng đọc.', 'error');

        stopReader();
        readerRunning = true;
        readerAbort = new AbortController();
        readerPlayBtn.style.display = 'none';
        readerStopBtn.style.display = 'inline-flex';
        localStorage.setItem('reader_voice', voice);

        const temp = parseFloat(tempRange.value);
        const readerStyle = readerStyleSelect ? readerStyleSelect.value : 'doc_truyen';
        const signal = readerAbort.signal;
        const inFlight = new Map(); // idx -> Promise<string> (tránh gọi trùng đoạn đang tải)
        let prefetchedCount = 0;

        const ensureAudio = (idx) => {
            if (readerBuffers.has(idx)) return Promise.resolve(readerBuffers.get(idx));
            if (inFlight.has(idx)) return inFlight.get(idx);

            const task = (async () => {
                try {
                    const { arrayBuffer } = await fetchTtsWithCache(readerParas[idx], voice, temp, signal, readerStyle);
                    if (signal.aborted || !readerRunning) throw new DOMException('Aborted', 'AbortError');
                    const url = URL.createObjectURL(new Blob([arrayBuffer], { type: 'audio/wav' }));
                    readerBuffers.set(idx, url);
                    const pEl = document.getElementById(`rpara-${idx}`);
                    if (pEl) pEl.classList.add('cached');
                    return url;
                } finally {
                    inFlight.delete(idx);
                }
            })();

            inFlight.set(idx, task);
            return task;
        };

        // Luồng nạp cuốn chiếu liên tục: tải xong 1 dòng -> lập tức tải tiếp dòng sau đến hết chương
        const runContinuousPrefetch = async (fromIdx) => {
            for (let j = fromIdx; j < readerParas.length; j++) {
                if (!readerRunning || signal.aborted) return;
                if (readerBuffers.has(j)) {
                    prefetchedCount = Math.max(prefetchedCount, j + 1);
                    continue;
                }
                try {
                    await ensureAudio(j);
                    prefetchedCount = Math.max(prefetchedCount, j + 1);
                    if (readerRunning && !signal.aborted && readerPlayingIdx >= 0) {
                        const readyAhead = Math.max(0, prefetchedCount - (readerPlayingIdx + 1));
                        setElStatus(
                            readerStatus,
                            `Đang đọc đoạn ${readerPlayingIdx + 1}/${readerParas.length}`
                                + (readyAhead > 0 ? ` · Đã nạp sẵn trước ${readyAhead} đoạn` : ''),
                            'info'
                        );
                    }
                } catch (e) {
                    if (e.name === 'AbortError' || !readerRunning || signal.aborted) return;
                }
            }
        };

        let prefetchStarted = false;

        for (let i = startIdx; i < readerParas.length; i++) {
            if (!readerRunning || signal.aborted) return;
            highlightReaderPara(i);
            const readyAheadBefore = Math.max(0, prefetchedCount - (i + 1));
            setElStatus(
                readerStatus,
                `Đang đọc đoạn ${i + 1}/${readerParas.length}`
                    + (readyAheadBefore > 0 ? ` · Đã nạp sẵn trước ${readyAheadBefore} đoạn` : '...'),
                'info'
            );
            try {
                const url = await ensureAudio(i);
                if (!readerRunning || signal.aborted) return;

                // Ngay khi dòng đầu tiên load xong -> kích hoạt luồng tải nối tiếp toàn bộ các dòng sau
                if (!prefetchStarted) {
                    prefetchStarted = true;
                    prefetchedCount = Math.max(prefetchedCount, i + 1);
                    runContinuousPrefetch(i + 1);
                }

                await playAudioPromise(readerAudio, url, parseFloat(readerSpeed.value));
            } catch (err) {
                if (err.name === 'AbortError' || !readerRunning) return;
                setElStatus(readerStatus, `Lỗi đoạn ${i + 1}: ${err.message}`, 'error');
                stopReader();
                return;
            }
        }

        if (readerRunning && readerAutoNext.checked) {
            const curIdx = readerStory.chapters.findIndex(c => c.id === readerChapter.id);
            if (curIdx >= 0 && curIdx + 1 < readerStory.chapters.length) {
                readerChapterSelect.value = readerStory.chapters[curIdx + 1].id;
                await renderReaderChapter();
                startReaderFrom(0);
                return;
            }
        }
        setElStatus(readerStatus, `✅ Đã đọc xong "${readerChapter.title}".`, 'ok');
        stopReader();
    }

    function highlightReaderPara(idx) {
        if (readerPlayingIdx >= 0) {
            const oldEl = document.getElementById(`rpara-${readerPlayingIdx}`);
            if (oldEl) oldEl.classList.remove('active');
        }
        readerPlayingIdx = idx;
        const el = document.getElementById(`rpara-${idx}`);
        if (el) {
            el.classList.add('active');
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }

    function playAudioPromise(audioEl, src, rate) {
        return new Promise((resolve) => {
            audioEl.src = src;
            audioEl.playbackRate = rate;
            const onEnd = () => { cleanup(); resolve(); };
            const onErr = () => { cleanup(); resolve(); };
            const cleanup = () => {
                audioEl.removeEventListener('ended', onEnd);
                audioEl.removeEventListener('error', onErr);
            };
            audioEl.addEventListener('ended', onEnd);
            audioEl.addEventListener('error', onErr);
            audioEl.play().catch(() => { cleanup(); resolve(); });
        });
    }

    readerStorySelect.addEventListener('change', () => loadReaderStory(readerStorySelect.value));
    readerChapterSelect.addEventListener('change', renderReaderChapter);
    readerPlayBtn.addEventListener('click', () => startReaderFrom(Math.max(0, readerPlayingIdx)));
    readerStopBtn.addEventListener('click', stopReader);
    readerSpeed.addEventListener('change', () => { readerAudio.playbackRate = parseFloat(readerSpeed.value); });
    readerFontSize.addEventListener('change', () => {
        document.querySelectorAll('.reader-para').forEach(p => p.style.fontSize = readerFontSize.value + 'px');
    });
    readerTheme.addEventListener('change', () => {
        readerCanvas.className = 'reader-canvas ' + readerTheme.value;
    });
    document.getElementById('readerPrevChBtn').addEventListener('click', () => {
        if (!readerStory || !readerChapter) return;
        const i = readerStory.chapters.findIndex(c => c.id === readerChapter.id);
        if (i > 0) { readerChapterSelect.value = readerStory.chapters[i - 1].id; renderReaderChapter(); }
    });
    document.getElementById('readerNextChBtn').addEventListener('click', () => {
        if (!readerStory || !readerChapter) return;
        const i = readerStory.chapters.findIndex(c => c.id === readerChapter.id);
        if (i >= 0 && i + 1 < readerStory.chapters.length) { readerChapterSelect.value = readerStory.chapters[i + 1].id; renderReaderChapter(); }
    });

    // ==================== TAB 6: VOICES, CLONE & CACHE ====================
    const cloneName = document.getElementById('cloneName');
    const cloneDesc = document.getElementById('cloneDesc');
    const cloneFile = document.getElementById('cloneFile');
    const cloneBtn = document.getElementById('cloneBtn');
    const cloneStatus = document.getElementById('cloneStatus');
    const savedVoiceListEl = document.getElementById('savedVoiceList');
    const cacheStatusEl = document.getElementById('cacheStatus');

    function renderSavedVoicesList() {
        const saved = allVoices.filter(v => v.isSaved);
        savedVoiceListEl.innerHTML = '';
        if (!saved.length) {
            savedVoiceListEl.innerHTML = '<div style="color:var(--muted); font-size:0.84rem;">Chưa có giọng tự lưu nào.</div>';
            return;
        }
        for (const v of saved) {
            const row = document.createElement('div');
            row.className = 'line-item';
            const srcBadge = v.isLocal ? '💻 máy bạn' : '🖥️ server';
            row.innerHTML = `<span class="line-text">💾 <strong>${v.id}</strong> ${v.description ? '— ' + v.description : ''} <small style="color:var(--muted);">(${srcBadge})</small></span>`;
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn-danger btn-sm';
            del.textContent = 'Xoá';
            del.onclick = async () => {
                if (!confirm(`Xoá giọng "${v.id}"?`)) return;
                if (v.isLocal) {
                    await LocalDB.deleteVoice(v.id);
                } else {
                    await fetch(`${API_BASE}/api/voices/${encodeURIComponent(v.id)}`, { method: 'DELETE' });
                }
                await loadVoices();
            };
            row.appendChild(del);
            savedVoiceListEl.appendChild(row);
        }
    }

    async function convertAudioBytesToWavBlob(arrayBuffer, targetRate = SAMPLE_RATE) {
        // Nếu đã là WAV RIFF hợp lệ thì giữ nguyên nếu là PCM 16-bit, còn lại (MP3/OGG/M4A...) decode qua WebAudio
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioCtx();
        try {
            const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
            const numCh = decoded.numberOfChannels || 1;
            const len = decoded.length;
            const mono = new Float32Array(len);
            for (let ch = 0; ch < numCh; ch++) {
                const chData = decoded.getChannelData(ch);
                for (let i = 0; i < len; i++) mono[i] += chData[i] / numCh;
            }
            const resampled = resampleFloat32(mono, decoded.sampleRate, targetRate);
            const wavBuf = encodeMonoWav16(resampled, targetRate);
            return new Blob([wavBuf], { type: 'audio/wav' });
        } finally {
            try { await ctx.close(); } catch (_) {}
        }
    }

    async function enrollWavBlobAndSaveLocally(name, description, gender, wavBlob, denoise = true) {
        const form = new FormData();
        form.append('name', name);
        form.append('description', description || '');
        form.append('denoise', denoise ? 'true' : 'false');
        form.append('file', wavBlob, 'sample.wav');
        const res = await fetch(`${API_BASE}/api/voices/clone`, { method: 'POST', body: form });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Clone thất bại');

        await LocalDB.putVoice({
            id: data.id,
            name: data.id,
            description: data.description || description || 'giọng đã lưu',
            gender: gender || '',
            isSaved: true,
            isLocal: true,
            engine: 'vieoffine',
            speaker_emb: data.speaker_emb,
            codes: data.codes
        });
        return data;
    }

    cloneBtn.addEventListener('click', async () => {
        const name = cloneName.value.trim();
        const file = cloneFile.files[0];
        if (!name) return setElStatus(cloneStatus, 'Vui lòng nhập tên giọng mới.', 'error');
        if (!file) return setElStatus(cloneStatus, 'Vui lòng chọn file âm thanh mẫu.', 'error');

        const useDenoise = document.getElementById('cloneDenoiseChk')?.checked ?? true;
        cloneBtn.disabled = true;
        setElStatus(cloneStatus, useDenoise
            ? 'Đang lọc tạp âm AI (denoiser.onnx) & trích xuất đặc trưng giọng bằng Java 17 ONNX...'
            : 'Đang trích xuất đặc trưng giọng nói bằng Java 17 ONNX...', 'info');
        const t0 = performance.now();
        try {
            const rawBytes = await file.arrayBuffer();
            const wavBlob = await convertAudioBytesToWavBlob(rawBytes);
            const data = await enrollWavBlobAndSaveLocally(name, cloneDesc.value.trim(), '', wavBlob, useDenoise);

            setElStatus(cloneStatus, `✅ Đã clone${data.denoised ? ' (đã lọc tạp âm AI)' : ''} & lưu giọng "${data.id}" trên máy bạn (${((performance.now() - t0) / 1000).toFixed(2)}s)!`, 'ok');
            cloneName.value = '';
            cloneDesc.value = '';
            cloneFile.value = '';
            await loadVoices(data.id);
        } catch (err) {
            setElStatus(cloneStatus, err.message, 'error');
        } finally {
            cloneBtn.disabled = false;
        }
    });

    // ==================== CÔNG CỤ LỌC TẠP ÂM AI (denoiser.onnx 48 kHz) ====================
    const denoiseFileInput = document.getElementById('denoiseFileInput');
    const denoiseRunBtn = document.getElementById('denoiseRunBtn');
    const denoiseDownloadBtn = document.getElementById('denoiseDownloadBtn');
    const denoiseStatus = document.getElementById('denoiseStatus');
    const denoiseCompareBox = document.getElementById('denoiseCompareBox');
    const denoiseOrigAudio = document.getElementById('denoiseOrigAudio');
    const denoiseCleanAudio = document.getElementById('denoiseCleanAudio');
    let denoiseOrigUrl = null;
    let denoiseCleanUrl = null;
    let denoiseCleanBuf = null;
    let denoiseOutName = 'vieoffine-denoised.wav';

    if (denoiseRunBtn) {
        denoiseRunBtn.addEventListener('click', async () => {
            const file = denoiseFileInput.files[0];
            if (!file) return setElStatus(denoiseStatus, 'Vui lòng chọn file âm thanh cần lọc tạp âm.', 'error');
            denoiseRunBtn.disabled = true;
            denoiseDownloadBtn.style.display = 'none';
            setElStatus(denoiseStatus, '⏳ Đang giải mã audio & chạy lọc tạp âm AI 48 kHz (denoiser.onnx)...', 'info');
            const t0 = performance.now();
            try {
                const rawBytes = await file.arrayBuffer();
                const wavBlob = await convertAudioBytesToWavBlob(rawBytes);
                if (denoiseOrigUrl) URL.revokeObjectURL(denoiseOrigUrl);
                denoiseOrigUrl = URL.createObjectURL(wavBlob);
                denoiseOrigAudio.src = denoiseOrigUrl;

                const form = new FormData();
                form.append('file', wavBlob, 'input.wav');
                const res = await fetch(`${API_BASE}/api/audio/denoise`, { method: 'POST', body: form });
                if (!res.ok) {
                    let msg = 'Lỗi lọc tạp âm AI';
                    try { msg = (await res.json()).error || msg; } catch (_) {}
                    throw new Error(msg);
                }
                denoiseCleanBuf = await res.arrayBuffer();
                if (denoiseCleanUrl) URL.revokeObjectURL(denoiseCleanUrl);
                denoiseCleanUrl = URL.createObjectURL(new Blob([denoiseCleanBuf], { type: 'audio/wav' }));
                denoiseCleanAudio.src = denoiseCleanUrl;
                denoiseOutName = file.name.replace(/\.[^.]+$/, '') + '_denoised_48k.wav';

                denoiseCompareBox.style.display = 'grid';
                denoiseDownloadBtn.style.display = 'inline-flex';
                setElStatus(denoiseStatus, `✅ Đã lọc tạp âm AI xong trong ${((performance.now() - t0) / 1000).toFixed(2)}s! Nghe so sánh bên dưới hoặc tải về.`, 'ok');
            } catch (err) {
                setElStatus(denoiseStatus, err.message, 'error');
            } finally {
                denoiseRunBtn.disabled = false;
            }
        });

        denoiseDownloadBtn.addEventListener('click', () => {
            if (denoiseCleanBuf) triggerDownload(denoiseCleanBuf, denoiseOutName);
        });
    }

    // ==================== KHO GIỌNG MẪU (voice-catalog-v4.json) ====================
    const catalogSearchInput = document.getElementById('catalogSearchInput');
    const catalogProviderFilter = document.getElementById('catalogProviderFilter');
    const catalogGenderFilter = document.getElementById('catalogGenderFilter');
    const catalogRegionFilter = document.getElementById('catalogRegionFilter');
    const catalogTableBody = document.getElementById('catalogTableBody');
    const catalogCountBadge = document.getElementById('catalogCountBadge');
    const catalogStatus = document.getElementById('catalogStatus');
    const catalogPreviewAudio = document.getElementById('catalogPreviewAudio');
    const catalogLoadMoreBtn = document.getElementById('catalogLoadMoreBtn');
    const importCatalogFile = document.getElementById('importCatalogFile');

    let voiceCatalog = [];
    let catalogVisibleLimit = 60;

    function normalizeProviderLabel(p) {
        if (p === '11lab') return '11Lab';
        if (p === 'mimax') return 'Mimax';
        if (p === 'vbee') return 'Vbee';
        return 'VieOffine';
    }

    function normalizeRegionLabel(r) {
        if (r === 'north') return 'Miền Bắc';
        if (r === 'south') return 'Miền Nam';
        if (r === 'central') return 'Miền Trung';
        return r || '';
    }

    function getFilteredCatalog() {
        const q = (catalogSearchInput?.value || '').trim().toLowerCase();
        const prov = catalogProviderFilter?.value || '';
        const g = catalogGenderFilter?.value || '';
        const r = catalogRegionFilter?.value || '';
        return voiceCatalog.filter(v => {
            if (prov && (v.provider || 'vieoffine') !== prov) return false;
            if (g && (v.gender || '').toLowerCase() !== g) return false;
            if (r && (v.region || '').toLowerCase() !== r) return false;
            if (q) {
                const hay = [
                    v.name, v.id, v.description,
                    normalizeRegionLabel(v.region),
                    normalizeProviderLabel(v.provider),
                    v.accent, v.useCase, v.age, v.category, v.lang, v.langRaw, v.gender
                ].filter(Boolean).join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderVoiceCatalog() {
        if (!catalogTableBody) return;
        const filtered = getFilteredCatalog();
        catalogCountBadge.textContent = filtered.length;
        catalogTableBody.innerHTML = '';

        if (!filtered.length) {
            catalogTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:var(--muted); padding:20px;">Không tìm thấy giọng nào phù hợp.</td></tr>';
            catalogLoadMoreBtn.style.display = 'none';
            return;
        }

        const slice = filtered.slice(0, catalogVisibleLimit);
        slice.forEach((v) => {
            const displayName = (v.name || v.id || '').trim();
            const alreadyLocal = voiceMap.has(displayName) && voiceMap.get(displayName)?.isLocal;
            const genderLabel = v.gender === 'female' ? '👩 Nữ' : (v.gender === 'male' ? '👨 Nam' : '');
            const regionLabel = normalizeRegionLabel(v.region);
            const sampleUrl = v.sampleUrl || (v.sampleAudioUrl ? 'https://api.vieneu.io' + v.sampleAudioUrl : '');

            const tr = document.createElement('tr');
            const provBadge = `<span class="vp-badge new" style="margin-left:4px;">${normalizeProviderLabel(v.provider)}</span>`;
            tr.innerHTML = `
                <td><strong>${displayName}</strong>${provBadge}${alreadyLocal ? ' <span class="srt-badge ok" style="margin-left:4px;">Đã lưu</span>' : ''}</td>
                <td style="font-size:0.8rem; color:var(--muted); white-space:nowrap;">${genderLabel}${regionLabel ? ' · ' + regionLabel : ''}</td>
                <td style="font-size:0.82rem; color:#cbd5e1;">${v.description || ''}</td>
                <td style="text-align:right; white-space:nowrap;"></td>
            `;
            const actTd = tr.lastElementChild;

            const playBtn = document.createElement('button');
            playBtn.type = 'button';
            playBtn.className = 'btn-secondary btn-sm';
            playBtn.textContent = '▶ Nghe mẫu';
            playBtn.disabled = !sampleUrl;
            playBtn.onclick = () => {
                if (!sampleUrl) return;
                catalogPreviewAudio.style.display = 'block';
                catalogPreviewAudio.src = `${API_BASE}/api/voices/catalog/sample?url=${encodeURIComponent(sampleUrl)}`;
                catalogPreviewAudio.play().catch(() => {});
                setElStatus(catalogStatus, `Đang phát mẫu giọng "${displayName}"...`, 'info');
            };

            const cloneOneBtn = document.createElement('button');
            cloneOneBtn.type = 'button';
            cloneOneBtn.className = alreadyLocal ? 'btn-secondary btn-sm' : 'btn-primary btn-sm';
            cloneOneBtn.textContent = alreadyLocal ? '↻ Clone lại' : '🧬 Clone giọng này';
            cloneOneBtn.style.marginLeft = '6px';
            cloneOneBtn.disabled = !sampleUrl;
            cloneOneBtn.onclick = async () => {
                if (!sampleUrl) return;
                cloneOneBtn.disabled = true;
                const oldText = cloneOneBtn.textContent;
                cloneOneBtn.textContent = '⏳ Đang clone...';
                setElStatus(catalogStatus, `⏳ Đang tải mẫu âm thanh "${displayName}" và trích xuất giọng bằng ONNX...`, 'info');
                const t0 = performance.now();
                try {
                    const sRes = await fetch(`${API_BASE}/api/voices/catalog/sample?url=${encodeURIComponent(sampleUrl)}`);
                    if (!sRes.ok) {
                        let msg = `Không tải được audio mẫu (HTTP ${sRes.status})`;
                        try { msg = (await sRes.json()).error || msg; } catch (_) {}
                        throw new Error(msg);
                    }
                    const sampleBytes = await sRes.arrayBuffer();
                    const wavBlob = await convertAudioBytesToWavBlob(sampleBytes);
                    const safeName = displayName.slice(0, 40);
                    const data = await enrollWavBlobAndSaveLocally(safeName, v.description || '', v.gender || '', wavBlob);

                    setElStatus(catalogStatus, `✅ Đã clone & lưu giọng "${data.id}" vào máy bạn (${((performance.now() - t0) / 1000).toFixed(2)}s)! Dùng được ngay ở tất cả các tab.`, 'ok');
                    await loadVoices(data.id);
                    renderVoiceCatalog();
                } catch (err) {
                    setElStatus(catalogStatus, `Lỗi clone "${displayName}": ${err.message}`, 'error');
                    cloneOneBtn.disabled = false;
                    cloneOneBtn.textContent = oldText;
                }
            };

            actTd.append(playBtn, cloneOneBtn);
            catalogTableBody.appendChild(tr);
        });

        if (filtered.length > catalogVisibleLimit) {
            catalogLoadMoreBtn.style.display = 'inline-flex';
            catalogLoadMoreBtn.textContent = `Xem thêm (${filtered.length - catalogVisibleLimit} giọng còn lại)...`;
        } else {
            catalogLoadMoreBtn.style.display = 'none';
        }
    }

    async function loadVoiceCatalog() {
        try {
            const res = await fetch(`${API_BASE}/api/voices/catalog`);
            if (!res.ok) return;
            const list = await res.json();
            if (Array.isArray(list)) {
                voiceCatalog = list;
                catalogVisibleLimit = 60;
                renderVoiceCatalog();
            }
        } catch (_) {}
    }

    if (catalogSearchInput) {
        catalogSearchInput.addEventListener('input', () => { catalogVisibleLimit = 60; renderVoiceCatalog(); });
        if (catalogProviderFilter) catalogProviderFilter.addEventListener('change', () => { catalogVisibleLimit = 60; renderVoiceCatalog(); });
        catalogGenderFilter.addEventListener('change', () => { catalogVisibleLimit = 60; renderVoiceCatalog(); });
        catalogRegionFilter.addEventListener('change', () => { catalogVisibleLimit = 60; renderVoiceCatalog(); });
        catalogLoadMoreBtn.addEventListener('click', () => { catalogVisibleLimit += 60; renderVoiceCatalog(); });
        document.getElementById('importCatalogBtn').addEventListener('click', () => importCatalogFile.click());
        importCatalogFile.addEventListener('change', async () => {
            const file = importCatalogFile.files[0];
            if (!file) return;
            try {
                const parsed = JSON.parse(await file.text());
                if (!Array.isArray(parsed)) throw new Error('File catalog phải là mảng JSON các giọng mẫu.');
                voiceCatalog = parsed;
                catalogVisibleLimit = 60;
                renderVoiceCatalog();
                setElStatus(catalogStatus, `✅ Đã nạp ${voiceCatalog.length} giọng mẫu từ "${file.name}".`, 'ok');
            } catch (err) {
                setElStatus(catalogStatus, 'Lỗi nạp file catalog: ' + err.message, 'error');
            } finally {
                importCatalogFile.value = '';
            }
        });
    }

    // Nhập file user_voices_v3_turbo.json vào IndexedDB máy user
    const importVoicesFile = document.getElementById('importVoicesFile');
    document.getElementById('importVoicesBtn').addEventListener('click', () => importVoicesFile.click());
    importVoicesFile.addEventListener('change', async () => {
        const file = importVoicesFile.files[0];
        if (!file) return;
        try {
            const json = JSON.parse(await file.text());
            const presets = json.presets || json;
            let count = 0;
            let lastId = null;
            for (const [id, v] of Object.entries(presets)) {
                if (!v || !Array.isArray(v.speaker_emb) || !v.speaker_emb.length) continue;
                await LocalDB.putVoice({
                    id,
                    name: id,
                    description: v.description || 'giọng đã nhập',
                    gender: v.gender || '',
                    isSaved: true,
                    isLocal: true,
                    engine: 'vieoffine',
                    speaker_emb: v.speaker_emb,
                    codes: v.codes || null
                });
                count++;
                lastId = id;
            }
            if (!count) throw new Error('File JSON không có giọng hợp lệ (thiếu speaker_emb).');
            setElStatus(cacheStatusEl, `✅ Đã nhập ${count} giọng vào máy bạn!`, 'ok');
            await loadVoices(lastId);
        } catch (err) {
            setElStatus(cacheStatusEl, 'Lỗi nhập JSON: ' + err.message, 'error');
        } finally {
            importVoicesFile.value = '';
        }
    });

    // Xuất giọng trên máy user ra file user_voices_v3_turbo.json
    document.getElementById('exportVoicesBtn').addEventListener('click', async () => {
        const localVoices = await LocalDB.getAllVoices();
        if (!localVoices.length) return setElStatus(cacheStatusEl, 'Chưa có giọng nào lưu trên máy để xuất.', 'info');
        const presets = {};
        for (const v of localVoices) {
            presets[v.id] = {
                description: v.description || '',
                gender: v.gender || '',
                speaker_emb: v.speaker_emb,
                codes: v.codes || null,
                style_name: 'tu_nhien'
            };
        }
        const payload = { meta: { note: 'VieOffine v3 turbo voices exported from browser' }, presets };
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'user_voices_v3_turbo.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    });

    async function refreshCacheStats() {
        try {
            const s = await LocalDB.getAudioStats();
            document.getElementById('statCache').textContent = `${s.fileCount} file (${s.sizeMB} MB)`;
            document.getElementById('cacheDetailText').textContent = `Cache trên trình duyệt (IndexedDB): ${s.fileCount} file WAV (${s.sizeMB} MB) — không lưu file WAV trên server.`;
        } catch (_) {}
    }

    document.getElementById('refreshCacheBtn').addEventListener('click', refreshCacheStats);
    document.getElementById('clearBrowserCacheBtn').addEventListener('click', async () => {
        await LocalDB.clearAudio();
        setElStatus(cacheStatusEl, 'Đã xoá toàn bộ cache âm thanh trên trình duyệt (giọng tự lưu vẫn được giữ nguyên).', 'ok');
        refreshCacheStats();
    });

    // ==================== VOICE PICKER MODAL (SHARED ACROSS ALL TABS) ====================
    const VoicePicker = (() => {
        const modal = document.getElementById('voicePickerModal');
        const listEl = document.getElementById('vpList');
        const searchIn = document.getElementById('vpSearchInput');
        const quickEnBtn = document.getElementById('vpQuickEnBtn');
        const filterToggleBtn = document.getElementById('vpFilterToggleBtn');
        const filterPanel = document.getElementById('vpFilterPanel');
        const tagSearchIn = document.getElementById('vpTagSearchInput');
        const tagChipsEl = document.getElementById('vpTagChips');
        const applyBtn = document.getElementById('vpApplyFiltersBtn');
        const statusEl = document.getElementById('vpStatus');
        const previewAu = document.getElementById('vpPreviewAudio');
        const countAllEl = document.getElementById('vpCountAll');
        const countReadyEl = document.getElementById('vpCountReady');
        const count11labEl = document.getElementById('vpCount11lab');
        const countMimaxEl = document.getElementById('vpCountMimax');
        const countVbeeEl = document.getElementById('vpCountVbee');
        const countMineEl = document.getElementById('vpCountMine');
        const countFavEl = document.getElementById('vpCountFav');

        const live11Box = document.getElementById('vp11LabFilterBox');
        const live11Lang = document.getElementById('ttsVoiceLanguage');
        const live11Gender = document.getElementById('ttsVoiceGender');
        const live11Accent = document.getElementById('ttsVoiceAccent');
        const live11Category = document.getElementById('ttsVoiceCategory');
        const live11Age = document.getElementById('ttsVoiceAge');
        const live11PageBar = document.getElementById('vp11LabPageBar');
        const live11PageInfo = document.getElementById('vp11LabPageInfo');
        const live11PrevBtn = document.getElementById('vp11LabPrevBtn');
        const live11NextBtn = document.getElementById('vp11LabNextBtn');

        const LIVE_PROVIDERS = { '11lab': 'elevenlabs', 'mimax': 'minimax', 'vbee': 'vbee' };
        const liveCatalogState = {
            '11lab': { items: [], page: 1, hasMore: false, total: 0, loaded: false, label: '11Lab' },
            'mimax': { items: [], page: 1, hasMore: false, total: 0, loaded: false, label: 'Minimax' },
            'vbee':  { items: [], page: 1, hasMore: false, total: 0, loaded: false, label: 'Vbee' }
        };
        let liveReqSeq = 0;

        const AVATAR_COLORS = ['#7c3aed', '#2563eb', '#0891b2', '#059669', '#d97706', '#dc2626', '#db2777', '#4f46e5'];
        const POPULAR_TAGS = [
            'Kể chuyện', 'Tự nhiên', 'Tin tức', 'Trẻ trung', 'Nhanh', 'Cảm xúc',
            'Rõ ràng', 'Điện ảnh', 'Chậm', 'Chậm rãi', 'Truyền cảm', 'Ngọt ngào',
            'Vui nhộn', 'Review', 'TikTok', 'Huế', 'Bình Định', 'Hà Tĩnh', 'Long An'
        ];

        let activeTabKey = 'all';
        let filters = { source: '', lang: '', gender: '', region: '', tag: '' };
        let currentVoiceId = '';
        let onSelectCb = null;
        let renderLimit = 80;
        let favorites = new Set();
        try {
            const rawFav = JSON.parse(localStorage.getItem('vieoffine_fav_voices') || '[]');
            if (Array.isArray(rawFav)) favorites = new Set(rawFav);
        } catch (_) {}

        function saveFavs() {
            try { localStorage.setItem('vieoffine_fav_voices', JSON.stringify([...favorites])); } catch (_) {}
        }

        function avatarColorFor(name) {
            let h = 0;
            for (let i = 0; i < (name || '').length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
            return AVATAR_COLORS[h % AVATAR_COLORS.length];
        }

        function inferRegionFromText(v) {
            if (v.region) {
                const r = v.region.toLowerCase();
                if (r === 'north' || r.includes('bắc')) return 'north';
                if (r === 'south' || r.includes('nam')) return 'south';
                if (r === 'central' || r.includes('trung')) return 'central';
            }
            const d = (v.description || '').toLowerCase();
            if (d.includes('bắc')) return 'north';
            if (d.includes('nam')) return 'south';
            if (d.includes('trung') || d.includes('huế')) return 'central';
            return '';
        }

        function inferGenderFromText(v) {
            if (v.gender) {
                const g = v.gender.toLowerCase();
                if (g === 'male' || g === 'nam') return 'male';
                if (g === 'female' || g === 'nữ') return 'female';
            }
            const d = (v.description || '').toLowerCase();
            if (d.startsWith('nữ') || d.includes('· nữ')) return 'female';
            if (d.startsWith('nam') || d.includes('· nam')) return 'male';
            return '';
        }

        function buildUnifiedPool() {
            const pool = [];
            const seen = new Set();
            const catalogByName = new Map();
            for (const c of voiceCatalog) {
                const k = (c.name || c.id || '').trim().toLowerCase();
                if (k && !catalogByName.has(k)) catalogByName.set(k, c);
            }

            let rank = 1;
            // 1. Giọng sẵn sàng (máy user + hệ thống 28 VieOffine + 6 Piper)
            for (const v of allVoices) {
                const name = (v.name || v.id || '').trim();
                const key = 'vieoffine|' + name.toLowerCase();
                if (!name || seen.has(key)) continue;
                seen.add(key);
                const catMatch = catalogByName.get(name.toLowerCase());
                pool.push({
                    id: v.id,
                    name,
                    description: v.description || catMatch?.description || '',
                    gender: inferGenderFromText(v) || inferGenderFromText(catMatch || {}),
                    region: inferRegionFromText(v) || inferRegionFromText(catMatch || {}),
                    lang: catMatch?.lang || 'vi',
                    featured: v.featured || null,
                    isLocal: Boolean(v.isLocal),
                    isSaved: Boolean(v.isSaved),
                    isReady: true,
                    isCatalogOnly: false,
                    provider: 'vieoffine',
                    engine: v.engine || 'vieoffine',
                    sampleUrl: catMatch?.sampleUrl || (catMatch?.sampleAudioUrl ? 'https://api.vieneu.io' + catMatch.sampleAudioUrl : ''),
                    rank: rank++
                });
            }

            // 2. Giọng mở rộng từ catalog (VieOffine + 11Lab + Mimax + Vbee)
            const liveState = LIVE_PROVIDERS[activeTabKey] ? liveCatalogState[activeTabKey] : null;
            const catalogSource = (liveState && liveState.loaded)
                ? voiceCatalog.filter(c => (c.provider || '').toLowerCase() !== activeTabKey).concat(liveState.items)
                : voiceCatalog;
            for (const c of catalogSource) {
                const name = (c.name || c.id || '').trim();
                const prov = (c.provider || 'vieoffine').toLowerCase();
                const key = prov + '|' + name.toLowerCase();
                if (!name || seen.has(key)) continue;
                seen.add(key);
                const localKey = name.slice(0, 40);
                const clonedAlready = voiceMap.has(localKey) && voiceMap.get(localKey)?.isLocal;
                pool.push({
                    id: clonedAlready ? localKey : name,
                    name,
                    description: c.description || '',
                    gender: inferGenderFromText(c),
                    region: inferRegionFromText(c),
                    accent: c.accent || '',
                    useCase: c.useCase || '',
                    age: c.age || '',
                    category: c.category || '',
                    lang: (c.lang || (prov === 'vieoffine' ? 'vi' : 'en')).toLowerCase(),
                    langRaw: c.langRaw || c.lang || '',
                    featured: null,
                    isLocal: clonedAlready,
                    isSaved: clonedAlready,
                    isReady: clonedAlready,
                    isCatalogOnly: !clonedAlready,
                    provider: prov,
                    engine: 'vieoffine',
                    sampleUrl: c.sampleUrl || (c.sampleAudioUrl ? 'https://api.vieneu.io' + c.sampleAudioUrl : ''),
                    rank: rank++
                });
            }
            return pool;
        }

        function filterPool(pool) {
            let list = pool;
            if (activeTabKey === 'all') {
                list = list.filter(v => v.provider === 'vieoffine');
            } else if (activeTabKey === 'ready') {
                list = list.filter(v => v.isReady);
            } else if (activeTabKey === '11lab' || activeTabKey === 'mimax' || activeTabKey === 'vbee') {
                list = list.filter(v => v.provider === activeTabKey);
            } else if (activeTabKey === 'featured') {
                list = list.filter(v => v.isReady && (v.featured != null || v.isLocal));
            } else if (activeTabKey === 'ranked') {
                list = list.slice().sort((a, b) => (a.featured || 9999) - (b.featured || 9999) || a.rank - b.rank);
            } else if (activeTabKey === 'mine') {
                list = list.filter(v => v.isLocal || v.isSaved);
            } else if (activeTabKey === 'fav') {
                list = list.filter(v => favorites.has(v.id) || favorites.has(v.name));
            }

            const q = (searchIn.value || '').trim().toLowerCase();
            return list.filter(v => {
                if (filters.source === 'ready' && !v.isReady) return false;
                if (filters.source === 'new' && !v.isCatalogOnly) return false;
                if (filters.lang && v.lang !== filters.lang) return false;
                if (filters.gender && v.gender !== filters.gender) return false;
                if (filters.region && v.region !== filters.region) return false;
                if (filters.tag) {
                    const hayTag = [v.name, v.description, v.accent, v.useCase, v.age, v.category, v.langRaw].filter(Boolean).join(' ').toLowerCase();
                    if (!hayTag.includes(filters.tag.toLowerCase())) return false;
                }
                if (q) {
                    const hay = [
                        v.name, v.id, v.description,
                        normalizeRegionLabel(v.region),
                        normalizeProviderLabel(v.provider),
                        v.accent, v.useCase, v.age, v.category, v.lang, v.langRaw, v.gender
                    ].filter(Boolean).join(' ').toLowerCase();
                    if (!hay.includes(q)) return false;
                }
                return true;
            });
        }

        function renderTagChips() {
            const tq = (tagSearchIn.value || '').trim().toLowerCase();
            const tags = tq ? POPULAR_TAGS.filter(t => t.toLowerCase().includes(tq)) : POPULAR_TAGS;
            tagChipsEl.innerHTML = '';
            tags.forEach(tag => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'vp-fchip' + (filters.tag === tag ? ' active' : '');
                b.textContent = tag;
                b.addEventListener('click', () => {
                    filters.tag = (filters.tag === tag) ? '' : tag;
                    renderTagChips();
                    renderList();
                });
                tagChipsEl.appendChild(b);
            });
        }

        function renderList() {
            const pool = buildUnifiedPool();
            countAllEl.textContent = pool.filter(v => v.provider === 'vieoffine').length;
            if (countReadyEl) countReadyEl.textContent = pool.filter(v => v.isReady).length;
            if (count11labEl) count11labEl.textContent = pool.filter(v => v.provider === '11lab').length;
            if (countMimaxEl) countMimaxEl.textContent = pool.filter(v => v.provider === 'mimax').length;
            if (countVbeeEl) countVbeeEl.textContent = pool.filter(v => v.provider === 'vbee').length;
            countMineEl.textContent = pool.filter(v => v.isLocal || v.isSaved).length;
            countFavEl.textContent = pool.filter(v => favorites.has(v.id) || favorites.has(v.name)).length;

            const filtered = filterPool(pool);
            applyBtn.textContent = `Xem ${filtered.length} giọng`;
            listEl.innerHTML = '';

            if (!filtered.length) {
                listEl.innerHTML = '<div style="text-align:center; color:var(--muted); padding:32px 0;">Không tìm thấy giọng nói nào phù hợp.</div>';
                return;
            }

            const slice = filtered.slice(0, renderLimit);
            slice.forEach((v) => {
                const item = document.createElement('div');
                const isSelected = currentVoiceId && (v.id === currentVoiceId || v.name === currentVoiceId);
                item.className = 'vp-item' + (isSelected ? ' selected' : '');

                const letter = (v.name || '?').trim().charAt(0).toUpperCase();
                const avBg = avatarColorFor(v.name);
                const genderText = v.gender === 'female' ? 'Nữ' : (v.gender === 'male' ? 'Nam' : (v.gender === 'neutral' ? 'Trung tính' : ''));
                const regionText = normalizeRegionLabel(v.region);
                const statusBadge = v.isReady
                    ? `<span class="vp-badge ready">${v.isLocal ? 'Máy bạn' : (v.engine === 'piper' ? 'Piper' : 'Sẵn sàng')}</span>`
                    : `<span class="vp-badge new">${v.provider && v.provider !== 'vieoffine' ? normalizeProviderLabel(v.provider) : 'Mới'}</span>`;
                const langBadge = (v.lang && v.lang !== 'vi') ? `<span class="vp-badge">${v.lang.toUpperCase()}</span>` : '';
                const accentBadge = v.accent ? `<span class="vp-badge">${v.accent}</span>` : '';
                const useCaseBadge = v.useCase ? `<span class="vp-badge">${v.useCase.replace(/_/g, ' ')}</span>` : '';

                item.innerHTML = `
                    <div class="vp-avatar" style="background:${avBg};">${letter}</div>
                    <div class="vp-info">
                        <div class="vp-name-row">
                            <span class="vp-rank">#${v.rank}</span>
                            <strong style="font-size:0.92rem; color:#f8fafc;">${v.name}</strong>
                        </div>
                        <div class="vp-badges">
                            ${statusBadge}
                            ${genderText ? `<span class="vp-badge">${genderText}</span>` : ''}
                            ${regionText ? `<span class="vp-badge">${regionText}</span>` : ''}
                            ${langBadge}
                            ${accentBadge}
                            ${useCaseBadge}
                        </div>
                        <div class="vp-desc">${v.description || ''}</div>
                    </div>
                    <div class="vp-actions"></div>
                `;

                const actBox = item.querySelector('.vp-actions');
                const isFav = favorites.has(v.id) || favorites.has(v.name);
                const starBtn = document.createElement('button');
                starBtn.type = 'button';
                starBtn.className = 'vp-icon-btn' + (isFav ? ' starred' : '');
                starBtn.textContent = isFav ? '★' : '☆';
                starBtn.title = isFav ? 'Bỏ yêu thích' : 'Thêm vào yêu thích';
                starBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (favorites.has(v.id)) favorites.delete(v.id);
                    else favorites.add(v.id);
                    saveFavs();
                    renderList();
                });

                const playBtn = document.createElement('button');
                playBtn.type = 'button';
                playBtn.className = 'vp-icon-btn';
                playBtn.textContent = '▶';
                playBtn.title = v.sampleUrl ? 'Nghe thử giọng mẫu' : 'Không có mẫu nghe sẵn';
                playBtn.disabled = !v.sampleUrl;
                playBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (!v.sampleUrl) return;
                    previewAu.src = `${API_BASE}/api/voices/catalog/sample?url=${encodeURIComponent(v.sampleUrl)}`;
                    previewAu.play().catch(() => {});
                    setElStatus(statusEl, `🔊 Đang phát mẫu giọng "${v.name}"...`, 'info');
                });
                actBox.append(starBtn, playBtn);

                item.addEventListener('click', async () => {
                    if (v.isReady) {
                        if (onSelectCb) onSelectCb(v.id);
                        close();
                        return;
                    }
                    // Giọng catalog mới -> tự tải mẫu + clone + lưu về máy user rồi chọn luôn!
                    if (!v.sampleUrl) {
                        setElStatus(statusEl, `Giọng "${v.name}" chưa có audio mẫu để clone.`, 'error');
                        return;
                    }
                    setElStatus(statusEl, `⏳ Đang tự động clone giọng "${v.name}" và lưu vào máy bạn...`, 'info');
                    item.style.opacity = '0.6';
                    item.style.pointerEvents = 'none';
                    try {
                        const sRes = await fetch(`${API_BASE}/api/voices/catalog/sample?url=${encodeURIComponent(v.sampleUrl)}`);
                        if (!sRes.ok) throw new Error(`Không tải được audio mẫu (HTTP ${sRes.status})`);
                        const sampleBytes = await sRes.arrayBuffer();
                        const wavBlob = await convertAudioBytesToWavBlob(sampleBytes);
                        const safeName = v.name.slice(0, 40);
                        const data = await enrollWavBlobAndSaveLocally(safeName, v.description || '', v.gender || '', wavBlob);
                        await loadVoices(data.id);
                        if (onSelectCb) onSelectCb(data.id);
                        close();
                    } catch (err) {
                        item.style.opacity = '1';
                        item.style.pointerEvents = '';
                        setElStatus(statusEl, `Lỗi clone "${v.name}": ${err.message}`, 'error');
                    }
                });

                listEl.appendChild(item);
            });

            if (filtered.length > renderLimit) {
                const moreBtn = document.createElement('button');
                moreBtn.type = 'button';
                moreBtn.className = 'btn-secondary btn-sm';
                moreBtn.style.margin = '8px auto';
                moreBtn.textContent = `Xem thêm (${filtered.length - renderLimit} giọng còn lại)...`;
                moreBtn.addEventListener('click', () => { renderLimit += 80; renderList(); });
                listEl.appendChild(moreBtn);
            }
        }

        function syncTriggerButtons() {
            document.querySelectorAll('.vp-trigger-btn[data-vp-target]').forEach(btn => {
                const sel = document.getElementById(btn.dataset.vpTarget);
                if (!sel) return;
                const v = voiceMap.get(sel.value);
                if (v) {
                    const name = v.name || v.id;
                    const letter = name.trim().charAt(0).toUpperCase();
                    const bg = avatarColorFor(name);
                    btn.innerHTML = `
                        <span class="vp-trigger-left">
                            <span class="vp-avatar vp-avatar-sm" style="background:${bg};">${letter}</span>
                            <span style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${name}</span>
                            <span class="vp-trigger-meta">${v.description || ''}</span>
                        </span>
                        <span style="color:var(--muted);">▾</span>
                    `;
                } else {
                    btn.innerHTML = `<span class="vp-trigger-left"><span style="color:var(--muted);">🎙️ Chọn giọng nói...</span></span><span style="color:var(--muted);">▾</span>`;
                }
            });
        }

        function updateLiveFilterVisibility() {
            const st = LIVE_PROVIDERS[activeTabKey] ? liveCatalogState[activeTabKey] : null;
            const isLive = Boolean(st);
            if (live11Box) live11Box.style.display = isLive ? 'block' : 'none';
            if (live11PageBar) {
                live11PageBar.style.display = (isLive && (st.page > 1 || st.hasMore)) ? 'flex' : 'none';
            }
            if (live11PageInfo && st) {
                live11PageInfo.textContent = `Trang ${st.page}${st.total ? ` · Tổng ${st.total} giọng` : ''}`;
            }
            if (live11PrevBtn && st) live11PrevBtn.disabled = st.page <= 1;
            if (live11NextBtn && st) live11NextBtn.disabled = !st.hasMore;
        }

        async function fetchLiveCatalog(tabKey = activeTabKey, page = 1) {
            const apiCatalog = LIVE_PROVIDERS[tabKey];
            const st = liveCatalogState[tabKey];
            if (!apiCatalog || !st) return;

            const seq = ++liveReqSeq;
            st.page = Math.max(1, page);
            const params = new URLSearchParams();
            params.set('catalog', apiCatalog);
            params.set('page', String(st.page));
            if (live11Lang?.value) params.set('language', live11Lang.value);
            if (live11Gender?.value) params.set('gender', live11Gender.value);
            if (live11Accent?.value) params.set('accent', live11Accent.value);
            if (live11Category?.value) params.set('category', live11Category.value);
            if (live11Age?.value) params.set('age', live11Age.value);

            setElStatus(statusEl, `⏳ Đang tải danh sách giọng ${st.label} từ 11labs.id.vn...`, 'info');
            try {
                const res = await fetch(`${API_BASE}/api/voices/catalog/live?${params.toString()}`);
                const data = await res.json();
                if (seq !== liveReqSeq) return;
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

                st.items = Array.isArray(data.voices) ? data.voices : [];
                st.hasMore = Boolean(data.hasMore);
                st.total = Number(data.total || st.items.length || 0);
                st.loaded = true;

                if (data.warning) {
                    setElStatus(statusEl, `⚠️ ${data.warning}`, 'info');
                } else {
                    setElStatus(statusEl, `✅ Đã tải ${st.items.length} giọng ${st.label} (Tổng: ${st.total}, Trang ${st.page}).`, 'ok');
                }
            } catch (err) {
                if (seq !== liveReqSeq) return;
                setElStatus(statusEl, `❌ Không tải được API ${st.label}: ${err.message}`, 'error');
            }
            updateLiveFilterVisibility();
            renderList();
        }

        [live11Lang, live11Gender, live11Accent, live11Category, live11Age].forEach(sel => {
            sel?.addEventListener('change', () => {
                if (LIVE_PROVIDERS[activeTabKey]) fetchLiveCatalog(activeTabKey, 1);
            });
        });
        live11PrevBtn?.addEventListener('click', () => {
            const st = liveCatalogState[activeTabKey];
            if (st && st.page > 1) fetchLiveCatalog(activeTabKey, st.page - 1);
        });
        live11NextBtn?.addEventListener('click', () => {
            const st = liveCatalogState[activeTabKey];
            if (st && st.hasMore) fetchLiveCatalog(activeTabKey, st.page + 1);
        });

        function open(opts = {}) {
            currentVoiceId = opts.currentVoiceId || '';
            onSelectCb = opts.onSelect || null;
            renderLimit = 80;
            setElStatus(statusEl, '', 'info');
            updateLiveFilterVisibility();
            renderTagChips();
            renderList();
            modal.classList.add('open');
            searchIn.focus();
            if (LIVE_PROVIDERS[activeTabKey]) {
                fetchLiveCatalog(activeTabKey, liveCatalogState[activeTabKey].page || 1);
            }
        }

        function close() {
            modal.classList.remove('open');
            previewAu.pause();
        }

        document.getElementById('vpCloseBtn').addEventListener('click', close);
        modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

        document.querySelectorAll('.vp-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                activeTabKey = btn.dataset.vptab;
                renderLimit = 80;
                document.querySelectorAll('.vp-tab').forEach(b => b.classList.toggle('active', b === btn));
                updateLiveFilterVisibility();
                renderList();
                if (LIVE_PROVIDERS[activeTabKey]) {
                    fetchLiveCatalog(activeTabKey, 1);
                }
            });
        });

        searchIn.addEventListener('input', () => { renderLimit = 80; renderList(); });
        tagSearchIn.addEventListener('input', renderTagChips);

        quickEnBtn.addEventListener('click', () => {
            filters.lang = (filters.lang === 'en') ? '' : 'en';
            quickEnBtn.classList.toggle('active', filters.lang === 'en');
            document.querySelectorAll('.vp-chip-group[data-vpfilter="lang"] .vp-fchip').forEach(c => {
                c.classList.toggle('active', c.dataset.val === filters.lang);
            });
            renderList();
        });

        filterToggleBtn.addEventListener('click', () => {
            const isOpen = filterPanel.classList.toggle('open');
            filterToggleBtn.classList.toggle('active', isOpen);
        });
        document.getElementById('vpFilterCloseBtn').addEventListener('click', () => {
            filterPanel.classList.remove('open');
            filterToggleBtn.classList.remove('active');
        });
        applyBtn.addEventListener('click', () => {
            filterPanel.classList.remove('open');
            filterToggleBtn.classList.remove('active');
            renderList();
        });

        document.querySelectorAll('.vp-chip-group[data-vpfilter]').forEach(grp => {
            const key = grp.dataset.vpfilter;
            grp.querySelectorAll('.vp-fchip').forEach(chip => {
                chip.addEventListener('click', () => {
                    filters[key] = chip.dataset.val;
                    grp.querySelectorAll('.vp-fchip').forEach(c => c.classList.toggle('active', c === chip));
                    if (key === 'lang') quickEnBtn.classList.toggle('active', filters.lang === 'en');
                    renderLimit = 80;
                    renderList();
                });
            });
        });

        document.getElementById('vpResetFiltersBtn').addEventListener('click', () => {
            filters = { source: '', lang: '', gender: '', region: '', tag: '' };
            searchIn.value = '';
            tagSearchIn.value = '';
            quickEnBtn.classList.remove('active');
            document.querySelectorAll('.vp-chip-group[data-vpfilter]').forEach(grp => {
                grp.querySelectorAll('.vp-fchip').forEach(c => c.classList.toggle('active', c.dataset.val === ''));
            });
            renderTagChips();
            renderList();
        });

        // Gắn sự kiện mở Modal cho tất cả nút trigger ở các tab (Đọc văn bản, SRT, Đọc truyện)
        document.querySelectorAll('.vp-trigger-btn[data-vp-target]').forEach(btn => {
            btn.addEventListener('click', () => {
                const targetSel = document.getElementById(btn.dataset.vpTarget);
                if (!targetSel) return;
                open({
                    currentVoiceId: targetSel.value,
                    onSelect: (voiceId) => {
                        if (!Array.from(targetSel.options).some(o => o.value === voiceId)) {
                            const o = document.createElement('option');
                            o.value = voiceId;
                            o.textContent = voiceId;
                            targetSel.appendChild(o);
                        }
                        targetSel.value = voiceId;
                        targetSel.dispatchEvent(new Event('change'));
                        if (targetSel.id === 'readerVoiceSelect') {
                            localStorage.setItem('reader_voice', voiceId);
                        }
                        syncTriggerButtons();
                    }
                });
            });
        });

        return { open, close, syncTriggerButtons, renderList };
    })();

    // ==================== TAB 7: TÁCH GIỌNG NÓI AI (LY THANH THUẬT) ====================
    (() => {
        const dropZone = document.getElementById('sepDropZone');
        const fileInput = document.getElementById('sepFileInput');
        const pickBtn = document.getElementById('sepPickFileBtn');
        const fileMeta = document.getElementById('sepFileMeta');
        const passesSel = document.getElementById('sepPassesSelect');
        const startBtn = document.getElementById('sepStartBtn');
        const statusEl = document.getElementById('sepStatus');
        const origWrap = document.getElementById('sepOrigWrap');
        const origAudio = document.getElementById('sepOrigAudio');
        const resultCard = document.getElementById('sepResultCard');
        const resultMeta = document.getElementById('sepResultMeta');
        const vocalsCanvas = document.getElementById('sepVocalsCanvas');
        const bgCanvas = document.getElementById('sepBgCanvas');
        const vocalsAudio = document.getElementById('sepVocalsAudio');
        const bgAudio = document.getElementById('sepBgAudio');
        const dlVocalsBtn = document.getElementById('sepDownloadVocalsBtn');
        const dlBgBtn = document.getElementById('sepDownloadBgBtn');
        const cloneVocalBtn = document.getElementById('sepCloneFromVocalBtn');
        const mixVocRange = document.getElementById('sepMixVocRange');
        const mixBgRange = document.getElementById('sepMixBgRange');
        const mixVocLabel = document.getElementById('sepMixVocLabel');
        const mixBgLabel = document.getElementById('sepMixBgLabel');
        const remixPreviewBtn = document.getElementById('sepRemixPreviewBtn');
        const remixDownloadBtn = document.getElementById('sepRemixDownloadBtn');
        const remixAudio = document.getElementById('sepRemixAudio');

        if (!dropZone || !startBtn) return;

        let sepFile = null;
        let sepBaseName = 'audio';
        let sepOrigUrl = null;
        let sepVocalsBuf = null;
        let sepBgBuf = null;
        let sepVocalsUrl = null;
        let sepBgUrl = null;
        let sepRemixBuf = null;
        let sepRemixUrl = null;

        function base64ToArrayBuffer(b64) {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            return bytes.buffer;
        }

        function drawMiniWaveform(canvas, wavBuf, barColor, bgColor) {
            if (!canvas || !wavBuf || wavBuf.byteLength <= 44) return;
            const w = Math.max(320, canvas.clientWidth || 440);
            const h = canvas.height || 58;
            canvas.width = w;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = bgColor;
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(0, Math.floor(h / 2), w, 1);

            const parsed = parseWavToFloat32Mono(wavBuf);
            const samples = parsed.samples;
            const step = Math.max(1, Math.floor(samples.length / w));
            ctx.fillStyle = barColor;
            for (let x = 0; x < w; x += 2) {
                const s0 = x * step;
                const s1 = Math.min(samples.length, s0 + step * 2);
                let peak = 0;
                const innerStep = Math.max(1, Math.floor((s1 - s0) / 32));
                for (let i = s0; i < s1; i += innerStep) {
                    const a = Math.abs(samples[i]);
                    if (a > peak) peak = a;
                }
                const bh = Math.max(2, Math.round(peak * (h - 8)));
                ctx.fillRect(x, Math.round((h - bh) / 2), 1.5, bh);
            }
        }

        function handleSepFile(file) {
            if (!file) return;
            sepFile = file;
            sepBaseName = file.name.replace(/\.[^.]+$/, '');
            const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
            fileMeta.textContent = `✅ Đã chọn: ${file.name} (${sizeMB} MB)`;
            if (sepOrigUrl) URL.revokeObjectURL(sepOrigUrl);
            sepOrigUrl = URL.createObjectURL(file);
            origAudio.src = sepOrigUrl;
            origWrap.style.display = 'block';
            resultCard.style.display = 'none';
            setElStatus(statusEl, 'Sẵn sàng tách giọng nói. Bấm "✂️ Bắt đầu tách giọng nói".', 'info');
        }

        pickBtn.addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
        dropZone.addEventListener('click', () => fileInput.click());
        dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
        dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.classList.remove('dragover');
            if (e.dataTransfer.files && e.dataTransfer.files[0]) handleSepFile(e.dataTransfer.files[0]);
        });
        fileInput.addEventListener('change', () => {
            if (fileInput.files[0]) handleSepFile(fileInput.files[0]);
        });

        startBtn.addEventListener('click', async () => {
            if (!sepFile) return setElStatus(statusEl, 'Vui lòng chọn file âm thanh hoặc video trước.', 'error');
            startBtn.disabled = true;
            resultCard.style.display = 'none';
            remixAudio.style.display = 'none';
            remixDownloadBtn.style.display = 'none';
            setElStatus(statusEl, '⏳ Đang giải mã âm thanh sang 48 kHz WAV & chạy AI tách giọng (denoiser.onnx)...', 'info');

            try {
                const rawBytes = await sepFile.arrayBuffer();
                const wavBlob = await convertAudioBytesToWavBlob(rawBytes);

                const form = new FormData();
                form.append('file', wavBlob, 'source.wav');
                form.append('passes', passesSel.value || '1');

                const res = await fetch(`${API_BASE}/api/audio/separate`, { method: 'POST', body: form });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Tách giọng nói thất bại.');

                sepVocalsBuf = base64ToArrayBuffer(data.vocalsBase64);
                sepBgBuf = base64ToArrayBuffer(data.backgroundBase64);

                if (sepVocalsUrl) URL.revokeObjectURL(sepVocalsUrl);
                if (sepBgUrl) URL.revokeObjectURL(sepBgUrl);
                sepVocalsUrl = URL.createObjectURL(new Blob([sepVocalsBuf], { type: 'audio/wav' }));
                sepBgUrl = URL.createObjectURL(new Blob([sepBgBuf], { type: 'audio/wav' }));

                vocalsAudio.src = sepVocalsUrl;
                bgAudio.src = sepBgUrl;
                resultCard.style.display = 'block';
                resultMeta.textContent = `Thời lượng: ${data.durationSec}s · 48 kHz WAV · ${data.passes} lượt AI · Xử lý trong ${(data.elapsedMs / 1000).toFixed(2)}s`;

                requestAnimationFrame(() => {
                    drawMiniWaveform(vocalsCanvas, sepVocalsBuf, '#2dd4bf', '#071316');
                    drawMiniWaveform(bgCanvas, sepBgBuf, '#f5d061', '#141007');
                });
                setElStatus(statusEl, `✅ Đã tách xong Giọng nói & Nhạc nền trong ${(data.elapsedMs / 1000).toFixed(2)}s!`, 'ok');
            } catch (err) {
                setElStatus(statusEl, 'Lỗi tách giọng: ' + err.message, 'error');
            } finally {
                startBtn.disabled = false;
            }
        });

        dlVocalsBtn.addEventListener('click', () => {
            if (sepVocalsBuf) triggerDownload(sepVocalsBuf, `${sepBaseName}_vocals_48k.wav`);
        });
        dlBgBtn.addEventListener('click', () => {
            if (sepBgBuf) triggerDownload(sepBgBuf, `${sepBaseName}_background_48k.wav`);
        });

        cloneVocalBtn.addEventListener('click', async () => {
            if (!sepVocalsBuf) return;
            const defaultName = sepBaseName.slice(0, 32) || 'GiongTachAI';
            const name = prompt('Đặt tên cho giọng nói clone từ bản tách này (tối đa 40 ký tự):', defaultName);
            if (!name || !name.trim()) return;
            cloneVocalBtn.disabled = true;
            cloneVocalBtn.textContent = '⏳ Đang clone giọng...';
            try {
                const wavBlob = new Blob([sepVocalsBuf], { type: 'audio/wav' });
                const data = await enrollWavBlobAndSaveLocally(name.trim().slice(0, 40), `Tách AI từ ${sepFile?.name || 'audio'}`, '', wavBlob, false);
                await loadVoices(data.id);
                setElStatus(statusEl, `✅ Đã clone & lưu giọng "${data.id}" vào máy bạn! Dùng được ngay ở tất cả các tab.`, 'ok');
            } catch (err) {
                setElStatus(statusEl, 'Lỗi clone giọng từ bản tách: ' + err.message, 'error');
            } finally {
                cloneVocalBtn.disabled = false;
                cloneVocalBtn.textContent = '🧬 Clone giọng nói ngay từ bản tách này';
            }
        });

        mixVocRange.addEventListener('input', () => { mixVocLabel.textContent = `${Math.round(parseFloat(mixVocRange.value) * 100)}%`; });
        mixBgRange.addEventListener('input', () => { mixBgLabel.textContent = `${Math.round(parseFloat(mixBgRange.value) * 100)}%`; });

        remixPreviewBtn.addEventListener('click', () => {
            if (!sepVocalsBuf || !sepBgBuf) return;
            const vPcm = parseWavToFloat32Mono(sepVocalsBuf).samples;
            const bPcm = parseWavToFloat32Mono(sepBgBuf).samples;
            const len = Math.min(vPcm.length, bPcm.length);
            const vGain = parseFloat(mixVocRange.value);
            const bGain = parseFloat(mixBgRange.value);
            const out = new Float32Array(len);
            for (let i = 0; i < len; i++) {
                out[i] = Math.max(-1, Math.min(1, vPcm[i] * vGain + bPcm[i] * bGain));
            }
            sepRemixBuf = encodeMonoWav16(out, SAMPLE_RATE);
            if (sepRemixUrl) URL.revokeObjectURL(sepRemixUrl);
            sepRemixUrl = URL.createObjectURL(new Blob([sepRemixBuf], { type: 'audio/wav' }));
            remixAudio.src = sepRemixUrl;
            remixAudio.style.display = 'block';
            remixDownloadBtn.style.display = 'inline-flex';
            remixAudio.play().catch(() => {});
        });

        remixDownloadBtn.addEventListener('click', () => {
            if (sepRemixBuf) triggerDownload(sepRemixBuf, `${sepBaseName}_remix_48k.wav`);
        });
    })();

    // ==================== TAB 8: SOUNDTEXT REALTIME (1-2s) & XÁC ĐỊNH CHỮ TRONG VIDEO (GIPFORMER + SENSEVOICE) ====================
    (() => {
        const sourceSel = document.getElementById('sttSourceSelect');
        const langSel = document.getElementById('sttLangSelect');
        const autoTransCb = document.getElementById('sttAutoTranslateCb');
        const diarizeCb = document.getElementById('sttDiarizeCb');
        const denoiseCb = document.getElementById('sttDenoiseCb');
        const floatingBtn = document.getElementById('sttFloatingBtn');
        const vuBar = document.getElementById('sttVuBar');
        const micTimerEl = document.getElementById('sttMicTimer');
        const micStartBtn = document.getElementById('sttMicStartBtn');
        const micStopBtn = document.getElementById('sttMicStopBtn');
        const clearBtn = document.getElementById('sttClearBtn');
        const liveBox = document.getElementById('sttLiveBox');
        const liveLatencyEl = document.getElementById('sttLiveLatency');
        const partialOrigEl = document.getElementById('sttPartialOrig');
        const partialViEl = document.getElementById('sttPartialVi');

        const dropZone = document.getElementById('sttDropZone');
        const fileInput = document.getElementById('sttFileInput');
        const pickFileBtn = document.getElementById('sttPickFileBtn');
        const fileMeta = document.getElementById('sttFileMeta');
        const videoRunBtn = document.getElementById('sttVideoRunBtn');
        const videoWrap = document.getElementById('sttVideoWrap');
        const videoPlayer = document.getElementById('sttVideoPlayer');
        const videoSubOverlay = document.getElementById('sttVideoSubOverlay');
        const videoSubOrig = document.getElementById('sttVideoSubOrig');
        const videoSubVi = document.getElementById('sttVideoSubVi');
        const fileAudio = document.getElementById('sttFileAudio');

        const statusEl = document.getElementById('sttStatus');
        const segCountEl = document.getElementById('sttSegCount');
        const segBody = document.getElementById('sttSegTableBody');
        const plainOrigTa = document.getElementById('sttPlainOrigTextarea');
        const plainViTa = document.getElementById('sttPlainViTextarea');
        const srtPreviewBox = document.getElementById('sttSrtPreviewBox');
        const addRowBtn = document.getElementById('sttAddRowBtn');
        const retranslateOfflineBtn = document.getElementById('sttRetranslateOfflineBtn');
        const retranslateOnlineBtn = document.getElementById('sttRetranslateOnlineBtn');

        const exportModeSel = document.getElementById('sttExportModeSelect');
        const exportTxtBtn = document.getElementById('sttExportTxtBtn');
        const exportSrtBtn = document.getElementById('sttExportSrtBtn');
        const exportVttBtn = document.getElementById('sttExportVttBtn');
        const exportJsonBtn = document.getElementById('sttExportJsonBtn');
        const copyBtn = document.getElementById('sttCopyBtn');
        const sendToSrtBtn = document.getElementById('sttSendToSrtBtn');
        const sendToTtsBtn = document.getElementById('sttSendToTtsBtn');

        if (!micStartBtn || !segBody) return;

        const SPK_COLORS = ['#2dd4bf', '#f0c964', '#60a5fa', '#f472b6', '#a78bfa', '#fb923c', '#34d399', '#f87171'];
        function speakerColor(spk) {
            if (!spk) return '#94a3b8';
            const m = String(spk).match(/(\d+)/);
            const idx = m ? Math.max(0, parseInt(m[1], 10) - 1) : spk.charCodeAt(0);
            return SPK_COLORS[idx % SPK_COLORS.length];
        }

        let sttSegments = []; // [{ startMs, endMs, speaker, text, viText }]
        let sttFile = null;
        let sttFileUrl = null;
        let sttIsVideo = false;
        let sttBaseName = 'Noi_dung_phien_am';
        let sttLastDetectedLang = 'vi';
        let activeSubTab = 'segments';
        let clipStopTimer = null;
        let floatingWin = null;
        let curPartialOrig = '';
        let curPartialVi = '';

        function updateFloatingWindow() {
            if (!floatingWin || floatingWin.closed) return;
            try {
                const origEl = floatingWin.document.getElementById('flOrig');
                const viEl = floatingWin.document.getElementById('flVi');
                const autoScroll = floatingWin.document.getElementById('flAutoScroll')?.checked ?? true;
                const origLines = sttSegments.map(s => (s.speaker ? `[${s.speaker}] ` : '') + (s.text || '')).filter(Boolean);
                const viLines = sttSegments.map(s => (s.speaker ? `[${s.speaker}] ` : '') + ((s.viText || '').trim() || (s.text || ''))).filter(Boolean);
                if (curPartialOrig) origLines.push('⏳ ' + curPartialOrig);
                if (curPartialVi) viLines.push('⏳ ' + curPartialVi);
                if (origEl) {
                    origEl.textContent = origLines.join('\n');
                    if (autoScroll) origEl.scrollTop = origEl.scrollHeight;
                }
                if (viEl) {
                    viEl.textContent = viLines.join('\n');
                    if (autoScroll) viEl.scrollTop = viEl.scrollHeight;
                }
            } catch (_) {}
        }

        if (floatingBtn) {
            floatingBtn.addEventListener('click', () => {
                if (floatingWin && !floatingWin.closed) {
                    floatingWin.focus();
                    updateFloatingWindow();
                    return;
                }
                floatingWin = window.open('', 'VieOffineSoundTextOverlay', 'width=640,height=470,resizable=yes,scrollbars=yes');
                if (!floatingWin) {
                    setElStatus(statusEl, 'Trình duyệt chặn Pop-up. Hãy cho phép Pop-up để mở Phụ đề nổi 2 dòng.', 'error');
                    return;
                }
                floatingWin.document.open();
                floatingWin.document.write(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Phụ đề nổi 2 dòng · SoundText</title>
<style>
*{box-sizing:border-box} body{margin:0;padding:12px;background:#081016;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;display:flex;flex-direction:column;height:100vh;gap:10px}
.bar{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#94a3b8;padding-bottom:6px;border-bottom:1px solid #1e2d3a}
.pane{flex:1;display:flex;flex-direction:column;min-height:0;background:#0d1821;border:1px solid #1e3340;border-radius:10px;padding:10px}
.pane.vi{border-color:rgba(45,212,191,0.45)}
.hdr{font-size:11px;font-weight:700;letter-spacing:.05em;margin-bottom:6px}
.hdr.orig{color:#f0c964} .hdr.vi{color:#5eead4}
.box{flex:1;overflow-y:auto;white-space:pre-wrap;line-height:1.55;font-size:16px}
.box.vi{color:#e6fffb}
</style></head><body>
<div class="bar">
  <strong style="color:#f0c964;">☯ Phụ đề nổi 2 dòng (SoundText Realtime)</strong>
  <div style="display:flex;align-items:center;gap:10px;">
    <label>Cỡ chữ <input id="flFont" type="range" min="13" max="28" value="16" style="width:76px;vertical-align:middle"></label>
    <label><input id="flAutoScroll" type="checkbox" checked> Tự cuộn</label>
  </div>
</div>
<div class="pane"><div class="hdr orig">🌐 LỜI THOẠI GỐC (CHƯA DỊCH)</div><div id="flOrig" class="box"></div></div>
<div class="pane vi"><div class="hdr vi">🇻🇳 BẢN DỊCH TIẾNG VIỆT</div><div id="flVi" class="box vi"></div></div>
<script>
document.getElementById('flFont').addEventListener('input', function(e){
  var px = e.target.value + 'px';
  document.getElementById('flOrig').style.fontSize = px;
  document.getElementById('flVi').style.fontSize = px;
});
</script></body></html>`);
                floatingWin.document.close();
                updateFloatingWindow();
            });
        }

        document.querySelectorAll('#tab-stt .stt-subtab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                activeSubTab = btn.dataset.stttab;
                document.querySelectorAll('#tab-stt .stt-subtab-btn').forEach(b => b.classList.toggle('active', b === btn));
                document.querySelectorAll('#tab-stt .stt-subpane').forEach(p => p.classList.toggle('active', p.id === `sttpane-${activeSubTab}`));
                syncOutputsOnly();
            });
        });
        if (exportModeSel) exportModeSel.addEventListener('change', syncOutputsOnly);

        function formatMsVtt(ms) { return formatMsSrt(ms).replace(',', '.'); }

        function formatTimerClock(ms) {
            const totalSec = Math.max(0, ms) / 1000;
            const m = Math.floor(totalSec / 60);
            const s = (totalSec % 60).toFixed(1).padStart(4, '0');
            return `${String(m).padStart(2, '0')}:${s}`;
        }

        function currentExportMode() {
            return (exportModeSel && exportModeSel.value) ? exportModeSel.value : 'both';
        }

        function formatCueLines(seg, mode) {
            const spkPrefix = seg.speaker ? `[${seg.speaker}] ` : '';
            const orig = (seg.text || '').trim();
            const vi = (seg.viText || '').trim();
            if (mode === 'orig') return spkPrefix + orig;
            if (mode === 'vi') return spkPrefix + (vi || orig);
            if (orig && vi && orig.toLowerCase() !== vi.toLowerCase()) {
                return `${spkPrefix}${orig}\n${vi}`;
            }
            return spkPrefix + (orig || vi);
        }

        function buildTxtString(modeOverride = null) {
            const mode = modeOverride || currentExportMode();
            if (mode === 'orig') {
                return sttSegments.map(s => (s.text || '').trim()).filter(Boolean).join('\n');
            }
            if (mode === 'vi') {
                return sttSegments.map(s => ((s.viText || '').trim() || (s.text || '').trim())).filter(Boolean).join('\n');
            }
            const langMap = { vi: 'Tiếng Việt', en: 'Tiếng Anh', ja: 'Tiếng Nhật', zh: 'Tiếng Trung', ko: 'Tiếng Hàn' };
            const langLabel = langMap[sttLastDetectedLang] || (sttLastDetectedLang ? sttLastDetectedLang.toUpperCase() : '');
            const header = 'NỘI DUNG PHIÊN ÂM & DỊCH SONG NGỮ\n========================================\n\n';
            const body = sttSegments.map((s) => {
                const orig = (s.text || '').trim();
                const vi = (s.viText || '').trim();
                const metaParts = [];
                if (s.speaker) metaParts.push(s.speaker);
                if (langLabel) metaParts.push(langLabel);
                const metaStr = metaParts.length ? (' ' + metaParts.join(' · ')) : '';
                const stamp = `[${formatMsVtt(s.startMs || 0)} - ${formatMsVtt(s.endMs || 0)}]${metaStr}`;
                return `${stamp}\nLời thoại : ${orig}\nTiếng Việt: ${vi || orig}`;
            }).join('\n\n');
            return header + body;
        }

        function buildSrtString(modeOverride = null) {
            const mode = modeOverride || currentExportMode();
            return sttSegments.map((s, idx) => {
                const start = Math.max(0, Math.round(s.startMs || 0));
                const end = Math.max(start + 200, Math.round(s.endMs || start + 2000));
                return `${idx + 1}\n${formatMsSrt(start)} --> ${formatMsSrt(end)}\n${formatCueLines(s, mode)}`;
            }).join('\n\n');
        }

        function buildVttString(modeOverride = null) {
            const mode = modeOverride || currentExportMode();
            const body = sttSegments.map((s, idx) => {
                const start = Math.max(0, Math.round(s.startMs || 0));
                const end = Math.max(start + 200, Math.round(s.endMs || start + 2000));
                return `${idx + 1}\n${formatMsVtt(start)} --> ${formatMsVtt(end)}\n${formatCueLines(s, mode)}`;
            }).join('\n\n');
            return 'WEBVTT\n\n' + body;
        }

        function buildJsonString() {
            return JSON.stringify({
                source: sttFile ? sttFile.name : (sourceSel?.value || 'realtime'),
                language: sttLastDetectedLang || langSel.value,
                segmentCount: sttSegments.length,
                originalText: buildTxtString('orig'),
                vietnameseText: buildTxtString('vi'),
                segments: sttSegments.map((s, i) => ({
                    index: i + 1,
                    speaker: s.speaker || '',
                    startMs: Math.round(s.startMs || 0),
                    endMs: Math.round(s.endMs || 0),
                    start: formatMsSrt(s.startMs || 0),
                    end: formatMsSrt(s.endMs || 0),
                    text: (s.text || '').trim(),
                    viText: (s.viText || '').trim()
                }))
            }, null, 2);
        }

        function syncOutputsOnly() {
            segCountEl.textContent = String(sttSegments.length);
            if (plainOrigTa && document.activeElement !== plainOrigTa) {
                plainOrigTa.value = sttSegments.map(s => (s.text || '').trim()).join('\n');
            }
            if (plainViTa && document.activeElement !== plainViTa) {
                plainViTa.value = sttSegments.map(s => (s.viText || '').trim()).join('\n');
            }
            srtPreviewBox.value = buildSrtString();
            updateFloatingWindow();
        }

        // Hiển thị phụ đề 2 dòng trực tiếp lên Video khi phát
        if (videoPlayer) {
            videoPlayer.addEventListener('timeupdate', () => {
                if (!sttIsVideo || !sttSegments.length) {
                    if (videoSubOverlay) videoSubOverlay.style.display = 'none';
                    return;
                }
                const nowMs = videoPlayer.currentTime * 1000;
                const active = sttSegments.find(s => nowMs >= s.startMs && nowMs <= s.endMs);
                if (active && (active.text || active.viText)) {
                    const orig = (active.text || '').trim();
                    const vi = (active.viText || '').trim();
                    videoSubOrig.textContent = orig;
                    videoSubVi.textContent = (vi && vi.toLowerCase() !== orig.toLowerCase()) ? vi : '';
                    videoSubOverlay.style.display = 'block';
                } else {
                    videoSubOverlay.style.display = 'none';
                }
            });
        }

        function getActiveMediaEl() {
            return sttIsVideo ? videoPlayer : fileAudio;
        }

        function playSegmentClip(startMs, endMs) {
            const media = getActiveMediaEl();
            if (!sttFileUrl || !media || !media.src) {
                setElStatus(statusEl, 'Chưa có Video/Audio để nghe lại đoạn này.', 'info');
                return;
            }
            if (clipStopTimer) { clearInterval(clipStopTimer); clipStopTimer = null; }
            const startSec = Math.max(0, startMs / 1000);
            const endSec = Math.max(startSec + 0.15, endMs / 1000);
            media.currentTime = startSec;
            media.play().catch(() => {});
            clipStopTimer = setInterval(() => {
                if (media.paused || media.currentTime >= endSec) {
                    media.pause();
                    clearInterval(clipStopTimer);
                    clipStopTimer = null;
                }
            }, 40);
        }

        function renderSegments() {
            segBody.innerHTML = '';
            if (!sttSegments.length) {
                segBody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:var(--muted); padding:20px;">Chưa có câu nào. Hãy bấm "▶ Bắt đầu Realtime" hoặc tải Video/Audio để xác định chữ!</td></tr>';
                syncOutputsOnly();
                return;
            }

            sttSegments.forEach((seg, idx) => {
                const tr = document.createElement('tr');

                const tdIdx = document.createElement('td');
                tdIdx.style.verticalAlign = 'top';
                tdIdx.style.paddingTop = '8px';
                const idxLine = document.createElement('div');
                idxLine.style.cssText = 'font-weight:700; color:#f0c964; font-size:0.8rem; margin-bottom:4px;';
                idxLine.textContent = `#${idx + 1}`;
                const spkIn = document.createElement('input');
                spkIn.type = 'text';
                spkIn.value = seg.speaker || '';
                spkIn.placeholder = 'S1';
                spkIn.title = 'Nhãn người nói (bấm để đổi tên)';
                const spkCol = speakerColor(seg.speaker);
                spkIn.style.cssText = `width:58px; padding:2px 5px; font-size:0.72rem; font-weight:700; text-align:center; border-radius:6px; color:${spkCol}; border-color:${spkCol}66; background:rgba(15,23,42,0.7);`;
                spkIn.addEventListener('input', () => {
                    seg.speaker = spkIn.value.trim();
                    const c = speakerColor(seg.speaker);
                    spkIn.style.color = c;
                    spkIn.style.borderColor = c + '66';
                    syncOutputsOnly();
                });
                tdIdx.append(idxLine, spkIn);

                const tdTime = document.createElement('td');
                tdTime.style.verticalAlign = 'top';
                tdTime.style.paddingTop = '8px';
                const timeWrap = document.createElement('div');
                timeWrap.style.cssText = 'display:flex; align-items:center; gap:4px;';
                const startIn = document.createElement('input');
                startIn.type = 'text';
                startIn.value = formatMsSrt(seg.startMs);
                startIn.style.cssText = 'width:94px; padding:4px 6px; font-family:monospace; font-size:0.74rem;';
                startIn.addEventListener('change', () => {
                    const parsed = parseFlexibleTimeToMs(startIn.value);
                    if (parsed != null) {
                        seg.startMs = parsed;
                        if (seg.endMs <= seg.startMs) seg.endMs = seg.startMs + 500;
                        startIn.value = formatMsSrt(seg.startMs);
                        endIn.value = formatMsSrt(seg.endMs);
                        syncOutputsOnly();
                    } else startIn.value = formatMsSrt(seg.startMs);
                });
                const arrow = document.createElement('span');
                arrow.textContent = '→';
                arrow.style.color = 'var(--muted)';
                const endIn = document.createElement('input');
                endIn.type = 'text';
                endIn.value = formatMsSrt(seg.endMs);
                endIn.style.cssText = 'width:94px; padding:4px 6px; font-family:monospace; font-size:0.74rem;';
                endIn.addEventListener('change', () => {
                    const parsed = parseFlexibleTimeToMs(endIn.value);
                    if (parsed != null) {
                        seg.endMs = Math.max(seg.startMs + 200, parsed);
                        endIn.value = formatMsSrt(seg.endMs);
                        syncOutputsOnly();
                    } else endIn.value = formatMsSrt(seg.endMs);
                });
                timeWrap.append(startIn, arrow, endIn);
                tdTime.appendChild(timeWrap);

                const tdText = document.createElement('td');
                const stack = document.createElement('div');
                stack.style.cssText = 'display:flex; flex-direction:column; gap:5px;';

                const row1 = document.createElement('div');
                row1.style.cssText = 'display:flex; align-items:center; gap:6px;';
                const badgeOrig = document.createElement('span');
                badgeOrig.textContent = 'GỐC';
                badgeOrig.style.cssText = 'font-size:0.68rem; font-weight:700; color:#f0c964; background:rgba(240,201,100,0.12); border:1px solid rgba(240,201,100,0.35); border-radius:5px; padding:2px 6px; min-width:54px; text-align:center;';
                const origIn = document.createElement('input');
                origIn.type = 'text';
                origIn.value = seg.text || '';
                origIn.placeholder = 'Dòng 1: Nội dung gốc (chưa dịch)...';
                origIn.style.cssText = 'flex:1; padding:4px 8px; font-size:0.84rem;';
                origIn.addEventListener('input', () => { seg.text = origIn.value; syncOutputsOnly(); });
                row1.append(badgeOrig, origIn);

                const row2 = document.createElement('div');
                row2.style.cssText = 'display:flex; align-items:center; gap:6px;';
                const badgeVi = document.createElement('span');
                badgeVi.textContent = 'DỊCH VI';
                badgeVi.style.cssText = 'font-size:0.68rem; font-weight:700; color:#5eead4; background:rgba(45,212,191,0.12); border:1px solid rgba(45,212,191,0.35); border-radius:5px; padding:2px 6px; min-width:54px; text-align:center;';
                const viIn = document.createElement('input');
                viIn.type = 'text';
                viIn.value = seg.viText || '';
                viIn.placeholder = 'Dòng 2: Bản dịch sang Tiếng Việt...';
                viIn.style.cssText = 'flex:1; padding:4px 8px; font-size:0.84rem; border-color:rgba(45,212,191,0.3); color:#e2f8f5;';
                viIn.addEventListener('input', () => { seg.viText = viIn.value; syncOutputsOnly(); });
                row2.append(badgeVi, viIn);

                stack.append(row1, row2);
                tdText.appendChild(stack);

                const tdAct = document.createElement('td');
                tdAct.style.textAlign = 'right';
                tdAct.style.whiteSpace = 'nowrap';
                tdAct.style.verticalAlign = 'top';
                tdAct.style.paddingTop = '8px';

                const playBtn = document.createElement('button');
                playBtn.type = 'button';
                playBtn.className = 'btn-secondary btn-sm';
                playBtn.style.padding = '4px 8px';
                playBtn.style.marginRight = '4px';
                playBtn.title = 'Phát đúng đoạn này trong Video/Audio';
                playBtn.textContent = '▶';
                playBtn.disabled = !sttFileUrl;
                playBtn.addEventListener('click', () => playSegmentClip(seg.startMs, seg.endMs));

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn-secondary btn-sm';
                delBtn.style.padding = '4px 8px';
                delBtn.title = 'Xoá dòng này';
                delBtn.textContent = '🗑';
                delBtn.addEventListener('click', () => { sttSegments.splice(idx, 1); renderSegments(); });

                tdAct.append(playBtn, delBtn);
                tr.append(tdIdx, tdTime, tdText, tdAct);
                segBody.appendChild(tr);
            });

            syncOutputsOnly();
        }

        function syncFromPlainTextarea(ta, field) {
            if (!ta) return;
            ta.addEventListener('input', () => {
                const lines = ta.value.split(/\r?\n/);
                if (!sttSegments.length) {
                    let cursor = 0;
                    sttSegments = lines.filter(l => l.trim()).map(l => {
                        const dur = Math.max(1800, Math.min(8000, l.trim().length * 75));
                        const seg = { startMs: cursor, endMs: cursor + dur, speaker: 'S1', text: '', viText: '' };
                        seg[field] = l.trim();
                        cursor += dur + 200;
                        return seg;
                    });
                } else {
                    lines.forEach((line, i) => {
                        if (i < sttSegments.length) {
                            sttSegments[i][field] = line.trim();
                        } else if (line.trim()) {
                            const prevEnd = sttSegments.length ? sttSegments[sttSegments.length - 1].endMs : 0;
                            const dur = Math.max(1800, Math.min(8000, line.trim().length * 75));
                            const seg = { startMs: prevEnd + 200, endMs: prevEnd + 200 + dur, speaker: 'S1', text: '', viText: '' };
                            seg[field] = line.trim();
                            sttSegments.push(seg);
                        }
                    });
                }
                segCountEl.textContent = String(sttSegments.length);
                srtPreviewBox.value = buildSrtString();
                updateFloatingWindow();
            });
            ta.addEventListener('blur', () => renderSegments());
        }
        syncFromPlainTextarea(plainOrigTa, 'text');
        syncFromPlainTextarea(plainViTa, 'viText');

        async function retranslateAllSegments(mode) {
            if (!sttSegments.length) return setElStatus(statusEl, 'Chưa có câu nào để dịch sang Tiếng Việt.', 'error');
            const texts = sttSegments.map(s => (s.text || '').trim());
            const btn = mode === 'online' ? retranslateOnlineBtn : retranslateOfflineBtn;
            if (btn) btn.disabled = true;
            setElStatus(statusEl, mode === 'online'
                ? `⏳ Đang dịch ${texts.length} câu sang Tiếng Việt (Google Translate)...`
                : `⏳ Đang dịch ${texts.length} câu sang Tiếng Việt 100% Offline (OpusMT)...`, 'info');
            try {
                const res = await fetch(`${API_BASE}/api/stt/translate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ texts, sourceLang: (langSel.value || 'auto').split('-')[0], mode })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
                const arr = Array.isArray(data.translations) ? data.translations : [];
                arr.forEach((vi, i) => { if (i < sttSegments.length && vi) sttSegments[i].viText = String(vi).trim(); });
                renderSegments();
                setElStatus(statusEl, `✅ Đã dịch xong ${arr.length} câu sang Tiếng Việt!`, 'ok');
            } catch (err) {
                setElStatus(statusEl, 'Lỗi dịch sang Tiếng Việt: ' + err.message, 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        }
        if (retranslateOfflineBtn) retranslateOfflineBtn.addEventListener('click', () => retranslateAllSegments('offline'));
        if (retranslateOnlineBtn) retranslateOnlineBtn.addEventListener('click', () => retranslateAllSegments('online'));

        addRowBtn.addEventListener('click', () => {
            const lastEnd = sttSegments.length ? sttSegments[sttSegments.length - 1].endMs : 0;
            const startMs = sttSegments.length ? lastEnd + 200 : 0;
            sttSegments.push({ startMs, endMs: startMs + 3000, speaker: 'S1', text: '', viText: '' });
            renderSegments();
        });

        clearBtn.addEventListener('click', () => {
            sttSegments = [];
            micBaseOffsetMs = 0;
            curPartialOrig = '';
            curPartialVi = '';
            micTimerEl.textContent = '00:00.0';
            if (liveLatencyEl) liveLatencyEl.textContent = '';
            if (partialOrigEl) partialOrigEl.innerHTML = '<span style="color:var(--muted); font-style:italic;">Chọn nguồn thu rồi bấm "▶ Bắt đầu Realtime"...</span>';
            if (partialViEl) partialViEl.textContent = '';
            renderSegments();
            setElStatus(statusEl, 'Đã xoá toàn bộ phân đoạn.', 'info');
        });

        // ---------- 1. SOUNDTEXT REALTIME STREAMING (PARTIAL 1.2s + FINAL ON PAUSE) ----------
        let micRunning = false;
        let micStreams = [];
        let micAudioCtx = null;
        let micAnalyser = null;
        let micProcessor = null;
        let micVuRaf = null;
        let micClockInterval = null;
        let micStartPerf = 0;
        let micBaseOffsetMs = 0;

        let liveFullPcm16 = [];
        let livePhrasePcm16 = [];
        let livePhraseSamples = 0;
        let livePhraseStartMs = 0;
        let liveInSpeech = false;
        let liveSilenceMs = 0;
        let liveLastPartialPerf = 0;
        let livePartialBusy = false;
        let liveFinalQueue = [];
        let liveFinalBusy = false;

        function downsampleTo16k(float32Buf, fromRate) {
            if (fromRate === 16000) return new Float32Array(float32Buf);
            const ratio = fromRate / 16000;
            const outLen = Math.max(1, Math.floor(float32Buf.length / ratio));
            const out = new Float32Array(outLen);
            for (let i = 0; i < outLen; i++) {
                const idx = i * ratio;
                const i0 = Math.floor(idx);
                const i1 = Math.min(float32Buf.length - 1, i0 + 1);
                const frac = idx - i0;
                out[i] = float32Buf[i0] * (1 - frac) + float32Buf[i1] * frac;
            }
            return out;
        }

        function concatFloat32(arrs) {
            let total = 0;
            for (const a of arrs) total += a.length;
            const out = new Float32Array(total);
            let off = 0;
            for (const a of arrs) { out.set(a, off); off += a.length; }
            return out;
        }

        async function callRealtimeEndpoint(pcm16, isFinal) {
            const wavBuf = encodeMonoWav16(pcm16, 16000);
            const wavBlob = new Blob([wavBuf], { type: 'audio/wav' });
            const form = new FormData();
            form.append('file', wavBlob, 'chunk.wav');
            form.append('language', (langSel.value || 'vi').split('-')[0]);
            form.append('final', String(isFinal));
            form.append('translateToVi', String(!autoTransCb || autoTransCb.checked));

            const res = await fetch(`${API_BASE}/api/stt/realtime`, { method: 'POST', body: form });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            return data;
        }

        async function triggerPartialPreview() {
            if (livePartialBusy || !micRunning || !liveInSpeech || livePhraseSamples < 16000 * 0.45) return;
            livePartialBusy = true;
            liveLastPartialPerf = performance.now();
            try {
                // Chỉ lấy tối đa 7 giây gần nhất giống SoundText partial_window_s = 7.0 để luôn siêu nhanh (< 200ms)
                let pcm = concatFloat32(livePhrasePcm16);
                const maxSamples = 16000 * 7;
                if (pcm.length > maxSamples) pcm = pcm.subarray(pcm.length - maxSamples);
                const data = await callRealtimeEndpoint(pcm, false);
                if (micRunning && liveInSpeech && data.text) {
                    curPartialOrig = data.text;
                    curPartialVi = data.viText || '';
                    if (partialOrigEl) partialOrigEl.textContent = curPartialOrig;
                    if (partialViEl) partialViEl.textContent = (curPartialVi && curPartialVi.toLowerCase() !== curPartialOrig.toLowerCase()) ? ('🇻🇳 ' + curPartialVi) : '';
                    if (liveLatencyEl) liveLatencyEl.textContent = `${data.engine} · ${data.elapsedMs}ms`;
                    updateFloatingWindow();
                }
            } catch (_) {
            } finally {
                livePartialBusy = false;
            }
        }

        async function processFinalQueue() {
            if (liveFinalBusy || !liveFinalQueue.length) return;
            liveFinalBusy = true;
            while (liveFinalQueue.length) {
                const item = liveFinalQueue.shift();
                try {
                    const data = await callRealtimeEndpoint(item.pcm, true);
                    if (data.detectedLanguage) sttLastDetectedLang = data.detectedLanguage;
                    if (data.text) {
                        const spkLabel = sourceSel?.value === 'mic' ? 'YOU' : (sourceSel?.value === 'system' ? 'REMOTE' : 'LIVE');
                        sttSegments.push({
                            startMs: item.startMs,
                            endMs: Math.max(item.startMs + 350, item.endMs),
                            speaker: spkLabel,
                            text: data.text,
                            viText: data.viText || (data.detectedLanguage === 'vi' ? data.text : '')
                        });
                        curPartialOrig = '';
                        curPartialVi = '';
                        if (partialOrigEl && !liveInSpeech) {
                            partialOrigEl.innerHTML = '<span style="color:#5eead4;">✓ Đang lắng nghe câu tiếp theo...</span>';
                            if (partialViEl) partialViEl.textContent = '';
                        }
                        if (liveLatencyEl) liveLatencyEl.textContent = `${data.engine} · ${data.elapsedMs}ms`;
                        renderSegments();
                    }
                } catch (err) {
                    setElStatus(statusEl, 'Lỗi Realtime: ' + err.message, 'error');
                }
            }
            liveFinalBusy = false;
        }

        function flushPhraseFinal(hardSplit = false) {
            if (!livePhrasePcm16.length) return;
            const pcm = concatFloat32(livePhrasePcm16);
            const durMs = Math.round((pcm.length / 16000) * 1000);
            const startMs = Math.round(livePhraseStartMs);
            const endMs = startMs + durMs;

            if (hardSplit && pcm.length > 16000 * 0.8) {
                // Giữ lại 0.8s đuôi (carry overlap giống SoundText) để không cắt đứt từ ở điểm tách!
                const tail = pcm.slice(pcm.length - Math.floor(16000 * 0.8));
                livePhrasePcm16 = [tail];
                livePhraseSamples = tail.length;
                livePhraseStartMs = endMs - 800;
            } else {
                livePhrasePcm16 = [];
                livePhraseSamples = 0;
                liveInSpeech = false;
                liveSilenceMs = 0;
            }

            if (pcm.length >= 16000 * 0.30) {
                liveFinalQueue.push({ pcm, startMs, endMs });
                processFinalQueue();
            }
        }

        async function acquireCaptureStream(sourceType) {
            const opened = [];
            if (sourceType === 'mic') {
                const ms = await navigator.mediaDevices.getUserMedia({ audio: true });
                opened.push(ms);
                return { mixedStream: ms, rawStreams: opened };
            }
            if (sourceType === 'system') {
                const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
                opened.push(ds);
                const audioTracks = ds.getAudioTracks();
                if (!audioTracks.length) {
                    ds.getTracks().forEach(t => t.stop());
                    throw new Error('Bạn chưa bật ô "Chia sẻ âm thanh tab / hệ thống" trong hộp thoại chọn màn hình!');
                }
                return { mixedStream: new MediaStream(audioTracks), rawStreams: opened };
            }
            const ms = await navigator.mediaDevices.getUserMedia({ audio: true });
            opened.push(ms);
            const ds = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
            opened.push(ds);
            const sysTracks = ds.getAudioTracks();
            if (!sysTracks.length) {
                opened.forEach(s => s.getTracks().forEach(t => t.stop()));
                throw new Error('Bạn chưa bật ô "Chia sẻ âm thanh tab / hệ thống"!');
            }
            const mixCtx = new (window.AudioContext || window.webkitAudioContext)();
            const dest = mixCtx.createMediaStreamDestination();
            mixCtx.createMediaStreamSource(ms).connect(dest);
            mixCtx.createMediaStreamSource(new MediaStream(sysTracks)).connect(dest);
            micAudioCtx = mixCtx;
            return { mixedStream: dest.stream, rawStreams: opened };
        }

        function stopAudioGraph() {
            if (micVuRaf) { cancelAnimationFrame(micVuRaf); micVuRaf = null; }
            if (vuBar) vuBar.style.width = '0%';
            if (micProcessor) { try { micProcessor.disconnect(); } catch (_) {} micProcessor = null; }
            if (micAnalyser) { try { micAnalyser.disconnect(); } catch (_) {} micAnalyser = null; }
            if (micAudioCtx) { try { micAudioCtx.close(); } catch (_) {} micAudioCtx = null; }
            micStreams.forEach(s => { try { s.getTracks().forEach(t => t.stop()); } catch (_) {} });
            micStreams = [];
        }

        function startVuMeter(ctx, srcNode) {
            micAnalyser = ctx.createAnalyser();
            micAnalyser.fftSize = 256;
            srcNode.connect(micAnalyser);
            const dataArr = new Uint8Array(micAnalyser.frequencyBinCount);
            const tick = () => {
                if (!micRunning || !micAnalyser) return;
                micAnalyser.getByteTimeDomainData(dataArr);
                let sum = 0;
                for (let i = 0; i < dataArr.length; i++) {
                    const v = (dataArr[i] - 128) / 128;
                    sum += v * v;
                }
                const pct = Math.min(100, Math.round(Math.sqrt(sum / dataArr.length) * 360));
                if (vuBar) vuBar.style.width = `${pct}%`;
                micVuRaf = requestAnimationFrame(tick);
            };
            micVuRaf = requestAnimationFrame(tick);
        }

        micStartBtn.addEventListener('click', async () => {
            if (!navigator.mediaDevices) {
                return setElStatus(statusEl, 'Trình duyệt không hỗ trợ thu âm trực tiếp.', 'error');
            }
            const srcType = (sourceSel && sourceSel.value) ? sourceSel.value : 'mic';
            try {
                const { mixedStream, rawStreams } = await acquireCaptureStream(srcType);
                micStreams = rawStreams;
                const ctx = micAudioCtx || new (window.AudioContext || window.webkitAudioContext)();
                micAudioCtx = ctx;
                const srcNode = ctx.createMediaStreamSource(mixedStream);

                micRunning = true;
                micStartPerf = performance.now();
                liveFullPcm16 = [];
                livePhrasePcm16 = [];
                livePhraseSamples = 0;
                liveInSpeech = false;
                liveSilenceMs = 0;
                liveLastPartialPerf = performance.now();
                curPartialOrig = '';
                curPartialVi = '';

                micStartBtn.style.display = 'none';
                micStopBtn.style.display = 'inline-flex';
                if (liveBox) liveBox.style.borderColor = '#2dd4bf';
                if (partialOrigEl) partialOrigEl.innerHTML = '<span style="color:#5eead4;">🔴 Đang lắng nghe Realtime (Gipformer / SenseVoice)...</span>';
                if (partialViEl) partialViEl.textContent = '';

                startVuMeter(ctx, srcNode);
                if (micClockInterval) clearInterval(micClockInterval);
                micClockInterval = setInterval(() => {
                    micTimerEl.textContent = formatTimerClock(micBaseOffsetMs + (performance.now() - micStartPerf));
                }, 100);

                const proc = ctx.createScriptProcessor(4096, 1, 1);
                const silentGain = ctx.createGain();
                silentGain.gain.value = 0;
                srcNode.connect(proc);
                proc.connect(silentGain);
                silentGain.connect(ctx.destination);
                micProcessor = proc;

                const frameMs = (4096 / ctx.sampleRate) * 1000;
                let totalSamples16 = 0;

                proc.onaudioprocess = (ev) => {
                    if (!micRunning) return;
                    const pcm16 = downsampleTo16k(ev.inputBuffer.getChannelData(0), ctx.sampleRate);
                    liveFullPcm16.push(pcm16);

                    let sumSq = 0;
                    for (let i = 0; i < pcm16.length; i++) sumSq += pcm16[i] * pcm16[i];
                    const rms = Math.sqrt(sumSq / pcm16.length);

                    if (rms > 0.013) {
                        if (!liveInSpeech) {
                            liveInSpeech = true;
                            livePhraseStartMs = micBaseOffsetMs + (totalSamples16 * 1000 / 16000);
                            liveLastPartialPerf = performance.now();
                        }
                        liveSilenceMs = 0;
                        livePhrasePcm16.push(pcm16);
                        livePhraseSamples += pcm16.length;
                    } else if (liveInSpeech) {
                        liveSilenceMs += frameMs;
                        livePhrasePcm16.push(pcm16);
                        livePhraseSamples += pcm16.length;
                        if (liveSilenceMs >= 650) {
                            flushPhraseFinal(false);
                        }
                    }

                    // Cập nhật Partial Realtime mỗi 1.2 giây khi đang nói (trễ ~1-2s giống SoundText!)
                    if (liveInSpeech && (performance.now() - liveLastPartialPerf) >= 1200) {
                        triggerPartialPreview();
                    }

                    // Nếu nói liên tục > 9.5 giây -> tự chốt câu + giữ 0.8s đuôi không đứt từ
                    if (liveInSpeech && livePhraseSamples >= 16000 * 9.5) {
                        flushPhraseFinal(true);
                    }
                    totalSamples16 += pcm16.length;
                };

                setElStatus(statusEl, `🔴 Đang chạy SoundText Realtime (${sourceSel.options[sourceSel.selectedIndex].text})...`, 'info');
            } catch (err) {
                stopAudioGraph();
                setElStatus(statusEl, 'Không thể bắt đầu Realtime: ' + err.message, 'error');
            }
        });

        micStopBtn.addEventListener('click', () => {
            if (!micRunning) return;
            micRunning = false;
            micBaseOffsetMs += (performance.now() - micStartPerf);
            if (micClockInterval) { clearInterval(micClockInterval); micClockInterval = null; }
            micStartBtn.style.display = 'inline-flex';
            micStopBtn.style.display = 'none';
            if (liveBox) liveBox.style.borderColor = 'var(--border)';

            flushPhraseFinal(false);
            if (liveFullPcm16.length) {
                const fullWav = encodeMonoWav16(concatFloat32(liveFullPcm16), 16000);
                if (sttFileUrl) URL.revokeObjectURL(sttFileUrl);
                sttFileUrl = URL.createObjectURL(new Blob([fullWav], { type: 'audio/wav' }));
                sttIsVideo = false;
                if (videoWrap) videoWrap.style.display = 'none';
                fileAudio.src = sttFileUrl;
                fileAudio.style.display = 'block';
                sttBaseName = 'Noi_dung_realtime';
            }
            stopAudioGraph();
            if (partialOrigEl) partialOrigEl.innerHTML = '<span style="color:#5eead4;">✅ Đã dừng &amp; lưu phiên Realtime!</span>';
            if (partialViEl) partialViEl.textContent = '';
            setElStatus(statusEl, `✅ Đã dừng SoundText Realtime — hiện có ${sttSegments.length} câu song ngữ.`, 'ok');
            renderSegments();
        });

        // ---------- 2. XÁC ĐỊNH CHỮ TRONG VIDEO / AUDIO (SILERO VAD v5 + GIPFORMER / SENSEVOICE) ----------
        function handleSttFile(file) {
            if (!file) return;
            sttFile = file;
            sttBaseName = file.name.replace(/\.[^.]+$/, '') || 'video_transcript';
            const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
            fileMeta.textContent = `✅ Đã chọn: ${file.name} (${sizeMB} MB)`;
            if (sttFileUrl) URL.revokeObjectURL(sttFileUrl);
            sttFileUrl = URL.createObjectURL(file);

            sttIsVideo = (file.type && file.type.startsWith('video/')) || /\.(mp4|webm|mkv|mov|avi)$/i.test(file.name);
            if (sttIsVideo && videoPlayer && videoWrap) {
                fileAudio.style.display = 'none';
                fileAudio.removeAttribute('src');
                videoPlayer.src = sttFileUrl;
                videoWrap.style.display = 'block';
            } else {
                if (videoWrap) videoWrap.style.display = 'none';
                if (videoPlayer) videoPlayer.removeAttribute('src');
                fileAudio.src = sttFileUrl;
                fileAudio.style.display = 'block';
            }
            renderSegments();
            setElStatus(statusEl, 'Đã nạp file! Bấm "⚡ Xác định chữ trong Video / Audio (SoundText AI)" để trích xuất phụ đề 2 dòng siêu tốc.', 'info');
        }

        pickFileBtn.addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
        dropZone.addEventListener('click', () => fileInput.click());
        dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
        dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.classList.remove('dragover');
            if (e.dataTransfer.files && e.dataTransfer.files[0]) handleSttFile(e.dataTransfer.files[0]);
        });
        fileInput.addEventListener('change', () => { if (fileInput.files[0]) handleSttFile(fileInput.files[0]); });

        if (videoRunBtn) {
            videoRunBtn.addEventListener('click', async () => {
                if (!sttFile) return setElStatus(statusEl, 'Vui lòng chọn file Video hoặc Audio trước.', 'error');
                videoRunBtn.disabled = true;
                const wantVi = !autoTransCb || autoTransCb.checked;
                const wantDenoise = Boolean(denoiseCb && denoiseCb.checked);
                const wantDiarize = Boolean(diarizeCb && diarizeCb.checked);
                setElStatus(statusEl, `⏳ Đang tách âm thanh từ Video/Audio → Silero VAD v5${wantDenoise ? ' + AI Lọc tạp âm' : ''} → SoundText ASR (${langSel.value})...`, 'info');
                try {
                    const rawBytes = await sttFile.arrayBuffer();
                    const wavBlob = await convertAudioBytesToWavBlob(rawBytes, wantDenoise ? SAMPLE_RATE : 16000);

                    const form = new FormData();
                    form.append('file', wavBlob, 'media.wav');
                    form.append('language', (langSel.value || 'vi').split('-')[0]);
                    form.append('translateToVi', String(wantVi));
                    form.append('denoise', String(wantDenoise));
                    form.append('diarize', String(wantDiarize));

                    const res = await fetch(`${API_BASE}/api/stt/video`, { method: 'POST', body: form });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

                    if (data.detectedLanguage) sttLastDetectedLang = data.detectedLanguage;
                    sttSegments = Array.isArray(data.segments)
                        ? data.segments.map(s => ({
                            startMs: Math.round(Number(s.startMs ?? (s.start || 0) * 1000)),
                            endMs: Math.round(Number(s.endMs ?? (s.end || 0) * 1000)),
                            speaker: String(s.speaker || '').trim(),
                            text: String(s.text || '').trim(),
                            viText: String(s.viText || '').trim()
                        })).filter(s => s.text.length > 0 || s.viText.length > 0)
                        : [];

                    renderSegments();
                    const sec = ((data.elapsedMs || 0) / 1000).toFixed(2);
                    const spkInfo = data.speakerCount > 1 ? ` · ${data.speakerCount} người nói` : '';
                    setElStatus(statusEl, `✅ ${data.engine} đã trích xuất ${sttSegments.length} câu từ ${data.durationSec}s media chỉ trong ${sec}s${spkInfo}!`, 'ok');
                } catch (err) {
                    setElStatus(statusEl, 'Lỗi xác định chữ trong Video/Audio: ' + err.message, 'error');
                } finally {
                    videoRunBtn.disabled = false;
                }
            });
        }

        // ---------- 3. XUẤT FILE (.TXT / .SRT / .VTT / .JSON) & CHUYỂN TAB ----------
        function ensureHasContent() {
            if (!sttSegments.length) {
                setElStatus(statusEl, 'Chưa có nội dung để xuất. Hãy chạy Realtime hoặc nạp Video/Audio trước.', 'error');
                return false;
            }
            return true;
        }

        exportTxtBtn.addEventListener('click', () => {
            if (!ensureHasContent()) return;
            triggerBlobDownload(new Blob([buildTxtString()], { type: 'text/plain;charset=utf-8' }), `${sttBaseName}.txt`);
            setElStatus(statusEl, `✅ Đã tải xuống ${sttBaseName}.txt`, 'ok');
        });

        exportSrtBtn.addEventListener('click', () => {
            if (!ensureHasContent()) return;
            triggerBlobDownload(new Blob([buildSrtString()], { type: 'application/x-subrip;charset=utf-8' }), `${sttBaseName}.srt`);
            setElStatus(statusEl, `✅ Đã tải xuống ${sttBaseName}.srt`, 'ok');
        });

        exportVttBtn.addEventListener('click', () => {
            if (!ensureHasContent()) return;
            triggerBlobDownload(new Blob([buildVttString()], { type: 'text/vtt;charset=utf-8' }), `${sttBaseName}.vtt`);
            setElStatus(statusEl, `✅ Đã tải xuống ${sttBaseName}.vtt`, 'ok');
        });

        exportJsonBtn.addEventListener('click', () => {
            if (!ensureHasContent()) return;
            triggerBlobDownload(new Blob([buildJsonString()], { type: 'application/json;charset=utf-8' }), `${sttBaseName}.json`);
            setElStatus(statusEl, `✅ Đã tải xuống ${sttBaseName}.json`, 'ok');
        });

        copyBtn.addEventListener('click', async () => {
            if (!ensureHasContent()) return;
            const payload = activeSubTab === 'srtpreview' ? buildSrtString() : buildTxtString();
            try {
                await navigator.clipboard.writeText(payload);
                setElStatus(statusEl, `✅ Đã sao chép ${activeSubTab === 'srtpreview' ? 'nội dung .SRT' : 'văn bản .TXT'} vào Clipboard!`, 'ok');
            } catch (err) {
                setElStatus(statusEl, 'Không thể sao chép tự động: ' + err.message, 'error');
            }
        });

        const sendToDubBtn = document.getElementById('sttSendToDubBtn');
        if (sendToDubBtn) {
            sendToDubBtn.addEventListener('click', () => {
                if (!ensureHasContent()) return;
                if (window.VieDubStudio && typeof window.VieDubStudio.importFromStt === 'function') {
                    window.VieDubStudio.importFromStt(sttSegments, sttFile, sttBaseName);
                }
                switchTab('dub');
            });
        }

        sendToSrtBtn.addEventListener('click', () => {
            if (!ensureHasContent()) return;
            const dubMode = currentExportMode() === 'orig' ? 'orig' : 'vi';
            const srt = buildSrtString(dubMode);
            if (typeof srtInput !== 'undefined' && srtInput) srtInput.value = srt;
            if (typeof loadSrtText === 'function') loadSrtText(srt, `${sttBaseName}.srt`);
            switchTab('srt');
        });

        sendToTtsBtn.addEventListener('click', () => {
            if (!ensureHasContent()) return;
            const ttsMode = currentExportMode() === 'orig' ? 'orig' : 'vi';
            const txt = buildTxtString(ttsMode);
            if (typeof textInput !== 'undefined' && textInput) {
                textInput.value = txt;
                textInput.dispatchEvent(new Event('input'));
            }
            switchTab('tts');
        });

        renderSegments();
    })();

    // ==================== TAB 9: OMNIVOICE STUDIO (VOICE DESIGN & VOICE CLONE) ====================
    (() => {
        const subtabBtns = document.querySelectorAll('[data-ov-subtab]');
        const panelDesign = document.getElementById('ovPanelDesign');
        const panelClone = document.getElementById('ovPanelClone');
        const engineBadge = document.getElementById('ovEngineBadge');
        if (!panelDesign || !panelClone) return;

        let activeOvSubtab = 'design';

        // Chuyển đổi sub-tab Thiết kế giọng nói / Nhân bản giọng nói
        subtabBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                activeOvSubtab = btn.dataset.ovSubtab;
                subtabBtns.forEach(b => b.classList.toggle('active', b === btn));
                panelDesign.classList.toggle('active', activeOvSubtab === 'design');
                panelClone.classList.toggle('active', activeOvSubtab === 'clone');
            });
        });

        async function refreshOmniVoiceStatus() {
            if (!engineBadge) return;
            try {
                const res = await fetch(`${API_BASE}/api/omnivoice/status`);
                if (!res.ok) return;
                const st = await res.json();
                if (st.ready) {
                    engineBadge.textContent = `🟢 Engine: OmniVoice ONNX FP16 (k2-fsa/OmniVoice · ${st.languageCount || 647} ngôn ngữ · 24 kHz)`;
                } else if (st.error) {
                    engineBadge.textContent = `❌ OmniVoice ONNX lỗi: ${st.error}`;
                } else {
                    engineBadge.textContent = `⏳ Đang nạp OmniVoice ONNX FP16 (models/omnivoice)...`;
                    setTimeout(refreshOmniVoiceStatus, 2500);
                }
            } catch (_) {}
        }
        refreshOmniVoiceStatus();

        function b64ToWavUrl(b64) {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const blob = new Blob([bytes], { type: 'audio/wav' });
            return URL.createObjectURL(blob);
        }

        // ---------- 1. SUB-TAB THIẾT KẾ GIỌNG NÓI (VOICE DESIGN) ----------
        const vdText = document.getElementById('ovVdText');
        const vdLang = document.getElementById('ovVdLang');
        const vdGender = document.getElementById('ovVdGender');
        const vdAge = document.getElementById('ovVdAge');
        const vdPitch = document.getElementById('ovVdPitch');
        const vdStyle = document.getElementById('ovVdStyle');
        const vdEnAccent = document.getElementById('ovVdEnAccent');
        const vdZhDialect = document.getElementById('ovVdZhDialect');
        const vdSpeed = document.getElementById('ovVdSpeed');
        const vdSpeedVal = document.getElementById('ovVdSpeedVal');
        const vdDuration = document.getElementById('ovVdDuration');
        const vdSteps = document.getElementById('ovVdSteps');
        const vdStepsVal = document.getElementById('ovVdStepsVal');
        const vdCfg = document.getElementById('ovVdCfg');
        const vdCfgVal = document.getElementById('ovVdCfgVal');
        const vdDenoise = document.getElementById('ovVdDenoise');
        const vdPreprocess = document.getElementById('ovVdPreprocess');
        const vdPostprocess = document.getElementById('ovVdPostprocess');
        const vdGenerateBtn = document.getElementById('ovVdGenerateBtn');
        const vdAudio = document.getElementById('ovVdAudio');
        const vdDownloadBtn = document.getElementById('ovVdDownloadBtn');
        const vdStatus = document.getElementById('ovVdStatus');
        const vdSaveVoiceBox = document.getElementById('ovVdSaveVoiceBox');
        const vdSaveName = document.getElementById('ovVdSaveName');
        const vdSaveBtn = document.getElementById('ovVdSaveBtn');

        // ---------- 2. SUB-TAB NHÂN BẢN GIỌNG NÓI (VOICE CLONE) ----------
        const vcText = document.getElementById('ovVcText');
        const vcRefFile = document.getElementById('ovVcRefFile');
        const vcRecordBtn = document.getElementById('ovVcRecordBtn');
        const vcFileInfo = document.getElementById('ovVcFileInfo');
        const vcRefPreview = document.getElementById('ovVcRefPreview');
        const vcRefText = document.getElementById('ovVcRefText');
        const vcLang = document.getElementById('ovVcLang');
        const vcInstruct = document.getElementById('ovVcInstruct');
        const vcSpeed = document.getElementById('ovVcSpeed');
        const vcSpeedVal = document.getElementById('ovVcSpeedVal');
        const vcDuration = document.getElementById('ovVcDuration');
        const vcSteps = document.getElementById('ovVcSteps');
        const vcStepsVal = document.getElementById('ovVcStepsVal');
        const vcCfg = document.getElementById('ovVcCfg');
        const vcCfgVal = document.getElementById('ovVcCfgVal');
        const vcDenoise = document.getElementById('ovVcDenoise');
        const vcPreprocess = document.getElementById('ovVcPreprocess');
        const vcPostprocess = document.getElementById('ovVcPostprocess');
        const vcGenerateBtn = document.getElementById('ovVcGenerateBtn');
        const vcAudio = document.getElementById('ovVcAudio');
        const vcDownloadBtn = document.getElementById('ovVcDownloadBtn');
        const vcStatus = document.getElementById('ovVcStatus');
        const vcSaveVoiceBox = document.getElementById('ovVcSaveVoiceBox');
        const vcSaveName = document.getElementById('ovVcSaveName');
        const vcSaveBtn = document.getElementById('ovVcSaveBtn');

        let lastDesignedVoicePayload = null;
        let vdAudioObjUrl = null;

        if (vdSpeed) vdSpeed.addEventListener('input', () => { vdSpeedVal.textContent = `${Number(vdSpeed.value).toFixed(2)}x`; });
        if (vdSteps) vdSteps.addEventListener('input', () => { vdStepsVal.textContent = vdSteps.value; });
        if (vdCfg) vdCfg.addEventListener('input', () => { vdCfgVal.textContent = Number(vdCfg.value).toFixed(1); });

        // Các nút câu mẫu (Voice Design)
        document.getElementById('ovVdSampleViBtn')?.addEventListener('click', () => {
            vdText.value = 'Xin chào! Đây là giọng nói được tạo tự động bởi OmniVoice. Chúc bạn có một ngày làm việc thật hiệu quả và vui vẻ!';
            vdLang.value = 'Vietnamese';
            setElStatus(vdStatus, '🇻🇳 Đã nạp câu mẫu Tiếng Việt.', 'info');
        });
        document.getElementById('ovVdSampleEnBtn')?.addEventListener('click', () => {
            vdText.value = 'Hello! Welcome to OmniVoice Studio. You can design custom voices or clone any voice in over six hundred languages.';
            vdLang.value = 'English';
            setElStatus(vdStatus, '🇬🇧 Đã nạp câu mẫu Tiếng Anh.', 'info');
        });
        document.getElementById('ovVdSampleLaughBtn')?.addEventListener('click', () => {
            vdText.value = '[surprise-wa] Thật không thể tin được! [laughter] Giọng nói này nghe tự nhiên quá chừng luôn! [confirmation-en] Đúng là cái mình đang tìm rồi!';
            vdLang.value = 'Vietnamese';
            setElStatus(vdStatus, '😄 Đã nạp câu mẫu Cười & Ngạc nhiên ([surprise-wa], [laughter], [confirmation-en]).', 'info');
        });
        document.getElementById('ovVdSampleTagsBtn')?.addEventListener('click', () => {
            vdText.value = '[question-ei] Này bạn ơi, [question-ah] hôm nay có tin gì mới thế? [surprise-oh] Thật vậy sao! [surprise-yo] Bất ngờ quá đi mất! [dissatisfaction-hnn] Tiếc là mình biết hơi muộn, [sigh] nhưng thôi [confirmation-en] vậy cũng vui lắm rồi [laughter]!';
            vdLang.value = 'Vietnamese';
            setElStatus(vdStatus, '🎭 Đã nạp câu mẫu kết hợp đầy đủ các thẻ biểu cảm Supported tags.', 'info');
        });

        // Chèn nhanh thẻ cảm xúc [laughter], [sigh], [surprise-oh] vào đúng ô văn bản của tab con đang mở
        document.querySelectorAll('.ov-tag-chip[data-insert-tag]').forEach(chip => {
            chip.addEventListener('click', () => {
                const tag = chip.dataset.insertTag;
                const targetTa = (activeOvSubtab === 'clone' && vcText) ? vcText : vdText;
                if (!targetTa) return;
                const start = targetTa.selectionStart ?? targetTa.value.length;
                const end = targetTa.selectionEnd ?? targetTa.value.length;
                const before = targetTa.value.slice(0, start);
                const after = targetTa.value.slice(end);
                const prefix = (before.length > 0 && !before.endsWith(' ')) ? ' ' : '';
                const suffix = (after.length > 0 && !after.startsWith(' ')) ? ' ' : '';
                targetTa.value = before + prefix + tag + suffix + after;
                targetTa.focus();
            });
        });

        // Các nút Preset phong cách giọng nói
        function applyVdPreset(g, a, p, s, en, zh, activeBtnId, label) {
            vdGender.value = g;
            vdAge.value = a;
            vdPitch.value = p;
            vdStyle.value = s;
            vdEnAccent.value = en;
            vdZhDialect.value = zh;
            ['ovPresetAutoBtn', 'ovPresetFemaleYoungBtn', 'ovPresetMaleDeepBtn', 'ovPresetWhisperBtn'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.classList.toggle('active', id === activeBtnId);
            });
            setElStatus(vdStatus, `🎛️ Đã chọn phong cách: ${label}`, 'info');
        }

        document.getElementById('ovPresetAutoBtn')?.addEventListener('click', () => {
            applyVdPreset('Auto', 'Auto', 'Auto', 'Auto', 'Auto', 'Auto', 'ovPresetAutoBtn', '✨ Tự động (Auto)');
        });
        document.getElementById('ovPresetFemaleYoungBtn')?.addEventListener('click', () => {
            applyVdPreset('Female', 'Young Adult', 'Moderate Pitch', 'Auto', 'Auto', 'Auto', 'ovPresetFemaleYoungBtn', '👩 Nữ trẻ, nhẹ nhàng');
        });
        document.getElementById('ovPresetMaleDeepBtn')?.addEventListener('click', () => {
            applyVdPreset('Male', 'Young Adult', 'Low Pitch', 'Auto', 'Auto', 'Auto', 'ovPresetMaleDeepBtn', '👨 Nam trầm ấm');
        });
        document.getElementById('ovPresetWhisperBtn')?.addEventListener('click', () => {
            applyVdPreset('Female', 'Young Adult', 'Low Pitch', 'Whisper', 'Auto', 'Auto', 'ovPresetWhisperBtn', '🤫 Thì thầm (Whisper)');
        });

        vdGenerateBtn?.addEventListener('click', async () => {
            const text = (vdText.value || '').trim();
            if (!text) {
                setElStatus(vdStatus, '⚠️ Vui lòng nhập văn bản cần đọc trước khi tạo giọng nói.', 'error');
                return;
            }
            vdGenerateBtn.disabled = true;
            vdGenerateBtn.textContent = '⏳ Đang thiết kế & tổng hợp giọng nói (Java 17 ONNX)...';
            setElStatus(vdStatus, '⏳ Đang tổng hợp giọng nói 48 kHz bằng Java 17 ONNX Runtime (models/omnivoice)...', 'info');
            try {
                const durVal = vdDuration.value ? Number(vdDuration.value) : null;
                const payload = {
                    text,
                    language: vdLang.value,
                    gender: vdGender.value,
                    age: vdAge.value,
                    pitch: vdPitch.value,
                    style: vdStyle.value,
                    enAccent: vdEnAccent.value,
                    zhDialect: vdZhDialect.value,
                    speed: Number(vdSpeed.value) || 1.0,
                    durationSec: (durVal && durVal > 0) ? durVal : null,
                    numStep: Number(vdSteps.value) || 32,
                    guidanceScale: Number(vdCfg.value) || 2.0,
                    denoise: vdDenoise.checked,
                    preprocessPrompt: vdPreprocess.checked,
                    postprocessOutput: vdPostprocess.checked
                };

                const res = await fetch(`${API_BASE}/api/omnivoice/design`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

                if (vdAudioObjUrl) URL.revokeObjectURL(vdAudioObjUrl);
                vdAudioObjUrl = b64ToWavUrl(data.audioBase64);
                vdAudio.src = vdAudioObjUrl;
                vdAudio.play().catch(() => {});

                vdDownloadBtn.href = vdAudioObjUrl;
                vdDownloadBtn.style.display = 'inline-flex';

                if (data.speaker_emb && data.speaker_emb.length > 0) {
                    lastDesignedVoicePayload = {
                        gender: vdGender.value === 'Female' ? 'female' : (vdGender.value === 'Male' ? 'male' : ''),
                        description: `OmniVoice: ${data.instructPrompt}`,
                        speaker_emb: data.speaker_emb,
                        codes: data.codes
                    };
                    vdSaveVoiceBox.style.display = 'block';
                }

                refreshOmniVoiceStatus();
                const sec = ((data.elapsedMs || 0) / 1000).toFixed(2);
                setElStatus(vdStatus, `✅ Hoàn thành! Độ dài audio: ${data.durationSec}s (xử lý trong ${sec}s) · Phong cách: ${data.instructPrompt} · ${data.baseVoiceSummary}`, 'ok');
            } catch (err) {
                setElStatus(vdStatus, '❌ Lỗi khi tạo giọng nói: ' + err.message, 'error');
            } finally {
                vdGenerateBtn.disabled = false;
                vdGenerateBtn.textContent = '✨ Tạo giọng nói (Java 17 ONNX Standalone)';
            }
        });

        vdSaveBtn?.addEventListener('click', async () => {
            if (!lastDesignedVoicePayload || !lastDesignedVoicePayload.speaker_emb) {
                setElStatus(vdStatus, '⚠️ Hãy bấm Tạo giọng nói trước khi lưu.', 'error');
                return;
            }
            const name = (vdSaveName.value || '').trim();
            if (!name) {
                setElStatus(vdStatus, '⚠️ Vui lòng đặt tên cho giọng thiết kế trước khi lưu.', 'error');
                vdSaveName.focus();
                return;
            }
            try {
                await LocalDB.putVoice({
                    id: name,
                    name,
                    description: lastDesignedVoicePayload.description,
                    gender: lastDesignedVoicePayload.gender,
                    isSaved: true,
                    isLocal: true,
                    engine: 'vieoffine',
                    speaker_emb: lastDesignedVoicePayload.speaker_emb,
                    codes: lastDesignedVoicePayload.codes
                });
                await loadVoices(name);
                setElStatus(vdStatus, `✅ Đã lưu giọng thiết kế "${name}" vào thư viện máy bạn! Bạn có thể chọn giọng này ở mọi tab.`, 'ok');
                vdSaveName.value = '';
            } catch (err) {
                setElStatus(vdStatus, '❌ Không lưu được giọng: ' + err.message, 'error');
            }
        });

        // ---------- SỰ KIỆN SUB-TAB NHÂN BẢN GIỌNG NÓI (VOICE CLONE) ----------
        let vcSelectedWavBlob = null;
        let vcPreviewUrl = null;
        let vcAudioObjUrl = null;
        let lastClonedVoicePayload = null;

        if (vcSpeed) vcSpeed.addEventListener('input', () => { vcSpeedVal.textContent = `${Number(vcSpeed.value).toFixed(2)}x`; });
        if (vcSteps) vcSteps.addEventListener('input', () => { vcStepsVal.textContent = vcSteps.value; });
        if (vcCfg) vcCfg.addEventListener('input', () => { vcCfgVal.textContent = Number(vcCfg.value).toFixed(1); });

        document.getElementById('ovVcSampleViBtn')?.addEventListener('click', () => {
            vcText.value = 'Xin chào mọi người, hôm nay thời tiết thật đẹp và mình rất vui được chia sẻ giọng nói mới này cùng các bạn.';
            vcLang.value = 'Vietnamese';
            setElStatus(vcStatus, '🇻🇳 Đã nạp câu mẫu Tiếng Việt.', 'info');
        });
        document.getElementById('ovVcSampleEnBtn')?.addEventListener('click', () => {
            vcText.value = 'Hello everyone, this is a zero-shot voice cloning test powered by OmniVoice.';
            vcLang.value = 'English';
            setElStatus(vcStatus, '🇬🇧 Đã nạp câu mẫu Tiếng Anh.', 'info');
        });
        document.getElementById('ovVcSampleTagsBtn')?.addEventListener('click', () => {
            vcText.value = '[surprise-wa] Không ngờ giọng nhân bản lại giống đến vậy! [question-oh] Bạn nghe có nhận ra giọng mình không? [laughter] Thật tuyệt vời!';
            vcLang.value = 'Vietnamese';
            setElStatus(vcStatus, '🎭 Đã nạp câu mẫu Biểu cảm ([surprise-wa], [question-oh], [laughter]).', 'info');
        });

        vcRefFile?.addEventListener('change', async () => {
            const file = vcRefFile.files && vcRefFile.files[0];
            if (!file) return;
            vcFileInfo.textContent = `⏳ Đang chuẩn bị file mẫu "${file.name}"...`;
            try {
                const rawBytes = await file.arrayBuffer();
                vcSelectedWavBlob = await convertAudioBytesToWavBlob(rawBytes, SAMPLE_RATE);
                if (vcPreviewUrl) URL.revokeObjectURL(vcPreviewUrl);
                vcPreviewUrl = URL.createObjectURL(vcSelectedWavBlob);
                vcRefPreview.src = vcPreviewUrl;
                vcRefPreview.style.display = 'block';
                const approxSec = ((vcSelectedWavBlob.size - 44) / (SAMPLE_RATE * 2)).toFixed(1);
                vcFileInfo.textContent = `✅ Đã nạp giọng mẫu: ${file.name} (~${approxSec}s · WAV 48 kHz)`;
                setElStatus(vcStatus, `Đã nạp file giọng mẫu "${file.name}" (~${approxSec}s). Bấm "✨ Nhân bản & Tạo giọng nói" để thực hiện.`, 'info');
            } catch (err) {
                vcSelectedWavBlob = null;
                vcFileInfo.textContent = `❌ Không đọc được file âm thanh: ${err.message}`;
            }
        });

        // Thu âm trực tiếp từ Microphone (3-10 giây)
        let micStream = null;
        let micCtx = null;
        let micProcessor = null;
        let micChunks = [];
        let isRecordingMic = false;

        async function stopMicRecording() {
            isRecordingMic = false;
            vcRecordBtn.textContent = '🎙️ Ghi âm trực tiếp';
            vcRecordBtn.classList.remove('active');
            if (micProcessor) { try { micProcessor.disconnect(); } catch (_) {} micProcessor = null; }
            const sr = micCtx ? micCtx.sampleRate : SAMPLE_RATE;
            if (micCtx) { try { await micCtx.close(); } catch (_) {} micCtx = null; }
            if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }

            let totalLen = 0;
            for (const c of micChunks) totalLen += c.length;
            if (totalLen < sr * 0.8) {
                vcFileInfo.textContent = '⚠️ Đoạn ghi âm quá ngắn (cần ít nhất 2-3 giây).';
                return;
            }
            const merged = new Float32Array(totalLen);
            let off = 0;
            for (const c of micChunks) { merged.set(c, off); off += c.length; }
            const resampled = resampleFloat32(merged, sr, SAMPLE_RATE);
            const wavBuf = encodeMonoWav16(resampled, SAMPLE_RATE);
            vcSelectedWavBlob = new Blob([wavBuf], { type: 'audio/wav' });
            if (vcPreviewUrl) URL.revokeObjectURL(vcPreviewUrl);
            vcPreviewUrl = URL.createObjectURL(vcSelectedWavBlob);
            vcRefPreview.src = vcPreviewUrl;
            vcRefPreview.style.display = 'block';
            const durSec = (resampled.length / SAMPLE_RATE).toFixed(1);
            vcFileInfo.textContent = `✅ Đã thu âm giọng mẫu trực tiếp (~${durSec}s · WAV 48 kHz)`;
            setElStatus(vcStatus, `Đã thu âm giọng mẫu trực tiếp (~${durSec}s). Bấm "✨ Nhân bản & Tạo giọng nói" để bắt đầu.`, 'info');
        }

        vcRecordBtn?.addEventListener('click', async () => {
            if (isRecordingMic) {
                await stopMicRecording();
                return;
            }
            try {
                micStream = await navigator.mediaDevices.getUserMedia({
                    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
                });
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                micCtx = new AudioCtx();
                const src = micCtx.createMediaStreamSource(micStream);
                micProcessor = micCtx.createScriptProcessor(4096, 1, 1);
                micChunks = [];
                isRecordingMic = true;
                micProcessor.onaudioprocess = (e) => {
                    if (!isRecordingMic) return;
                    micChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
                };
                src.connect(micProcessor);
                micProcessor.connect(micCtx.destination);
                vcRecordBtn.textContent = '⏹️ Dừng ghi âm';
                vcRecordBtn.classList.add('active');
                vcFileInfo.textContent = '🔴 Đang ghi âm giọng mẫu... Hãy nói rõ ràng 1–2 câu (3–8 giây) rồi bấm Dừng ghi âm.';
            } catch (err) {
                vcFileInfo.textContent = '❌ Không mở được Microphone: ' + err.message;
            }
        });

        vcGenerateBtn?.addEventListener('click', async () => {
            if (isRecordingMic) {
                await stopMicRecording();
            }
            const text = (vcText.value || '').trim();
            if (!text) {
                setElStatus(vcStatus, '⚠️ Vui lòng nhập văn bản cần đọc.', 'error');
                return;
            }
            if (!vcSelectedWavBlob) {
                setElStatus(vcStatus, '⚠️ Vui lòng tải lên hoặc ghi âm một đoạn giọng mẫu (3–10 giây).', 'error');
                return;
            }

            vcGenerateBtn.disabled = true;
            vcGenerateBtn.textContent = '⏳ Đang nhân bản & tổng hợp (Java 17 ONNX)...';
            setElStatus(vcStatus, '⏳ Đang nhân bản giọng nói 48 kHz bằng Java 17 ONNX Runtime (models/omnivoice)...', 'info');
            try {
                const form = new FormData();
                form.append('file', vcSelectedWavBlob, 'reference-48k.wav');
                form.append('text', text);
                form.append('refText', (vcRefText.value || '').trim());
                form.append('language', vcLang.value);
                form.append('instruct', (vcInstruct.value || '').trim());
                form.append('speed', String(Number(vcSpeed.value) || 1.0));
                if (vcDuration.value && Number(vcDuration.value) > 0) {
                    form.append('durationSec', String(Number(vcDuration.value)));
                }
                form.append('numStep', String(Number(vcSteps.value) || 32));
                form.append('guidanceScale', String(Number(vcCfg.value) || 2.0));
                form.append('denoise', vcDenoise.checked ? 'true' : 'false');
                form.append('preprocessPrompt', vcPreprocess.checked ? 'true' : 'false');
                form.append('postprocessOutput', vcPostprocess.checked ? 'true' : 'false');

                const res = await fetch(`${API_BASE}/api/omnivoice/clone`, {
                    method: 'POST',
                    body: form
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

                if (vcAudioObjUrl) URL.revokeObjectURL(vcAudioObjUrl);
                vcAudioObjUrl = b64ToWavUrl(data.audioBase64);
                vcAudio.src = vcAudioObjUrl;
                vcAudio.play().catch(() => {});

                vcDownloadBtn.href = vcAudioObjUrl;
                vcDownloadBtn.style.display = 'inline-flex';

                if (data.autoRefText && !(vcRefText.value || '').trim()) {
                    vcRefText.value = data.autoRefText;
                }

                if (data.speaker_emb && data.speaker_emb.length > 0) {
                    lastClonedVoicePayload = {
                        description: `OmniVoice Clone (${data.instructPrompt || 'giọng nhân bản'})`,
                        speaker_emb: data.speaker_emb,
                        codes: data.codes
                    };
                    vcSaveVoiceBox.style.display = 'block';
                }

                refreshOmniVoiceStatus();
                const sec = ((data.elapsedMs || 0) / 1000).toFixed(2);
                const refNote = data.autoRefText ? ` · Mẫu: "${data.autoRefText}"` : '';
                setElStatus(vcStatus, `✅ Hoàn thành! Độ dài audio: ${data.durationSec}s (xử lý trong ${sec}s) · ${data.baseVoiceSummary}${refNote}`, 'ok');
            } catch (err) {
                setElStatus(vcStatus, '❌ Lỗi khi nhân bản giọng nói: ' + err.message, 'error');
            } finally {
                vcGenerateBtn.disabled = false;
                vcGenerateBtn.textContent = '✨ Nhân bản & Tạo giọng nói (Java 17 ONNX Standalone)';
            }
        });

        vcSaveBtn?.addEventListener('click', async () => {
            if (!lastClonedVoicePayload || !lastClonedVoicePayload.speaker_emb) {
                setElStatus(vcStatus, '⚠️ Hãy bấm Nhân bản & Tạo giọng nói trước khi lưu.', 'error');
                return;
            }
            const name = (vcSaveName.value || '').trim();
            if (!name) {
                setElStatus(vcStatus, '⚠️ Vui lòng đặt tên cho giọng nhân bản trước khi lưu.', 'error');
                vcSaveName.focus();
                return;
            }
            try {
                await LocalDB.putVoice({
                    id: name,
                    name,
                    description: lastClonedVoicePayload.description,
                    gender: '',
                    isSaved: true,
                    isLocal: true,
                    engine: 'vieoffine',
                    speaker_emb: lastClonedVoicePayload.speaker_emb,
                    codes: lastClonedVoicePayload.codes
                });
                await loadVoices(name);
                setElStatus(vcStatus, `✅ Đã lưu giọng nhân bản "${name}" vào thư viện máy bạn!`, 'ok');
                vcSaveName.value = '';
            } catch (err) {
                setElStatus(vcStatus, '❌ Không lưu được giọng nhân bản: ' + err.message, 'error');
            }
        });
    })();

    // ==================== INITIAL LOAD ====================
    async function loadVoices(selectId = null) {
        try {
            const [res, localVoices] = await Promise.all([
                fetch(`${API_BASE}/api/voices`),
                LocalDB.getAllVoices()
            ]);
            const serverVoices = await res.json();
            if (!res.ok) throw new Error(serverVoices.error || 'Không thể tải danh sách giọng');

            // Gộp giọng lưu trên máy user lên trước, tránh trùng tên với server
            const merged = [];
            const seen = new Set();
            for (const lv of localVoices) {
                lv.isSaved = true;
                lv.isLocal = true;
                lv.engine = 'vieoffine';
                merged.push(lv);
                seen.add(lv.id);
            }
            for (const sv of serverVoices) {
                if (!seen.has(sv.id)) {
                    merged.push(sv);
                    seen.add(sv.id);
                }
            }

            allVoices = merged;
            voiceMap.clear();
            allVoices.forEach(v => voiceMap.set(v.id, v));

            document.getElementById('statVoices').textContent = `${allVoices.length} giọng (${localVoices.length} máy bạn)`;
            populateVoiceSelect(voiceSelect, selectId);
            populateVoiceSelect(srtVoiceSelect, selectId);
            const dubDefaultVoiceSelect = document.getElementById('dubDefaultVoiceSelect');
            if (dubDefaultVoiceSelect) populateVoiceSelect(dubDefaultVoiceSelect, selectId || localStorage.getItem('dub_default_voice'));
            populateVoiceSelect(readerVoiceSelect, selectId || localStorage.getItem('reader_voice'));
            VoicePicker.syncTriggerButtons();
            refreshSpeakerGrid();
            renderSavedVoicesList();
            if (voiceCatalog.length) renderVoiceCatalog();
            window.dispatchEvent(new CustomEvent('vieoffine:voices-updated'));
            setElStatus(ttsStatus, `Sẵn sàng — ${allVoices.length} giọng (${localVoices.length} lưu trên máy bạn + ${serverVoices.length} hệ thống).`, 'ok');
        } catch (err) {
            setElStatus(ttsStatus, err.message, 'error');
        }
    }

    window.VieStudioBridge = {
        API_BASE,
        SAMPLE_RATE,
        getAllVoices: () => allVoices,
        getVoiceMap: () => voiceMap,
        getVoiceDisplayLabel,
        populateVoiceSelect,
        openVoicePicker: (opts) => VoicePicker.open(opts),
        syncVoiceTriggers: () => VoicePicker.syncTriggerButtons(),
        fetchTtsWithCache,
        convertAudioBytesToWavBlob,
        parseWavToFloat32Mono,
        resampleFloat32,
        timeScaleWsola,
        encodeMonoWav16,
        parseSrt,
        formatMsSrt,
        formatMsShort,
        parseFlexibleTimeToMs,
        setElStatus,
        triggerDownload,
        triggerBlobDownload,
        getTemperature: () => parseFloat(tempRange?.value || '0.8') || 0.8,
        refreshCacheStats,
        switchTab
    };

    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            try {
                await fetch(`${API_BASE}/api/auth/logout`, { method: 'POST' });
            } catch (_) {}
            window.location.href = `${API_BASE}/login`;
        });
    }

    document.getElementById('reloadBtn').addEventListener('click', async () => {
        await fetch(`${API_BASE}/api/voices/reload`, { method: 'POST' });
        await loadVoices();
    });

    // ==================== HARDWARE GPU ACCELERATION CONTROLLER ====================
    const HardwareGpuController = (() => {
        const badgeEl = document.getElementById('statGpuBadge');
        const sidebarControls = document.getElementById('sidebarGpuControls');
        const enableAllBtn = document.getElementById('gpuEnableAllBtn');
        const disableAllBtn = document.getElementById('gpuDisableAllBtn');
        let lastHwState = null;

        function resolveKeysForToggle(cb) {
            const dyn = cb.dataset.gpuDynamic;
            if (dyn === 'tts') {
                return [document.getElementById('ttsEngineSelect')?.value === 'omnivoice' ? 'omnivoice' : 'vieoffine'];
            }
            if (dyn === 'dub') {
                return [document.getElementById('dubDefaultEngineSelect')?.value === 'omnivoice' ? 'omnivoice' : 'vieoffine'];
            }
            const raw = cb.dataset.gpuEngines || '';
            return raw.split(',').map(s => s.trim()).filter(Boolean);
        }

        function showTabGpuNotice(msg, type = 'ok') {
            const statusMap = {
                tts: 'ttsStatus',
                dub: 'dubStep3Status',
                stt: 'sttVideoStatus',
                separate: 'sepStatus',
                omnivoice: 'ovDesignStatus',
                voices: 'denoiseStatus'
            };
            const el = document.getElementById(statusMap[activeTab] || 'ttsStatus');
            if (el) setElStatus(el, msg, type);
        }

        function applyUi(hw) {
            if (!hw) return;
            lastHwState = hw;
            const gpuOk = Boolean(hw.gpuAvailable);
            const engines = hw.engines || {};
            const engineTotal = Math.max(1, Object.keys(engines).length);
            const activeGpuCount = Object.values(engines).filter(e => (e.activeDevice || '').includes('GPU')).length;

            if (badgeEl) {
                if (gpuOk) {
                    const shortName = (hw.gpuName || 'GPU').split(',')[0].replace(/^NVIDIA\s+GeForce\s+/i, '');
                    badgeEl.textContent = activeGpuCount > 0 ? `🟢 ${shortName} (${activeGpuCount}/${engineTotal})` : `⚡ ${shortName} (CPU)`;
                    badgeEl.style.color = activeGpuCount > 0 ? '#4ade80' : '#f0c964';
                    badgeEl.title = `Providers: ${(hw.availableProviders || []).join(', ')} · GPU: ${hw.gpuName || 'N/A'}`;
                } else {
                    badgeEl.textContent = 'CPU only';
                    badgeEl.style.color = '#94a3b8';
                    badgeEl.title = `Không phát hiện GPU Execution Provider (${(hw.availableProviders || []).join(', ')})`;
                }
            }
            if (sidebarControls) {
                sidebarControls.style.display = gpuOk ? 'flex' : 'none';
            }

            document.querySelectorAll('.gpu-engine-toggle').forEach(cb => {
                const keys = resolveKeysForToggle(cb);
                cb.disabled = !gpuOk;
                if (!gpuOk) {
                    cb.checked = false;
                    return;
                }
                const allActiveGpu = keys.length > 0 && keys.every(k => {
                    const info = engines[k];
                    return info && ((info.activeDevice || '').includes('GPU') || info.useGpu);
                });
                cb.checked = allActiveGpu;
                const devSummary = keys.map(k => `${engines[k]?.label || k}: ${engines[k]?.activeDevice || 'CPU'}`).join(' · ');
                const pill = cb.closest('.gpu-toggle-pill') || cb.closest('label');
                if (pill) pill.title = devSummary;
            });

            const ovBadge = document.getElementById('ovEngineBadge');
            if (ovBadge && engines.omnivoice && engines.omnivoice.ready) {
                const dev = engines.omnivoice.activeDevice || 'CPU';
                ovBadge.textContent = `🟢 Engine: OmniVoice FP16 (${dev})`;
            }
        }

        async function refresh() {
            try {
                const res = await fetch(`${API_BASE}/api/hardware/status`);
                if (!res.ok) return;
                const hw = await res.json();
                applyUi(hw);
            } catch (_) {}
        }

        async function switchEngineGpu(engineArg, useGpu) {
            const toggles = Array.from(document.querySelectorAll('.gpu-engine-toggle'));
            toggles.forEach(t => { t.disabled = true; });
            if (enableAllBtn) enableAllBtn.disabled = true;
            if (disableAllBtn) disableAllBtn.disabled = true;
            showTabGpuNotice(`⏳ Đang nạp lại mô hình ONNX sang ${useGpu ? 'GPU (DirectML)' : 'CPU'}...`, 'info');

            try {
                const res = await fetch(`${API_BASE}/api/hardware/gpu`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ engine: engineArg, useGpu: Boolean(useGpu), deviceId: 0 })
                });
                const hw = await res.json();
                if (!res.ok) throw new Error(hw.error || `HTTP ${res.status}`);
                applyUi(hw);

                const keys = engineArg === 'all' ? Object.keys(hw.engines || {}) : engineArg.split(',').map(s => s.trim());
                const fallbackErrs = keys.map(k => hw.engines?.[k]?.lastError).filter(Boolean);
                const sec = ((hw.elapsedMs || 0) / 1000).toFixed(2);
                if (useGpu && fallbackErrs.length) {
                    showTabGpuNotice(`⚠️ Một số model tự quay về CPU để đảm bảo tương thích (${fallbackErrs[0]})`, 'info');
                } else {
                    const devs = keys.map(k => `${hw.engines?.[k]?.label || k} → ${hw.engines?.[k]?.activeDevice || 'CPU'}`).join(' | ');
                    showTabGpuNotice(`✅ Đã chuyển thiết bị trong ${sec}s: ${devs}`, 'ok');
                }
            } catch (err) {
                showTabGpuNotice(`❌ Không chuyển được chế độ GPU: ${err.message}`, 'error');
                if (lastHwState) applyUi(lastHwState);
            } finally {
                if (enableAllBtn) enableAllBtn.disabled = false;
                if (disableAllBtn) disableAllBtn.disabled = false;
            }
        }

        document.querySelectorAll('.gpu-engine-toggle').forEach(cb => {
            cb.addEventListener('change', () => {
                const keys = resolveKeysForToggle(cb);
                if (keys.length) switchEngineGpu(keys.join(','), cb.checked);
            });
        });

        document.getElementById('ttsEngineSelect')?.addEventListener('change', () => {
            if (lastHwState) applyUi(lastHwState);
        });
        document.getElementById('dubDefaultEngineSelect')?.addEventListener('change', () => {
            if (lastHwState) applyUi(lastHwState);
        });

        enableAllBtn?.addEventListener('click', () => switchEngineGpu('all', true));
        disableAllBtn?.addEventListener('click', () => switchEngineGpu('all', false));

        return { refresh };
    })();

    loadVoices();
    loadVoiceCatalog();
    syncOmniTagButtonsState();
    HardwareGpuController.refresh();
    loadStories();
    refreshCacheStats();
})();