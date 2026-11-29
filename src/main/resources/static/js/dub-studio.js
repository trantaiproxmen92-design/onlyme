(() => {
    const B = window.VieStudioBridge;
    if (!B) return;

    const {
        API_BASE,
        SAMPLE_RATE,
        getAllVoices,
        getVoiceDisplayLabel,
        populateVoiceSelect,
        openVoicePicker,
        syncVoiceTriggers,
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
        getTemperature,
        refreshCacheStats
    } = B;

    // ==================== DOM ELEMENTS ====================
    const stepTabs = document.querySelectorAll('#dubStepTabs .dub-step-tab');
    const stepPanes = document.querySelectorAll('#tab-dub .dub-step-pane');
    const gotoStepBtns = document.querySelectorAll('#tab-dub .dub-goto-step-btn');
    const step1Sub = document.getElementById('dubStep1Sub');
    const step2Sub = document.getElementById('dubStep2Sub');
    const step3Sub = document.getElementById('dubStep3Sub');
    const step4Sub = document.getElementById('dubStep4Sub');

    // Step 1
    const videoDropZone = document.getElementById('dubVideoDropZone');
    const videoFileInput = document.getElementById('dubVideoFileInput');
    const folderInput = document.getElementById('dubFolderInput');
    const pickVideoBtn = document.getElementById('dubPickVideoBtn');
    const pickFolderBtn = document.getElementById('dubPickFolderBtn');
    const videoFileMeta = document.getElementById('dubVideoFileMeta');
    const videoUrlInput = document.getElementById('dubVideoUrlInput');
    const fetchUrlBtn = document.getElementById('dubFetchUrlBtn');
    const cookieModeSelect = document.getElementById('dubCookieModeSelect');
    const cookiesFileInput = document.getElementById('dubCookiesFileInput');
    const uploadCookiesBtn = document.getElementById('dubUploadCookiesBtn');
    const importSrtInput = document.getElementById('dubImportSrtInput');
    const importSrtBtn = document.getElementById('dubImportSrtBtn');
    const resetAllBtn = document.getElementById('dubResetAllBtn');

    const sttLangSelect = document.getElementById('dubSttLangSelect');
    const sttTranslateCb = document.getElementById('dubSttTranslateCb');
    const sttDiarizeCb = document.getElementById('dubSttDiarizeCb');
    const sttDenoiseCb = document.getElementById('dubSttDenoiseCb');
    const extractBgmCb = document.getElementById('dubExtractBgmCb');
    const runSttBtn = document.getElementById('dubRunSttBtn');
    const batchSttBtn = document.getElementById('dubBatchSttBtn');
    const batchSttCount = document.getElementById('dubBatchSttCount');
    const batchQueueBox = document.getElementById('dubBatchQueueBox');
    const batchTotalCount = document.getElementById('dubBatchTotalCount');
    const clearBatchQueueBtn = document.getElementById('dubClearBatchQueueBtn');
    const batchQueueList = document.getElementById('dubBatchQueueList');
    const step1ProgressWrap = document.getElementById('dubStep1ProgressWrap');
    const step1ProgressFill = document.getElementById('dubStep1ProgressFill');
    const step1Status = document.getElementById('dubStep1Status');

    // Step 2
    const step2BatchBar = document.getElementById('dubStep2BatchBar');
    const srtSummaryBadge = document.getElementById('dubSrtSummaryBadge');
    const styleChips = document.querySelectorAll('#dubStyleChips .dub-style-chip');
    const styleSelect = document.getElementById('dubStyleSelect');
    const userStylesOptgroup = document.getElementById('dubUserStylesOptgroup');
    const saveCustomStyleBtn = document.getElementById('dubSaveCustomStyleBtn');
    const deleteCustomStyleBtn = document.getElementById('dubDeleteCustomStyleBtn');
    const customStyleNameWrap = document.getElementById('dubCustomStyleNameWrap');
    const customStyleNameInput = document.getElementById('dubCustomStyleNameInput');
    const styleGuideInput = document.getElementById('dubStyleGuideInput');
    const toneSelect = document.getElementById('dubToneSelect');
    const customStyleNote = document.getElementById('dubCustomStyleNote');
    const lengthRuleSelect = document.getElementById('dubLengthRuleSelect');
    const aiSubtabs = document.querySelectorAll('#tab-dub .dub-ai-subtab');
    const aiPanes = document.querySelectorAll('#tab-dub .dub-ai-pane');

    const aiProviderSelect = document.getElementById('dubAiProviderSelect');
    const aiModelInput = document.getElementById('dubAiModelInput');
    const aiApiKeyInput = document.getElementById('dubAiApiKeyInput');
    const aiBaseUrlInput = document.getElementById('dubAiBaseUrlInput');
    const aiPromptBox = document.getElementById('dubAiPromptBox');
    const buildPromptBtn = document.getElementById('dubBuildPromptBtn');
    const copyPromptBtn = document.getElementById('dubCopyPromptBtn');
    const copyAndOpenGeminiBtn = document.getElementById('dubCopyAndOpenGeminiBtn');
    const batchBuildPromptBtn = document.getElementById('dubBatchBuildPromptBtn');
    const batchCallAiBtn = document.getElementById('dubBatchCallAiBtn');
    const batchAiCount = document.getElementById('dubBatchAiCount');
    const callAiBtn = document.getElementById('dubCallAiBtn');

    const origSrtBox = document.getElementById('dubOrigSrtBox');
    const reloadFromOrigSrtBtn = document.getElementById('dubReloadFromOrigSrtBtn');
    const downloadOrigSrtBtn = document.getElementById('dubDownloadOrigSrtBtn');

    const rewrittenSrtBox = document.getElementById('dubRewrittenSrtBox');
    const applyRewrittenSrtBtn = document.getElementById('dubApplyRewrittenSrtBtn');
    const downloadRewrittenSrtBtn = document.getElementById('dubDownloadRewrittenSrtBtn');
    const openGeminiNewTabBtn = document.getElementById('dubOpenGeminiNewTabBtn');
    const step2Status = document.getElementById('dubStep2Status');

    // Step 3
    const defaultVoiceSelect = document.getElementById('dubDefaultVoiceSelect');
    const defaultEngineSelect = document.getElementById('dubDefaultEngineSelect');
    const defaultStyleSelect = document.getElementById('dubDefaultStyleSelect');
    const syncModeSelect = document.getElementById('dubSyncModeSelect');
    const maxSpeedSelect = document.getElementById('dubMaxSpeedSelect');
    const globalOffsetMs = document.getElementById('dubGlobalOffsetMs');

    const synthAllBtn = document.getElementById('dubSynthAllBtn');
    const batchSynthAllBtn = document.getElementById('dubBatchSynthAllBtn');
    const batchSynthCount = document.getElementById('dubBatchSynthCount');
    const step3VideoMenu = document.getElementById('dubStep3VideoMenu');
    const synthBtnCount = document.getElementById('dubSynthBtnCount');
    const stopSynthBtn = document.getElementById('dubStopSynthBtn');
    const rebuildMasterBtn = document.getElementById('dubRebuildMasterBtn');
    const synthProgressWrap = document.getElementById('dubSynthProgressWrap');
    const synthProgressFill = document.getElementById('dubSynthProgressFill');
    const step3Status = document.getElementById('dubStep3Status');

    const previewVideo = document.getElementById('dubPreviewVideo');
    const videoEmptyOverlay = document.getElementById('dubVideoEmptyOverlay');
    const videoSubOverlay = document.getElementById('dubVideoSubOverlay');

    const origVolRange = document.getElementById('dubOrigVolRange');
    const origVolVal = document.getElementById('dubOrigVolVal');
    const bgmVolRange = document.getElementById('dubBgmVolRange');
    const bgmVolVal = document.getElementById('dubBgmVolVal');
    const bgmStateTag = document.getElementById('dubBgmStateTag');
    const extractBgmNowBtn = document.getElementById('dubExtractBgmNowBtn');
    const voiceVolRange = document.getElementById('dubVoiceVolRange');
    const voiceVolVal = document.getElementById('dubVoiceVolVal');
    const subDisplayMode = document.getElementById('dubSubDisplayMode');
    const burnSubCb = document.getElementById('dubBurnSubCb');

    const masterInfo = document.getElementById('dubMasterInfo');
    const masterAudio = document.getElementById('dubMasterAudio');
    const bgmAudio = document.getElementById('dubBgmAudio');
    const singleCueAudio = document.getElementById('dubSingleCueAudio');

    // Character Filter Pills, Table & Studio Cue Cards Controls
    const charPillsBar = document.getElementById('dubCharPillsBar');
    const toggleRolesPanelBtn = document.getElementById('dubToggleRolesPanelBtn');
    const charTableBox = document.getElementById('dubCharTableBox');
    const addCharacterBtn = document.getElementById('dubAddCharacterBtn');
    const showAllSpeakersBtn = document.getElementById('dubShowAllSpeakersBtn');
    const charFilterTableBody = document.getElementById('dubCharFilterTableBody');
    const activeFilterBanner = document.getElementById('dubActiveFilterBanner');
    const activeFilterText = document.getElementById('dubActiveFilterText');
    const synthFilteredSpeakerBtn = document.getElementById('dubSynthFilteredSpeakerBtn');
    const clearSpeakerFilterBtn = document.getElementById('dubClearSpeakerFilterBtn');

    const cueSearchInput = document.getElementById('dubCueSearchInput');
    const findReplaceToggleBtn = document.getElementById('dubFindReplaceToggleBtn');
    const findReplaceBar = document.getElementById('dubFindReplaceBar');
    const findInput = document.getElementById('dubFindInput');
    const replaceInput = document.getElementById('dubReplaceInput');
    const applyReplaceAllBtn = document.getElementById('dubApplyReplaceAllBtn');
    const closeFindReplaceBtn = document.getElementById('dubCloseFindReplaceBtn');
    const pageSizeBtns = document.querySelectorAll('#tab-dub .dub-page-btn');
    const viewModeBtns = document.querySelectorAll('#tab-dub .dub-view-btn');
    const savedIndicator = document.getElementById('dubSavedIndicator');
    const sortByTimeBtn = document.getElementById('dubSortByTimeBtn');
    const quickTranslateBtn = document.getElementById('dubQuickTranslateBtn');
    const quickAssignRolesBtn = document.getElementById('dubQuickAssignRolesBtn');
    const quickBalanceTimeBtn = document.getElementById('dubQuickBalanceTimeBtn');
    const paginationBar = document.getElementById('dubPaginationBar');
    const pagePrevBtn = document.getElementById('dubPagePrevBtn');
    const pageNextBtn = document.getElementById('dubPageNextBtn');
    const pageInfoText = document.getElementById('dubPageInfoText');

    const cueCountLabel = document.getElementById('dubCueCountLabel');
    const cueTableBody = document.getElementById('dubCueTableBody');
    const copyOrigToDubBtn = document.getElementById('dubCopyOrigToDubBtn');
    const addCueRowBtn = document.getElementById('dubAddCueRowBtn');

    // Step 4
    const exportSrtFinalBtn = document.getElementById('dubExportSrtFinalBtn');
    const exportWavMasterBtn = document.getElementById('dubExportWavMasterBtn');
    const exportVideoFinalBtn = document.getElementById('dubExportVideoFinalBtn');
    const cancelExportVideoBtn = document.getElementById('dubCancelExportVideoBtn');
    const redownloadVideoBtn = document.getElementById('dubRedownloadVideoBtn');
    const batchExportBox = document.getElementById('dubBatchExportBox');
    const batchExportCount = document.getElementById('dubBatchExportCount');
    const batchExportSrtBtn = document.getElementById('dubBatchExportSrtBtn');
    const batchExportWavBtn = document.getElementById('dubBatchExportWavBtn');
    const batchExportVideoBtn = document.getElementById('dubBatchExportVideoBtn');
    const batchExportList = document.getElementById('dubBatchExportList');
    const exportProgressWrap = document.getElementById('dubExportProgressWrap');
    const exportProgressFill = document.getElementById('dubExportProgressFill');
    const exportStatus = document.getElementById('dubExportStatus');

    if (!videoDropZone || !cueTableBody) return;

    // ==================== STATE ====================
    const STYLE_PRESETS = {
        tien_hiep: {
            label: 'Tiên hiệp / Tu tiên',
            guide: 'Văn phong Tiên hiệp cổ phong huyền ảo, uy nghiêm hào sảng. Sử dụng từ vựng tu chân tự nhiên (đạo hữu, tiền bối, bản tọa, vãn bối, linh khí, thiên đạo, động phủ, nghịch thiên, trảm yêu...). Giữ khí chất cao ngạo hoặc điềm đạm của bậc tu tiên, câu văn hàm súc, giàu nhịp điệu khi đọc thành tiếng.'
        },
        huyen_huyen: {
            label: 'Huyền huyễn / Dị giới',
            guide: 'Văn phong Huyền huyễn đại lục kỳ ảo, nhiệt huyết, khí thế bùng nổ (cường giả, huyết mạch, ma thú, đấu khí, thần hồn, thiên kiêu...). Lời thoại dứt khoát, giàu sức nặng.'
        },
        kiem_hiep: {
            label: 'Kiếm hiệp / Giang hồ',
            guide: 'Văn phong Kiếm hiệp võ lâm chính thống (Kim Dung / Cổ Long). Xưng hô hào hiệp (tại hạ, các hạ, huynh đài, cô nương, lão phu, tiểu tử), lời thoại nghĩa khí, dứt khoát, mang hơi thở đao kiếm giang hồ.'
        },
        cung_dau: {
            label: 'Cung đấu / Cổ trang Vương triều',
            guide: 'Văn phong Cung đấu - Vương triều cổ đại trang nhã, thâm trầm, sắc sảo. Xưng hô chuẩn mực hoàng thất (trẫm, bổn cung, nương nương, điện hạ, nô tỳ, thần thiếp), câu chữ uyển chuyển nhưng ẩn chứa uy quyền.'
        },
        than_thoai: {
            label: 'Thần thoại / Hồng hoang',
            guide: 'Văn phong Thần thoại Hồng hoang cổ kính, trang nghiêm (thượng tiên, thánh nhân, thiên đình, tam giới, kiếp số, nguyên thần...), mang âm hưởng sử thi hùng vĩ.'
        },
        xuyen_khong: {
            label: 'Xuyên không / Hệ thống',
            guide: 'Văn phong Xuyên không - Hệ thống sảng văn hiện đại pha cổ trang, thông minh, lanh lợi, sắc bén. Sử dụng linh hoạt các thuật ngữ (ký chủ, hệ thống, đinh!, nhiệm vụ, phản diện, buff bẩn...) khi phù hợp ngữ cảnh, câu thoại tự nhiên, bắt tai.'
        },
        trong_sinh: {
            label: 'Trọng sinh / Báo thù / Nghịch tập',
            guide: 'Văn phong Trọng sinh nghịch tập quyết đoán, sắc lạnh, từng câu mang chiều sâu từng trải của người sống lại kiếp thứ hai, tạo cao trào vả mặt phản diện cực sảng khoái.'
        },
        do_thi: {
            label: 'Đô thị / Tổng tài / Hào môn',
            guide: 'Văn phong Đô thị - Hào môn sang trọng, hiện đại, đối thoại gãy gọn, lịch lãm nhưng sắc sảo (chủ tịch, thiếu gia, tiểu thư, thương trường...).'
        },
        ngon_tinh: {
            label: 'Ngôn tình / Thanh xuân lãng mạn',
            guide: 'Văn phong Ngôn tình nhẹ nhàng, tinh tế, giàu cảm xúc đời thường, xưng hô tự nhiên ngọt ngào hoặc sâu lắng tùy tâm trạng nhân vật.'
        },
        mat_the: {
            label: 'Mạt thế / Sinh tồn / Khoa huyễn',
            guide: 'Văn phong Mạt thế - Khoa huyễn gấp gáp, lạnh lùng, thực tế (dị năng, tang thi, căn cứ, tiến hóa, hạch tâm...), nhịp thoại căng thẳng dồn dập.'
        },
        linh_di: {
            label: 'Linh dị / Kinh dị / Bí ẩn',
            guide: 'Văn phong Linh dị trầm mặc, u tịch, bí ẩn, câu ngắn gợi cảm giác lạnh sống lưng và cuốn hút người nghe.'
        },
        review_phim: {
            label: 'Review Phim Kịch tính',
            guide: 'Văn phong Thuyết minh / Review phim triệu view: nhịp nhanh, gãy gọn, kịch tính, cuốn hút người nghe ngay lập tức, dùng động từ mạnh, không rườm rà.'
        },
        hai_huoc: {
            label: 'Hài hước / Châu Tinh Trì',
            guide: 'Văn phong lồng tiếng hài hước kiểu Châu Tinh Trì pha nét duyên dáng hiện đại, dí dỏm, châm biếm nhẹ nhàng, nghe bật cười nhưng vẫn bám sát tình huống gốc.'
        },
        anime: {
            label: 'Anime / Hoạt hình Nhiệt huyết',
            guide: 'Văn phong lồng tiếng Anime sống động, giàu năng lượng, biểu cảm rõ nét, giữ trọn tinh thần tuổi trẻ và đồng đội.'
        },
        tai_lieu: {
            label: 'Thuyết minh Lịch sử / Tài liệu',
            guide: 'Văn phong thuyết minh phim tài liệu chuẩn mực, điềm đạm, từ ngữ chính xác, giàu tính học thuật và truyền cảm.'
        },
        dich_chuan: {
            label: 'Dịch sát nghĩa tự nhiên',
            guide: 'Dịch chuẩn xác nghĩa gốc sang Tiếng Việt nói tự nhiên, mượt mà cho diễn viên lồng tiếng, không tự ý đổi sang từ ngữ cổ trang hay slang.'
        },
        tu_chon: {
            label: 'Phong cách tự định nghĩa',
            guide: 'Viết lại tự nhiên, giàu cảm xúc cho diễn viên lồng tiếng, tuân thủ chặt chẽ yêu cầu riêng của người dùng.'
        }
    };

    const TONE_GUIDES = {
        auto: '',
        ba_dao: 'Giọng điệu bá đạo, lạnh lùng, bề trên, lời ít ý nhiều đầy uy áp.',
        hao_sang: 'Giọng điệu hào sảng, nhiệt huyết, khí phách đanh thép.',
        hai_lay: 'Giọng điệu hài hước, cà khịa duyên dáng, lầy lội bắt tai.',
        bi_trang: 'Giọng điệu bi tráng, trầm lắng, chất chứa nội tâm xúc động.',
        diu_dang: 'Giọng điệu nhẹ nhàng, trầm ấm, mềm mại truyền cảm.',
        kich_tinh: 'Giọng điệu căng thẳng, dồn dập, đẩy cao trào kịch tính.'
    };

    const SPEAKER_COLORS = ['mint', 'amber', 'sky', 'violet', 'gold'];
    const SPEAKER_HEX = ['#2dd4bf', '#ea7c49', '#38bdf8', '#a78bfa', '#f5d061'];

    let dubVideoFile = null;
    let dubVideoUrl = null;
    let dubSeparateOrigAudioBlob = null;
    let dubSeparateOrigAudioUrl = null;
    const origSeparateAudio = new Audio();
    let dubBaseName = 'video_long_tieng';
    let dubOrigAudio16k = null;
    let dubOrigSnippetCtx = null;
    let dubOrigSnippetSrc = null;

    function getEffectiveOrigAudioSource() {
        return dubSeparateOrigAudioBlob || dubVideoFile;
    }

    let dubBgmBuffer = null;
    let dubBgmUrl = null;

    let dubMasterWavBuffer = null;
    let dubMasterUrl = null;

    let dubCues = [];
    // Mỗi phần tử dubCues:
    // { index, startMs, endMs, trackRow (null | 0 | 1 | 2), speaker, origText, roughViText, text,
    //   voiceId, style, userSpeed, status, arrayBuffer, url, rawDurationSec, finalDurationSec, appliedSpeed, overflowed }

    let speakerRoles = {}; // { S1: { displayName: '', voiceId: '', style: '' }, ... }
    let activeSpeakerFilter = ''; // '' = Hiện tất cả; 'S1' = Chỉ hiện S1
    let cueSearchQuery = '';
    let cueViewMode = 'detail'; // 'detail' | 'simple'
    let cuePageSize = 50;       // 50, 100, 200, 0 (tất cả)
    let cueCurrentPage = 1;
    let activeDubStep = 1;
    let maxCompletedStep = 0;
    let selectedStyleKey = 'tien_hiep';
    let synthAbortCtrl = null;
    let exportCancelFn = null;
    let exportedVideoUrl = null;
    let exportedVideoFilename = null;
    let lastFocusedInput = null;
    let draggedTableCueIdx = -1;

    // ==================== BATCH QUEUE STATE & HELPERS ====================
    let batchItems = [];
    let activeBatchIndex = -1;
    let isSwitchingBatchItem = false;

    const MEDIA_EXT_RE = /\.(mp4|webm|mov|mkv|avi|m4v|mp3|wav|m4a|ogg|flac|aac)$/i;

    function createEmptyBatchItem(file, sourceNote = '', separateAudioBlob = null) {
        const baseName = (file?.name || 'video_long_tieng').replace(/\.[^.]+$/, '') || 'video_long_tieng';
        return {
            id: 'batch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
            file: file || null,
            videoUrl: file ? URL.createObjectURL(file) : null,
            separateAudioBlob: separateAudioBlob || null,
            separateAudioUrl: separateAudioBlob ? URL.createObjectURL(separateAudioBlob) : null,
            baseName,
            sourceNote,
            origAudio16k: null,
            bgmBuffer: null,
            bgmUrl: null,
            masterWavBuffer: null,
            masterUrl: null,
            cues: [],
            speakerRoles: {},
            origSrtText: '',
            rewrittenSrtText: '',
            aiPromptText: '',
            styleKey: selectedStyleKey || 'tien_hiep',
            toneKey: toneSelect ? toneSelect.value : 'auto',
            lengthRule: lengthRuleSelect ? lengthRuleSelect.value : 'strict_fit',
            styleGuide: styleGuideInput ? styleGuideInput.value : '',
            customStyleName: customStyleNameInput ? customStyleNameInput.value : '',
            customStyleNote: customStyleNote ? customStyleNote.value : '',
            defaultVoiceId: defaultVoiceSelect ? defaultVoiceSelect.value : '',
            defaultStyle: defaultStyleSelect ? defaultStyleSelect.value : 'doc_truyen',
            syncMode: syncModeSelect ? syncModeSelect.value : 'fit_slot',
            maxSpeed: maxSpeedSelect ? maxSpeedSelect.value : '1.45',
            globalOffsetMs: globalOffsetMs ? globalOffsetMs.value : '0',
            exportedVideoUrl: null,
            exportedVideoFilename: null,
            sttStatus: 'pending',     // 'pending' | 'running' | 'done' | 'error'
            aiStatus: 'pending',      // 'pending' | 'running' | 'done' | 'error'
            ttsStatus: 'pending',     // 'pending' | 'running' | 'done' | 'error'
            exportStatus: 'pending',  // 'pending' | 'running' | 'done' | 'error'
            errorMsg: '',
            origVol: origVolRange ? origVolRange.value : '0',
            bgmVol: bgmVolRange ? bgmVolRange.value : '0.75',
            voiceVol: voiceVolRange ? voiceVolRange.value : '1'
        };
    }

    function isBatchItemActive(item) {
        if (!item) return true;
        return activeBatchIndex >= 0 && batchItems[activeBatchIndex] && batchItems[activeBatchIndex].id === item.id;
    }

    function revokeBatchItemUrls(item) {
        if (!item) return;
        if (item.videoUrl) { try { URL.revokeObjectURL(item.videoUrl); } catch (_) {} }
        if (item.separateAudioUrl) { try { URL.revokeObjectURL(item.separateAudioUrl); } catch (_) {} }
        if (item.bgmUrl) { try { URL.revokeObjectURL(item.bgmUrl); } catch (_) {} }
        if (item.masterUrl) { try { URL.revokeObjectURL(item.masterUrl); } catch (_) {} }
        if (item.exportedVideoUrl) { try { URL.revokeObjectURL(item.exportedVideoUrl); } catch (_) {} }
        if (Array.isArray(item.cues)) {
            item.cues.forEach(c => { if (c.url) { try { URL.revokeObjectURL(c.url); } catch (_) {} } });
        }
    }

    function saveActiveProjectToBatchItem() {
        if (activeBatchIndex < 0 || activeBatchIndex >= batchItems.length) return;
        const item = batchItems[activeBatchIndex];
        item.file = dubVideoFile;
        item.videoUrl = dubVideoUrl;
        item.separateAudioBlob = dubSeparateOrigAudioBlob;
        item.separateAudioUrl = dubSeparateOrigAudioUrl;
        item.baseName = dubBaseName;
        item.origAudio16k = dubOrigAudio16k;
        item.bgmBuffer = dubBgmBuffer;
        item.bgmUrl = dubBgmUrl;
        item.masterWavBuffer = dubMasterWavBuffer;
        item.masterUrl = dubMasterUrl;
        item.cues = dubCues;
        item.speakerRoles = speakerRoles;
        item.origSrtText = origSrtBox ? origSrtBox.value : '';
        item.rewrittenSrtText = rewrittenSrtBox ? rewrittenSrtBox.value : '';
        item.aiPromptText = aiPromptBox ? aiPromptBox.value : '';
        item.styleKey = selectedStyleKey || 'tien_hiep';
        if (toneSelect) item.toneKey = toneSelect.value;
        if (lengthRuleSelect) item.lengthRule = lengthRuleSelect.value;
        if (styleGuideInput) item.styleGuide = styleGuideInput.value;
        if (customStyleNameInput) item.customStyleName = customStyleNameInput.value;
        if (customStyleNote) item.customStyleNote = customStyleNote.value;
        if (defaultVoiceSelect) item.defaultVoiceId = defaultVoiceSelect.value;
        if (defaultStyleSelect) item.defaultStyle = defaultStyleSelect.value;
        if (syncModeSelect) item.syncMode = syncModeSelect.value;
        if (maxSpeedSelect) item.maxSpeed = maxSpeedSelect.value;
        if (globalOffsetMs) item.globalOffsetMs = globalOffsetMs.value;
        item.exportedVideoUrl = exportedVideoUrl;
        item.exportedVideoFilename = exportedVideoFilename;
        if (origVolRange) item.origVol = origVolRange.value;
        if (bgmVolRange) item.bgmVol = bgmVolRange.value;
        if (voiceVolRange) item.voiceVol = voiceVolRange.value;
        if (item.cues.length > 0 && item.sttStatus === 'pending') item.sttStatus = 'done';
        if (item.cues.length > 0 && item.cues.every(c => c.status === 'ready') && item.masterWavBuffer) {
            item.ttsStatus = 'done';
        }
    }

    function loadBatchItemIntoWorkspace(index) {
        if (index < 0 || index >= batchItems.length) return;
        isSwitchingBatchItem = true;
        try {
            if (activeBatchIndex >= 0 && activeBatchIndex !== index) {
                saveActiveProjectToBatchItem();
            }
            activeBatchIndex = index;
            const item = batchItems[index];

            dubVideoFile = item.file;
            dubVideoUrl = item.videoUrl;
            dubSeparateOrigAudioBlob = item.separateAudioBlob;
            dubSeparateOrigAudioUrl = item.separateAudioUrl;
            dubBaseName = item.baseName;
            dubOrigAudio16k = item.origAudio16k;
            dubBgmBuffer = item.bgmBuffer;
            dubBgmUrl = item.bgmUrl;
            dubMasterWavBuffer = item.masterWavBuffer;
            dubMasterUrl = item.masterUrl;
            dubCues = item.cues || [];
            speakerRoles = item.speakerRoles || {};
            activeSpeakerFilter = '';
            cueCurrentPage = 1;
            exportedVideoUrl = item.exportedVideoUrl;
            exportedVideoFilename = item.exportedVideoFilename;

            if (origVolRange) {
                origVolRange.value = item.origVol ?? '0';
                origVolVal.textContent = `${Math.round(parseFloat(origVolRange.value) * 100)}%`;
            }
            if (bgmVolRange) {
                bgmVolRange.value = item.bgmVol ?? '0.75';
                bgmVolVal.textContent = `${Math.round(parseFloat(bgmVolRange.value) * 100)}%`;
            }
            if (voiceVolRange) {
                voiceVolRange.value = item.voiceVol ?? '1';
                voiceVolVal.textContent = `${Math.round(parseFloat(voiceVolRange.value) * 100)}%`;
            }

            if (item.styleKey && typeof applySelectedStyleToControls === 'function') {
                applySelectedStyleToControls(item.styleKey, false);
            }
            if (toneSelect && item.toneKey) toneSelect.value = item.toneKey;
            if (lengthRuleSelect && item.lengthRule) lengthRuleSelect.value = item.lengthRule;
            if (styleGuideInput && typeof item.styleGuide === 'string' && item.styleGuide) styleGuideInput.value = item.styleGuide;
            if (customStyleNameInput && typeof item.customStyleName === 'string') customStyleNameInput.value = item.customStyleName;
            if (customStyleNote && typeof item.customStyleNote === 'string') customStyleNote.value = item.customStyleNote;
            if (defaultVoiceSelect && item.defaultVoiceId) {
                defaultVoiceSelect.value = item.defaultVoiceId;
                syncVoiceTriggers();
            }
            if (defaultStyleSelect && item.defaultStyle) defaultStyleSelect.value = item.defaultStyle;
            if (syncModeSelect && item.syncMode) syncModeSelect.value = item.syncMode;
            if (maxSpeedSelect && item.maxSpeed) maxSpeedSelect.value = item.maxSpeed;
            if (globalOffsetMs && item.globalOffsetMs !== undefined) globalOffsetMs.value = item.globalOffsetMs;

            if (dubSeparateOrigAudioUrl) {
                origSeparateAudio.src = dubSeparateOrigAudioUrl;
                origSeparateAudio.volume = parseFloat(origVolRange.value);
            } else {
                origSeparateAudio.removeAttribute('src');
            }

            if (dubVideoUrl) {
                previewVideo.src = dubVideoUrl;
                previewVideo.volume = dubSeparateOrigAudioBlob ? 0 : parseFloat(origVolRange.value);
                videoEmptyOverlay.style.display = 'none';
                const totalBytes = (dubVideoFile?.size || 0) + (dubSeparateOrigAudioBlob ? dubSeparateOrigAudioBlob.size : 0);
                const sizeMB = (totalBytes / (1024 * 1024)).toFixed(2);
                videoFileMeta.textContent = `✅ ${dubVideoFile.name} (${sizeMB} MB)${item.sourceNote ? ' · ' + item.sourceNote : ''}`;
                previewVideo.onloadedmetadata = () => {
                    const dur = isFinite(previewVideo.duration) ? formatMsShort(previewVideo.duration * 1000) : '?';
                    const dim = previewVideo.videoWidth ? `${previewVideo.videoWidth}×${previewVideo.videoHeight} · ` : '';
                    videoFileMeta.textContent = `✅ ${dubVideoFile.name} · ${dim}${dur} · ${sizeMB} MB`;
                    renderCueTable();
                    if (typeof DubTimeline !== 'undefined') DubTimeline.onVideoLoaded();
                };
                if (!dubOrigAudio16k) {
                    decodeOriginalAudioForWaveform(dubSeparateOrigAudioBlob || dubVideoFile);
                }
            } else {
                previewVideo.removeAttribute('src');
                videoEmptyOverlay.style.display = 'flex';
                videoFileMeta.textContent = 'Hỗ trợ .mp4, .webm, .mov, .mkv, .mp3, .wav (tối đa 300 MB/file)';
            }

            if (dubBgmUrl) {
                bgmAudio.src = dubBgmUrl;
                bgmAudio.volume = Math.min(1, parseFloat(bgmVolRange.value));
                bgmStateTag.textContent = '✓ đã tách BGM';
                bgmStateTag.style.color = '#86efac';
            } else {
                bgmAudio.removeAttribute('src');
                bgmStateTag.textContent = '(chưa tách)';
                bgmStateTag.style.color = 'var(--muted)';
            }

            if (dubMasterUrl && dubMasterWavBuffer) {
                masterAudio.src = dubMasterUrl;
                masterAudio.volume = Math.min(1, parseFloat(voiceVolRange.value));
                masterInfo.textContent = `✓ Đã ghép WAV tổng (${(dubMasterWavBuffer.byteLength / (1024 * 1024)).toFixed(2)} MB)`;
            } else {
                masterAudio.removeAttribute('src');
                masterInfo.textContent = 'Chưa có bản ghép WAV tổng.';
            }

            if (redownloadVideoBtn) {
                redownloadVideoBtn.style.display = (exportedVideoUrl && exportedVideoFilename) ? 'inline-flex' : 'none';
            }

            if (origSrtBox) origSrtBox.value = item.origSrtText || buildOrigSrtText();
            if (rewrittenSrtBox) rewrittenSrtBox.value = item.rewrittenSrtText || (dubCues.length ? buildDubSrtText() : '');
            if (aiPromptBox) {
                if (item.aiPromptText && item.cues.length === 0) {
                    aiPromptBox.value = item.aiPromptText;
                } else {
                    aiPromptBox.value = item.aiPromptText || buildAiPrompt();
                }
            }

            syncAllViews(false);
            renderBatchUi();
        } finally {
            isSwitchingBatchItem = false;
        }
    }

    function renderBatchVideoSwitcher(containerEl, onlyRecognized = false) {
        if (!containerEl) return;
        const itemsToShow = batchItems
            .map((item, idx) => ({ item, idx }))
            .filter(({ item }) => !onlyRecognized || item.cues.length > 0 || item.sttStatus === 'done');

        if (itemsToShow.length === 0) {
            containerEl.style.display = 'none';
            containerEl.innerHTML = '';
            return;
        }
        if (onlyRecognized && itemsToShow.length === 0) {
            containerEl.style.display = 'none';
            containerEl.innerHTML = '';
            return;
        }

        containerEl.style.display = 'flex';
        containerEl.innerHTML = '';

        const prefix = document.createElement('span');
        prefix.style.cssText = 'font-size:0.76rem; font-weight:700; color:#7dd3fc; margin-right:4px;';
        prefix.textContent = onlyRecognized ? '🎬 Chọn Video cần chỉnh:' : '📚 Video đang chọn:';
        containerEl.appendChild(prefix);

        itemsToShow.forEach(({ item, idx }) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'dub-video-tab-btn' + (idx === activeBatchIndex ? ' active' : '');
            const name = item.file?.name || item.baseName || `Video ${idx + 1}`;
            const shortName = name.length > 26 ? name.slice(0, 24) + '…' : name;
            const readyCount = item.cues.filter(c => c.status === 'ready').length;
            let badgeText = `${item.cues.length} câu`;
            if (item.cues.length > 0 && readyCount === item.cues.length && item.masterWavBuffer) {
                badgeText = `✓ Đã lồng (${readyCount})`;
            } else if (item.aiStatus === 'done') {
                badgeText = `✨ Đã AI (${item.cues.length})`;
            } else if (item.sttStatus === 'running' || item.aiStatus === 'running' || item.ttsStatus === 'running') {
                badgeText = '⏳ Đang xử lý';
            }
            const titleSpan = document.createElement('span');
            titleSpan.textContent = `${idx + 1}. ${shortName}`;
            const badgeSpan = document.createElement('span');
            badgeSpan.className = 'dub-batch-badge' + ((readyCount > 0 && readyCount === item.cues.length) ? ' ok' : '');
            badgeSpan.textContent = badgeText;
            btn.appendChild(titleSpan);
            btn.appendChild(badgeSpan);
            btn.addEventListener('click', () => {
                loadBatchItemIntoWorkspace(idx);
                if (!onlyRecognized && batchItems[idx]?.cues?.length) {
                    buildAiPrompt();
                }
            });
            containerEl.appendChild(btn);
        });
    }

    function renderBatchUi() {
        saveActiveProjectToBatchItem();
        const total = batchItems.length;
        const hasMulti = total > 1;
        const sttDoneCount = batchItems.filter(it => it.cues.length > 0).length;

        // Step 1 Queue Box & Batch STT button
        if (batchTotalCount) batchTotalCount.textContent = String(total);
        if (batchSttCount) batchSttCount.textContent = String(total);
        if (batchSttBtn) batchSttBtn.style.display = hasMulti ? 'inline-flex' : 'none';

        if (batchQueueBox && batchQueueList) {
            batchQueueBox.style.display = total > 0 ? 'block' : 'none';
            batchQueueList.innerHTML = '';
            batchItems.forEach((item, idx) => {
                const row = document.createElement('div');
                row.className = 'dub-batch-row' + (idx === activeBatchIndex ? ' active' : '');
                row.addEventListener('click', () => loadBatchItemIntoWorkspace(idx));

                const left = document.createElement('div');
                left.style.cssText = 'display:flex; align-items:center; gap:8px; min-width:0; flex:1;';
                const title = document.createElement('span');
                title.className = 'dub-batch-row-title';
                title.textContent = `${idx + 1}. ${item.file?.name || item.baseName}`;
                const sizeMb = item.file ? `${(item.file.size / (1024 * 1024)).toFixed(1)} MB` : '';
                const meta = document.createElement('span');
                meta.className = 'dub-batch-row-meta';
                meta.textContent = sizeMb;
                left.appendChild(title);
                if (sizeMb) left.appendChild(meta);

                const right = document.createElement('div');
                right.style.cssText = 'display:flex; align-items:center; gap:6px; flex-shrink:0;';
                const badge = document.createElement('span');
                if (item.sttStatus === 'running') {
                    badge.className = 'dub-batch-badge run';
                    badge.textContent = '⏳ Đang STT...';
                } else if (item.sttStatus === 'error') {
                    badge.className = 'dub-batch-badge err';
                    badge.textContent = '✕ Lỗi STT';
                    badge.title = item.errorMsg || '';
                } else if (item.cues.length > 0) {
                    badge.className = 'dub-batch-badge ok';
                    badge.textContent = `✓ ${item.cues.length} câu`;
                } else {
                    badge.className = 'dub-batch-badge';
                    badge.textContent = 'Chờ nhận diện';
                }

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn-secondary btn-sm';
                delBtn.style.cssText = 'padding:2px 7px; font-size:0.72rem; color:#fca5a5;';
                delBtn.textContent = '✕';
                delBtn.title = 'Xoá video này khỏi hàng đợi';
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    removeBatchItem(idx);
                });

                right.appendChild(badge);
                right.appendChild(delBtn);
                row.appendChild(left);
                row.appendChild(right);
                batchQueueList.appendChild(row);
            });
        }

        // Step 2 Batch controls
        if (batchAiCount) batchAiCount.textContent = String(sttDoneCount);
        if (batchBuildPromptBtn) batchBuildPromptBtn.style.display = hasMulti ? 'inline-flex' : 'none';
        if (batchCallAiBtn) batchCallAiBtn.style.display = hasMulti ? 'inline-flex' : 'none';
        renderBatchVideoSwitcher(step2BatchBar, false);

        // Step 3 Video Switcher Menu right under "Bước 3 · Timeline Tự Chỉnh..." & Batch Synth button
        if (batchSynthCount) batchSynthCount.textContent = String(sttDoneCount);
        if (batchSynthAllBtn) batchSynthAllBtn.style.display = hasMulti ? 'inline-flex' : 'none';
        renderBatchVideoSwitcher(step3VideoMenu, true);

        // Step 4 Batch Export box
        if (batchExportCount) batchExportCount.textContent = String(total);
        if (batchExportBox && batchExportList) {
            batchExportBox.style.display = hasMulti ? 'block' : 'none';
            if (hasMulti) {
                batchExportList.innerHTML = '';
                batchItems.forEach((item, idx) => {
                    const row = document.createElement('div');
                    row.className = 'dub-batch-row' + (idx === activeBatchIndex ? ' active' : '');
                    row.addEventListener('click', () => loadBatchItemIntoWorkspace(idx));

                    const left = document.createElement('div');
                    left.style.cssText = 'display:flex; align-items:center; gap:8px; min-width:0; flex:1;';
                    const title = document.createElement('span');
                    title.className = 'dub-batch-row-title';
                    title.textContent = `${idx + 1}. ${item.file?.name || item.baseName}`;
                    left.appendChild(title);

                    const right = document.createElement('div');
                    right.style.cssText = 'display:flex; align-items:center; gap:6px; flex-shrink:0;';

                    const readyCues = item.cues.filter(c => c.status === 'ready').length;
                    const stBadge = document.createElement('span');
                    if (item.exportStatus === 'running') {
                        stBadge.className = 'dub-batch-badge run';
                        stBadge.textContent = '🎬 Đang xuất...';
                    } else if (item.exportStatus === 'done') {
                        stBadge.className = 'dub-batch-badge ok';
                        stBadge.textContent = '✓ Đã xuất';
                    } else if (item.exportStatus === 'error') {
                        stBadge.className = 'dub-batch-badge err';
                        stBadge.textContent = '✕ Lỗi xuất';
                    } else if (readyCues > 0) {
                        stBadge.className = 'dub-batch-badge ok';
                        stBadge.textContent = `✓ Sẵn sàng (${readyCues}/${item.cues.length})`;
                    } else if (item.cues.length > 0) {
                        stBadge.className = 'dub-batch-badge';
                        stBadge.textContent = `Chưa tạo giọng (${item.cues.length} câu)`;
                    } else {
                        stBadge.className = 'dub-batch-badge';
                        stBadge.textContent = 'Chưa STT';
                    }
                    right.appendChild(stBadge);

                    if (item.exportedVideoUrl && item.exportedVideoFilename) {
                        const dlBtn = document.createElement('button');
                        dlBtn.type = 'button';
                        dlBtn.className = 'btn-success btn-sm';
                        dlBtn.style.cssText = 'padding:2px 8px; font-size:0.72rem;';
                        dlBtn.textContent = '⬇ Tải';
                        dlBtn.addEventListener('click', (e) => {
                            e.stopPropagation();
                            const a = document.createElement('a');
                            a.href = item.exportedVideoUrl;
                            a.download = item.exportedVideoFilename;
                            a.click();
                        });
                        right.appendChild(dlBtn);
                    }

                    row.appendChild(left);
                    row.appendChild(right);
                    batchExportList.appendChild(row);
                });
            }
        }
    }

    function removeBatchItem(idx) {
        if (idx < 0 || idx >= batchItems.length) return;
        saveActiveProjectToBatchItem();
        const [removed] = batchItems.splice(idx, 1);
        revokeBatchItemUrls(removed);
        if (batchItems.length === 0) {
            activeBatchIndex = -1;
            clearActiveWorkspace();
        } else {
            const nextIdx = Math.min(idx, batchItems.length - 1);
            activeBatchIndex = -1;
            loadBatchItemIntoWorkspace(nextIdx);
        }
        renderBatchUi();
    }

    function clearActiveWorkspace() {
        dubVideoFile = null;
        dubVideoUrl = null;
        dubSeparateOrigAudioBlob = null;
        dubSeparateOrigAudioUrl = null;
        dubOrigAudio16k = null;
        dubBgmBuffer = null;
        dubBgmUrl = null;
        dubMasterWavBuffer = null;
        dubMasterUrl = null;
        dubCues = [];
        speakerRoles = {};
        activeSpeakerFilter = '';
        exportedVideoUrl = null;
        exportedVideoFilename = null;
        dubBaseName = 'video_long_tieng';
        previewVideo.removeAttribute('src');
        origSeparateAudio.removeAttribute('src');
        bgmAudio.removeAttribute('src');
        masterAudio.removeAttribute('src');
        videoEmptyOverlay.style.display = 'flex';
        videoFileMeta.textContent = 'Hỗ trợ .mp4, .webm, .mov, .mkv, .mp3, .wav (tối đa 300 MB/file)';
        bgmStateTag.textContent = '(chưa tách)';
        bgmStateTag.style.color = 'var(--muted)';
        masterInfo.textContent = 'Chưa có bản ghép WAV tổng.';
        if (redownloadVideoBtn) redownloadVideoBtn.style.display = 'none';
        if (origSrtBox) origSrtBox.value = '';
        if (rewrittenSrtBox) rewrittenSrtBox.value = '';
        buildAiPrompt();
        syncAllViews(false);
        setWorkflowStep(0);
    }

    function addFilesToBatch(fileList, sourceNote = '') {
        const files = Array.from(fileList || [])
            .filter(f => f && ((f.type && (f.type.startsWith('video/') || f.type.startsWith('audio/'))) || MEDIA_EXT_RE.test(f.name || '')))
            .sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' }));

        if (!files.length) {
            setElStatus(step1Status, 'Không tìm thấy file Video/Audio hợp lệ trong thư mục hoặc danh sách đã chọn.', 'error');
            return;
        }
        saveActiveProjectToBatchItem();
        const firstNewIdx = batchItems.length;
        files.forEach(f => batchItems.push(createEmptyBatchItem(f, sourceNote, null)));
        loadBatchItemIntoWorkspace(firstNewIdx);
        if (files.length > 1) {
            setElStatus(step1Status, `✅ Đã nạp ${files.length} video vào hàng đợi! Bấm "⚡ Nhận diện Giọng Hàng Loạt (${batchItems.length} video)" để xử lý toàn bộ.`, 'ok');
        }
    }

    function switchDubStep(stepNum) {
        const n = Math.max(1, Math.min(4, parseInt(stepNum, 10) || 1));
        activeDubStep = n;
        stepTabs.forEach(t => {
            const s = parseInt(t.dataset.dubStep, 10);
            t.classList.toggle('active', s === n);
            t.classList.toggle('completed', s <= maxCompletedStep && s !== n);
        });
        stepPanes.forEach(p => p.classList.toggle('active', p.id === `dubStepPane-${n}`));
        if (n === 3 && typeof DubTimeline !== 'undefined') {
            requestAnimationFrame(() => DubTimeline.render(true));
        }
    }

    function updateStepTabBadges() {
        if (step1Sub) {
            step1Sub.textContent = dubVideoFile
                ? `✓ ${dubVideoFile.name.slice(0, 22)}${dubVideoFile.name.length > 22 ? '…' : ''}`
                : 'Upload / Link · SoundText AI';
        }
        if (step2Sub) {
            step2Sub.textContent = `${getActiveStyleLabel()}`;
        }
        if (step3Sub) {
            const ready = dubCues.filter(c => c.status === 'ready').length;
            step3Sub.textContent = dubCues.length
                ? `${dubCues.length} câu · Đã lồng ${ready}/${dubCues.length}`
                : '0 câu · Phân vai & Kéo thả';
        }
        if (step4Sub) {
            step4Sub.textContent = dubMasterWavBuffer ? '✓ Sẵn sàng xuất Video' : 'MP4 / WebM · WAV 48k · SRT';
        }
    }

    function setWorkflowStep(stepIdx) {
        maxCompletedStep = Math.max(maxCompletedStep, stepIdx);
        stepTabs.forEach(t => {
            const s = parseInt(t.dataset.dubStep, 10);
            t.classList.toggle('completed', s <= maxCompletedStep && s !== activeDubStep);
        });
        updateStepTabBadges();
    }

    stepTabs.forEach(t => t.addEventListener('click', () => switchDubStep(t.dataset.dubStep)));
    gotoStepBtns.forEach(b => b.addEventListener('click', () => switchDubStep(b.dataset.gotoStep)));

    function markSavedBrief() {
        if (!savedIndicator) return;
        savedIndicator.textContent = '✓ Đã lưu mọi thay đổi';
        savedIndicator.style.color = '#4ade80';
        clearTimeout(savedIndicator._t);
        savedIndicator._t = setTimeout(() => { savedIndicator.style.color = '#94a3b8'; }, 1400);
    }

    function formatMsMinSec(ms) {
        const clamped = Math.max(0, Math.round(ms || 0));
        const m = Math.floor(clamped / 60000);
        const s = Math.floor((clamped % 60000) / 1000);
        const cs = Math.floor((clamped % 1000) / 10);
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
    }

    function base64ToArrayBuffer(b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes.buffer;
    }

    function getMaxTimelineDurationMs() {
        const vidMs = (previewVideo && isFinite(previewVideo.duration) && previewVideo.duration > 0)
            ? Math.round(previewVideo.duration * 1000) : 0;
        const origMs = dubOrigAudio16k ? Math.round((dubOrigAudio16k.length / 16000) * 1000) : 0;
        const cueMaxMs = dubCues.length ? Math.max(...dubCues.map(c => c.endMs || 0)) : 0;
        return Math.max(15000, vidMs, origMs, cueMaxMs + 3000);
    }

    function getAllSpeakerKeys() {
        const keys = new Set(Object.keys(speakerRoles));
        dubCues.forEach(c => keys.add(c.speaker || 'S1'));
        if (!keys.size && dubCues.length) keys.add('S1');
        return Array.from(keys);
    }

    function getSpeakerDisplayName(spk) {
        const key = spk || 'S1';
        const custom = speakerRoles[key]?.displayName?.trim();
        return custom ? `${custom} (${key})` : key;
    }

    function getSpeakerShortTag(spk) {
        const key = spk || 'S1';
        const custom = speakerRoles[key]?.displayName?.trim();
        return custom || key;
    }

    function speakerColorIndex(spk) {
        if (!spk) return 0;
        const all = getAllSpeakerKeys();
        const pos = all.indexOf(spk);
        if (pos >= 0) return pos % SPEAKER_COLORS.length;
        const m = String(spk).match(/(\d+)/);
        const idx = m ? Math.max(0, parseInt(m[1], 10) - 1) : spk.charCodeAt(0);
        return idx % SPEAKER_COLORS.length;
    }

    function speakerBlockColorClass(spk) {
        return SPEAKER_COLORS[speakerColorIndex(spk)];
    }

    function speakerHexColor(spk) {
        return SPEAKER_HEX[speakerColorIndex(spk)];
    }

    // ==================== PERSISTED AI CONFIG ====================
    const DEFAULT_MODELS_BY_PROVIDER = {
        gemini: 'gemini-2.5-flash',
        deepseek: 'deepseek-chat',
        openai: 'gpt-4o-mini',
        groq: 'llama-3.3-70b-versatile',
        openrouter: 'google/gemini-2.5-flash',
        ollama: 'qwen2.5:7b'
    };

    function loadSavedAiSettings() {
        const prov = localStorage.getItem('dub_ai_provider') || 'gemini';
        aiProviderSelect.value = prov;
        aiModelInput.value = localStorage.getItem(`dub_ai_model_${prov}`) || DEFAULT_MODELS_BY_PROVIDER[prov] || 'gemini-2.5-flash';
        aiApiKeyInput.value = localStorage.getItem(`dub_ai_key_${prov}`) || '';
        aiBaseUrlInput.value = localStorage.getItem(`dub_ai_base_${prov}`) || '';
        updateAiInputsVisibility();
    }

    function saveAiSettings() {
        const prov = aiProviderSelect.value;
        localStorage.setItem('dub_ai_provider', prov);
        localStorage.setItem(`dub_ai_model_${prov}`, aiModelInput.value.trim());
        localStorage.setItem(`dub_ai_key_${prov}`, aiApiKeyInput.value.trim());
        localStorage.setItem(`dub_ai_base_${prov}`, aiBaseUrlInput.value.trim());
    }

    function updateAiInputsVisibility() {
        const prov = aiProviderSelect.value;
        aiApiKeyInput.style.display = prov === 'ollama' ? 'none' : '';
        aiBaseUrlInput.style.display = (prov === 'ollama' || prov === 'openrouter') ? '' : 'none';
        if (prov === 'ollama' && !aiBaseUrlInput.value) {
            aiBaseUrlInput.placeholder = 'http://127.0.0.1:11434';
        }
    }

    aiProviderSelect.addEventListener('change', () => {
        const prov = aiProviderSelect.value;
        aiModelInput.value = localStorage.getItem(`dub_ai_model_${prov}`) || DEFAULT_MODELS_BY_PROVIDER[prov] || '';
        aiApiKeyInput.value = localStorage.getItem(`dub_ai_key_${prov}`) || '';
        aiBaseUrlInput.value = localStorage.getItem(`dub_ai_base_${prov}`) || '';
        updateAiInputsVisibility();
    });
    [aiModelInput, aiApiKeyInput, aiBaseUrlInput].forEach(el => el.addEventListener('change', saveAiSettings));
    loadSavedAiSettings();

    defaultVoiceSelect.addEventListener('change', () => {
        if (defaultVoiceSelect.value) {
            localStorage.setItem('dub_default_voice', defaultVoiceSelect.value);
        }
        renderCharacterFilterTable();
        renderCueTable();
        DubTimeline.updateToolbarButtons();
    });
    defaultStyleSelect.addEventListener('change', () => {
        renderCueTable();
    });

    window.addEventListener('vieoffine:voices-updated', () => {
        populateVoiceSelect(defaultVoiceSelect, defaultVoiceSelect.value || localStorage.getItem('dub_default_voice'));
        syncVoiceTriggers();
        renderCharacterFilterTable();
        renderCueTable();
        DubTimeline.updateToolbarButtons();
    });

    // ==================== STEP 1: LOAD VIDEO (UPLOAD OR URL) ====================
    async function decodeOriginalAudioForWaveform(file) {
        try {
            const raw = await file.arrayBuffer();
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            const ctx = new AudioCtx();
            try {
                const decoded = await ctx.decodeAudioData(raw.slice(0));
                const numCh = decoded.numberOfChannels || 1;
                const mono = new Float32Array(decoded.length);
                for (let ch = 0; ch < numCh; ch++) {
                    const chData = decoded.getChannelData(ch);
                    for (let i = 0; i < decoded.length; i++) mono[i] += chData[i] / numCh;
                }
                const decoded16k = resampleFloat32(mono, decoded.sampleRate, 16000);
                if (dubVideoFile === fileOrBlob || dubSeparateOrigAudioBlob === fileOrBlob) {
                    dubOrigAudio16k = decoded16k;
                    if (activeBatchIndex >= 0 && batchItems[activeBatchIndex]) {
                        batchItems[activeBatchIndex].origAudio16k = decoded16k;
                    }
                    renderCueTable();
                    DubTimeline.render(true);
                } else {
                    const matched = batchItems.find(it => it.file === fileOrBlob || it.separateAudioBlob === fileOrBlob);
                    if (matched) matched.origAudio16k = decoded16k;
                }
            } finally {
                try { await ctx.close(); } catch (_) {}
            }
        } catch (_) {
            dubOrigAudio16k = null;
        }
    }

    function playOrigSlice(startMs, endMs) {
        if (!dubOrigAudio16k || !dubOrigAudio16k.length) {
            if (previewVideo && dubVideoUrl) {
                previewVideo.currentTime = Math.max(0, startMs / 1000);
                const prevVol = previewVideo.volume;
                previewVideo.volume = Math.max(0.7, prevVol);
                previewVideo.play().catch(() => {});
                setTimeout(() => {
                    previewVideo.pause();
                    previewVideo.volume = parseFloat(origVolRange.value);
                }, Math.max(400, endMs - startMs));
            }
            return;
        }
        try {
            if (dubOrigSnippetSrc) { try { dubOrigSnippetSrc.stop(); } catch (_) {} }
            if (!dubOrigSnippetCtx) {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                dubOrigSnippetCtx = new AudioCtx();
            }
            const s0 = Math.max(0, Math.floor((startMs / 1000) * 16000));
            const s1 = Math.min(dubOrigAudio16k.length, Math.ceil((endMs / 1000) * 16000));
            const len = Math.max(160, s1 - s0);
            const buf = dubOrigSnippetCtx.createBuffer(1, len, 16000);
            buf.getChannelData(0).set(dubOrigAudio16k.subarray(s0, s0 + len));
            const src = dubOrigSnippetCtx.createBufferSource();
            src.buffer = buf;
            src.connect(dubOrigSnippetCtx.destination);
            src.start();
            dubOrigSnippetSrc = src;
        } catch (_) {}
    }

    function handleLoadedMediaFile(file, sourceNote = '', separateAudioBlob = null) {
        if (!file) return;
        saveActiveProjectToBatchItem();
        const item = createEmptyBatchItem(file, sourceNote, separateAudioBlob);
        if (batchItems.length === 0) {
            batchItems.push(item);
            loadBatchItemIntoWorkspace(0);
        } else {
            batchItems.push(item);
            loadBatchItemIntoWorkspace(batchItems.length - 1);
        }
        const totalBytes = file.size + (separateAudioBlob ? separateAudioBlob.size : 0);
        const sizeMB = (totalBytes / (1024 * 1024)).toFixed(2);
        setElStatus(step1Status, `✅ Đã nạp "${file.name}" (${sizeMB} MB). Bấm "⚡ 1. Nhận diện Giọng nói & Thời gian" ở cột phải để tự tách .SRT & tạo Prompt AI!`, 'ok');
    }

    pickVideoBtn.addEventListener('click', (e) => { e.stopPropagation(); videoFileInput.click(); });
    pickFolderBtn?.addEventListener('click', (e) => { e.stopPropagation(); folderInput?.click(); });
    videoDropZone.addEventListener('click', () => videoFileInput.click());
    videoDropZone.addEventListener('dragover', (e) => { e.preventDefault(); videoDropZone.classList.add('dragover'); });
    videoDropZone.addEventListener('dragleave', () => videoDropZone.classList.remove('dragover'));
    videoDropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        videoDropZone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files.length > 1) {
            addFilesToBatch(e.dataTransfer.files);
        } else if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleLoadedMediaFile(e.dataTransfer.files[0]);
        }
    });
    videoFileInput.addEventListener('change', () => {
        if (videoFileInput.files && videoFileInput.files.length > 1) {
            addFilesToBatch(videoFileInput.files);
        } else if (videoFileInput.files && videoFileInput.files[0]) {
            handleLoadedMediaFile(videoFileInput.files[0]);
        }
        videoFileInput.value = '';
    });
    folderInput?.addEventListener('change', () => {
        if (folderInput.files && folderInput.files.length > 0) {
            addFilesToBatch(folderInput.files, 'từ Folder');
        }
        folderInput.value = '';
    });
    clearBatchQueueBtn?.addEventListener('click', () => {
        if (!batchItems.length) return;
        if (!confirm(`Xoá toàn bộ ${batchItems.length} video trong hàng đợi?`)) return;
        batchItems.forEach(revokeBatchItemUrls);
        batchItems = [];
        activeBatchIndex = -1;
        clearActiveWorkspace();
        renderBatchUi();
        setElStatus(step1Status, 'Đã xoá toàn bộ hàng đợi video.', 'info');
    });

    // Đồng bộ trạng thái cookies.txt & chế độ xác thực YouTube đã lưu
    if (cookieModeSelect) {
        const savedCookieMode = localStorage.getItem('dub_yt_cookie_mode');
        if (savedCookieMode) cookieModeSelect.value = savedCookieMode;
        cookieModeSelect.addEventListener('change', () => {
            localStorage.setItem('dub_yt_cookie_mode', cookieModeSelect.value);
        });
    }

    async function refreshDubBackendStatus() {
        try {
            const res = await fetch(`${API_BASE}/api/dub/status`);
            if (!res.ok) return;
            const st = await res.json();
            if (uploadCookiesBtn && st.hasCookiesFile) {
                uploadCookiesBtn.textContent = '✓ Đã có cookies.txt';
                uploadCookiesBtn.style.borderColor = 'rgba(34, 197, 94, 0.5)';
                uploadCookiesBtn.style.color = '#86efac';
            }
        } catch (_) {}
    }
    refreshDubBackendStatus();

    uploadCookiesBtn?.addEventListener('click', () => cookiesFileInput?.click());
    cookiesFileInput?.addEventListener('change', async () => {
        const f = cookiesFileInput.files[0];
        if (!f) return;
        uploadCookiesBtn.disabled = true;
        try {
            const form = new FormData();
            form.append('file', f);
            const res = await fetch(`${API_BASE}/api/dub/cookies`, { method: 'POST', body: form });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            if (cookieModeSelect) {
                cookieModeSelect.value = 'auto';
                localStorage.setItem('dub_yt_cookie_mode', 'auto');
            }
            uploadCookiesBtn.textContent = '✓ Đã có cookies.txt';
            uploadCookiesBtn.style.borderColor = 'rgba(34, 197, 94, 0.5)';
            uploadCookiesBtn.style.color = '#86efac';
            setElStatus(step1Status, '✅ Đã lưu cookies.txt vào thư mục tools/! Bây giờ bạn có thể bấm "⬇ Lấy Video từ Link" cho mọi video YouTube.', 'ok');
        } catch (err) {
            setElStatus(step1Status, '❌ Không nạp được cookies.txt: ' + err.message, 'error');
        } finally {
            uploadCookiesBtn.disabled = false;
            cookiesFileInput.value = '';
        }
    });

    fetchUrlBtn.addEventListener('click', async () => {
        const url = (videoUrlInput.value || '').trim();
        if (!url) return setElStatus(step1Status, 'Vui lòng dán đường dẫn (URL) video cần lấy.', 'error');

        fetchUrlBtn.disabled = true;
        fetchUrlBtn.textContent = '⏳ Đang tải...';
        step1ProgressWrap.classList.add('visible');
        step1ProgressFill.style.width = '35%';
        const cookieMode = cookieModeSelect ? cookieModeSelect.value : 'auto';
        setElStatus(step1Status, `⏳ Đang phân tích & tải video từ đường dẫn: ${url} ...`, 'info');

        try {
            const res = await fetch(`${API_BASE}/api/dub/fetch-video`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url, cookieMode })
            });
            if (!res.ok) {
                let errMsg = `HTTP ${res.status}`;
                try { errMsg = (await res.json()).error || errMsg; } catch (_) {}
                throw new Error(errMsg);
            }
            step1ProgressFill.style.width = '82%';
            const blob = await res.blob();
            const rawName = res.headers.get('X-Video-Filename');
            const resolver = res.headers.get('X-Video-Resolver') || 'Link';
            const audioToken = res.headers.get('X-Separate-Audio-Token');
            let sepAudioBlob = null;
            if (audioToken) {
                const aRes = await fetch(`${API_BASE}/api/dub/fetched-audio/${encodeURIComponent(audioToken)}`);
                if (aRes.ok) sepAudioBlob = await aRes.blob();
            }
            const decodedName = rawName ? decodeURIComponent(rawName) : 'video_from_link.mp4';
            const file = new File([blob], decodedName, { type: blob.type || 'video/mp4' });
            step1ProgressFill.style.width = '100%';
            handleLoadedMediaFile(file, resolver, sepAudioBlob);
        } catch (err) {
            setElStatus(step1Status, '❌ ' + err.message, 'error');
        } finally {
            fetchUrlBtn.disabled = false;
            fetchUrlBtn.textContent = '⬇ Lấy Video từ Link';
            setTimeout(() => step1ProgressWrap.classList.remove('visible'), 1200);
        }
    });

    async function extractBackgroundMusicFromVideo(silentStatus = false) {
        if (!dubVideoFile) {
            if (!silentStatus) setElStatus(step3Status, 'Vui lòng nạp Video trước khi tách nhạc nền.', 'error');
            return false;
        }
        extractBgmNowBtn.disabled = true;
        bgmStateTag.textContent = '(⏳ đang tách AI...)';
        bgmStateTag.style.color = '#7dd3fc';
        if (!silentStatus) {
            setElStatus(step3Status, '⏳ Đang chạy AI tách riêng Nhạc nền & Hiệu ứng gốc (loại bỏ tiếng nói gốc)...', 'info');
        }
        try {
            const raw = await getEffectiveOrigAudioSource().arrayBuffer();
            const wav48 = await convertAudioBytesToWavBlob(raw, SAMPLE_RATE);
            const form = new FormData();
            form.append('file', wav48, 'video_audio.wav');
            form.append('passes', '1');
            const res = await fetch(`${API_BASE}/api/audio/separate`, { method: 'POST', body: form });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Không tách được nhạc nền');

            dubBgmBuffer = base64ToArrayBuffer(data.backgroundBase64);
            if (dubBgmUrl) URL.revokeObjectURL(dubBgmUrl);
            dubBgmUrl = URL.createObjectURL(new Blob([dubBgmBuffer], { type: 'audio/wav' }));
            bgmAudio.src = dubBgmUrl;
            bgmAudio.volume = Math.min(1, parseFloat(bgmVolRange.value));

            origVolRange.value = '0';
            origVolVal.textContent = '0%';
            previewVideo.volume = 0;

            bgmStateTag.textContent = '✓ đã tách BGM';
            bgmStateTag.style.color = '#86efac';
            if (!silentStatus) {
                setElStatus(step3Status, `✅ Đã tách riêng Nhạc nền & Hiệu ứng (${data.durationSec}s)!`, 'ok');
            }
            return true;
        } catch (err) {
            bgmStateTag.textContent = '(lỗi tách)';
            bgmStateTag.style.color = '#fca5a5';
            if (!silentStatus) setElStatus(step3Status, 'Lỗi tách nhạc nền: ' + err.message, 'error');
            return false;
        } finally {
            extractBgmNowBtn.disabled = false;
        }
    }

    extractBgmNowBtn.addEventListener('click', () => extractBackgroundMusicFromVideo(false));

    async function runSttForCurrentItem(silent = false) {
        if (!dubVideoFile) {
            if (!silent) setElStatus(step1Status, 'Vui lòng tải lên Video hoặc lấy Video từ Link ở mục 1A trước.', 'error');
            return false;
        }
        const curItem = (activeBatchIndex >= 0 && batchItems[activeBatchIndex]) ? batchItems[activeBatchIndex] : null;
        if (curItem) {
            curItem.sttStatus = 'running';
            curItem.errorMsg = '';
            renderBatchUi();
        }

        const wantVi = sttTranslateCb.checked;
        const wantDiarize = sttDiarizeCb.checked;
        const wantDenoise = sttDenoiseCb.checked;
        const wantBgm = extractBgmCb.checked;
        const lang = (sttLangSelect.value || 'auto').split('-')[0];

        if (!silent) {
            step1ProgressWrap.classList.add('visible');
            step1ProgressFill.style.width = '15%';
            setElStatus(step1Status, `⏳ Đang giải mã âm thanh từ "${dubVideoFile.name}" & chạy SoundText AI để lấy mốc thời gian chuẩn...`, 'info');
        }
        try {
            const rawBytes = await getEffectiveOrigAudioSource().arrayBuffer();
            if (!silent) step1ProgressFill.style.width = '35%';
            const wavBlob = await convertAudioBytesToWavBlob(rawBytes, wantDenoise ? SAMPLE_RATE : 16000);

            const form = new FormData();
            form.append('file', wavBlob, 'dub_source.wav');
            form.append('language', lang);
            form.append('translateToVi', String(wantVi));
            form.append('denoise', String(wantDenoise));
            form.append('diarize', String(wantDiarize));

            if (!silent) step1ProgressFill.style.width = '55%';
            const res = await fetch(`${API_BASE}/api/stt/video`, { method: 'POST', body: form });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

            let segs = Array.isArray(data.segments) ? data.segments : [];
            if (wantVi && segs.length > 0 && data.detectedLanguage && data.detectedLanguage !== 'vi') {
                const missingVi = segs.every(s => !s.viText || s.viText.trim() === (s.text || '').trim());
                if (missingVi) {
                    try {
                        if (!silent) setElStatus(step1Status, `⏳ Đã tách ${segs.length} mốc thời gian (${data.detectedLanguage.toUpperCase()}) → Đang dịch nháp sang Tiếng Việt...`, 'info');
                        const trRes = await fetch(`${API_BASE}/api/stt/translate`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                texts: segs.map(s => String(s.text || '').trim()),
                                sourceLang: data.detectedLanguage || lang,
                                mode: 'online'
                            })
                        });
                        if (trRes.ok) {
                            const trData = await trRes.json();
                            if (Array.isArray(trData.translations)) {
                                trData.translations.forEach((v, idx) => {
                                    if (idx < segs.length && v) segs[idx].viText = v;
                                });
                            }
                        }
                    } catch (_) {}
                }
            }

            if (!silent) step1ProgressFill.style.width = wantBgm ? '78%' : '100%';
            if (!isBatchItemActive(curItem) && curItem) {
                const idxInBatch = batchItems.findIndex(it => it.id === curItem.id);
                if (idxInBatch >= 0) loadBatchItemIntoWorkspace(idxInBatch);
            }
            loadSegmentsIntoStudio(segs);

            if (wantBgm) {
                if (!silent) setElStatus(step1Status, `⏳ Đã tạo ${dubCues.length} câu .SRT! Đang tách riêng Nhạc nền & SFX của video bằng AI...`, 'info');
                await extractBackgroundMusicFromVideo(true);
            }
            if (curItem) {
                curItem.sttStatus = 'done';
                saveActiveProjectToBatchItem();
            }
            if (!silent) {
                step1ProgressFill.style.width = '100%';
                setWorkflowStep(1);
                const sec = ((data.elapsedMs || 0) / 1000).toFixed(2);
                setElStatus(
                    step1Status,
                    `✅ Đã nhận diện ${dubCues.length} phân đoạn trong ${sec}s, tự xuất .SRT gốc & tạo sẵn lệnh Prompt "${getActiveStyleLabel()}" ở Bước 2!`,
                    'ok'
                );
                setElStatus(
                    step2Status,
                    `✨ Đã tạo sẵn lệnh Prompt ${getActiveStyleLabel()} cho ${dubCues.length} câu! Bấm "🤖 Gọi AI Viết Lại Tự Động" hoặc "📋 Sao chép Prompt".`,
                    'ok'
                );
            }
            renderBatchUi();
            return true;
        } catch (err) {
            if (curItem) {
                curItem.sttStatus = 'error';
                curItem.errorMsg = err.message || 'Lỗi STT';
            }
            if (!silent) setElStatus(step1Status, '❌ Lỗi nhận diện giọng nói: ' + err.message, 'error');
            renderBatchUi();
            return false;
        } finally {
            if (!silent) setTimeout(() => step1ProgressWrap.classList.remove('visible'), 1200);
        }
    }

    runSttBtn.addEventListener('click', async () => {
        runSttBtn.disabled = true;
        if (batchSttBtn) batchSttBtn.disabled = true;
        try {
            await runSttForCurrentItem(false);
        } finally {
            runSttBtn.disabled = false;
            if (batchSttBtn) batchSttBtn.disabled = false;
        }
    });

    batchSttBtn?.addEventListener('click', async () => {
        if (!batchItems.length) return setElStatus(step1Status, 'Chưa có video nào trong hàng đợi.', 'error');
        runSttBtn.disabled = true;
        batchSttBtn.disabled = true;
        step1ProgressWrap.classList.add('visible');
        step1ProgressFill.style.width = '0%';

        let okCount = 0;
        try {
            for (let i = 0; i < batchItems.length; i++) {
                const it = batchItems[i];
                loadBatchItemIntoWorkspace(i);
                setElStatus(step1Status, `⚡ [Hàng loạt ${i + 1}/${batchItems.length}] Đang nhận diện giọng nói & tách SRT cho "${it.file?.name || it.baseName}"...`, 'info');
                const ok = await runSttForCurrentItem(true);
                if (ok) okCount++;
                step1ProgressFill.style.width = `${Math.round(((i + 1) / batchItems.length) * 100)}%`;
            }
            if (batchItems.length > 0) loadBatchItemIntoWorkspace(0);
            setWorkflowStep(1);
            setElStatus(step1Status, `✅ Hoàn tất nhận diện hàng loạt: ${okCount}/${batchItems.length} video đã có .SRT & Prompt AI! Chuyển sang Bước 2 để viết lại kịch bản hàng loạt.`, 'ok');
            setElStatus(step2Status, `✨ Đã tạo sẵn Prompt cho ${okCount} video! Bạn có thể bấm "🤖 Gọi AI Viết Lại Hàng Loạt" ngay.`, 'ok');
        } finally {
            runSttBtn.disabled = false;
            batchSttBtn.disabled = false;
            setTimeout(() => step1ProgressWrap.classList.remove('visible'), 1500);
        }
    });

    importSrtBtn.addEventListener('click', () => importSrtInput.click());
    importSrtInput.addEventListener('change', async () => {
        const f = importSrtInput.files[0];
        if (!f) return;
        const raw = await f.text();
        const parsed = parseSrt(raw);
        if (!parsed.length) {
            setElStatus(step1Status, 'Không tìm thấy câu phụ đề hợp lệ trong file .SRT.', 'error');
            return;
        }
        dubBaseName = f.name.replace(/\.srt$/i, '') || dubBaseName;
        const segs = parsed.map(p => ({
            startMs: p.startMs,
            endMs: p.endMs,
            speaker: 'S1',
            text: p.text,
            viText: p.text
        }));
        loadSegmentsIntoStudio(segs);
        setWorkflowStep(1);
        setElStatus(step1Status, `✅ Đã nhập ${dubCues.length} câu từ "${f.name}" và tạo lệnh Prompt AI ở Bước 2.`, 'ok');
        importSrtInput.value = '';
    });

    resetAllBtn.addEventListener('click', () => {
        if ((dubCues.length || batchItems.length) && !confirm('Xoá toàn bộ hàng đợi, phân đoạn và làm mới dự án lồng tiếng hiện tại?')) return;
        batchItems.forEach(revokeBatchItemUrls);
        batchItems = [];
        activeBatchIndex = -1;
        clearActiveWorkspace();
        renderBatchUi();
        setElStatus(step1Status, 'Đã làm mới dự án.', 'info');
    });

    // ==================== MANAGE CUES, SPEAKERS & SRT ====================
    function autoAssignSpeakerVoices() {
        const voices = getAllVoices();
        const speakers = [...new Set(dubCues.map(c => c.speaker || 'S1'))];
        speakers.forEach((spk, idx) => {
            if (!speakerRoles[spk]) {
                const fallbackVoice = idx === 0
                    ? (defaultVoiceSelect.value || voices[0]?.id || '')
                    : (voices[idx % Math.max(1, voices.length)]?.id || defaultVoiceSelect.value || '');
                speakerRoles[spk] = { displayName: '', voiceId: fallbackVoice, style: '' };
            }
        });
    }

    function loadSegmentsIntoStudio(rawSegs) {
        dubCues.forEach(c => { if (c.url) URL.revokeObjectURL(c.url); });
        activeSpeakerFilter = '';
        dubCues = rawSegs
            .map((s, i) => {
                const startMs = Math.max(0, Math.round(Number(s.startMs ?? (s.start || 0) * 1000)));
                const endMs = Math.max(startMs + 250, Math.round(Number(s.endMs ?? (s.end || 0) * 1000)));
                const orig = String(s.text || '').trim();
                const vi = String(s.viText || '').trim();
                const spk = String(s.speaker || 'S1').trim() || 'S1';
                return {
                    index: i + 1,
                    startMs,
                    endMs,
                    trackRow: null,
                    speaker: spk,
                    origText: orig,
                    roughViText: vi,
                    text: vi || orig,
                    voiceId: '',
                    style: '',
                    userSpeed: 1.0,
                    status: 'pending',
                    arrayBuffer: null,
                    url: null,
                    rawDurationSec: null,
                    finalDurationSec: null,
                    appliedSpeed: 1.0,
                    overflowed: false
                };
            })
            .filter(c => c.origText.length > 0 || c.text.length > 0);

        autoAssignSpeakerVoices();
        origSrtBox.value = buildOrigSrtText();
        rewrittenSrtBox.value = buildDubSrtText();
        buildAiPrompt();
        dubMasterWavBuffer = null;
        syncAllViews(true);
    }

    function buildOrigSrtText() {
        return dubCues.map((c, idx) => {
            const line1 = c.origText || c.text;
            const line2 = (c.roughViText && c.roughViText !== line1) ? `\n${c.roughViText}` : '';
            return `${idx + 1}\n${formatMsSrt(c.startMs)} --> ${formatMsSrt(c.endMs)}\n${line1}${line2}`;
        }).join('\n\n');
    }

    function buildDubSrtText() {
        return dubCues.map((c, idx) =>
            `${idx + 1}\n${formatMsSrt(c.startMs)} --> ${formatMsSrt(c.endMs)}\n${(c.text || '').trim()}`
        ).join('\n\n');
    }

    function targetSyllablesForSlot(slotSec) {
        const rule = lengthRuleSelect.value;
        const rate = rule === 'concise' ? 3.2 : (rule === 'balanced' ? 4.3 : 3.8);
        return Math.max(3, Math.round(slotSec * rate));
    }

    // Quản lý Phong cách (Preset + Phong cách người dùng tự lưu trong localStorage)
    let userSavedStyles = {};
    try {
        userSavedStyles = JSON.parse(localStorage.getItem('dub_custom_styles_v1') || '{}') || {};
    } catch (_) { userSavedStyles = {}; }

    function refreshUserStylesDropdown() {
        Object.entries(userSavedStyles).forEach(([k, v]) => {
            STYLE_PRESETS[k] = { label: v.label, guide: v.guide, isUserCustom: true };
        });
        if (!userStylesOptgroup) return;
        userStylesOptgroup.innerHTML = '';
        const keys = Object.keys(userSavedStyles);
        userStylesOptgroup.style.display = keys.length ? '' : 'none';
        keys.forEach(k => {
            const opt = document.createElement('option');
            opt.value = k;
            opt.textContent = `⭐ ${userSavedStyles[k].label}`;
            userStylesOptgroup.appendChild(opt);
        });
    }

    function getActiveStyleLabel() {
        if (selectedStyleKey === 'tu_chon') {
            const customName = (customStyleNameInput?.value || '').trim();
            return customName || 'Phong cách tự định nghĩa';
        }
        return (STYLE_PRESETS[selectedStyleKey] || STYLE_PRESETS.tien_hiep).label;
    }

    function applySelectedStyleToControls(key, updateGuideField = true) {
        selectedStyleKey = STYLE_PRESETS[key] ? key : 'tien_hiep';
        localStorage.setItem('dub_selected_style', selectedStyleKey);
        if (styleSelect && styleSelect.value !== selectedStyleKey) {
            styleSelect.value = selectedStyleKey;
        }
        styleChips.forEach(c => c.classList.toggle('active', c.dataset.style === selectedStyleKey));

        const isCustomManual = selectedStyleKey === 'tu_chon';
        const isUserSaved = Boolean(userSavedStyles[selectedStyleKey]);
        if (customStyleNameWrap) customStyleNameWrap.style.display = isCustomManual ? 'block' : 'none';
        if (deleteCustomStyleBtn) deleteCustomStyleBtn.style.display = isUserSaved ? 'inline-flex' : 'none';

        if (updateGuideField && styleGuideInput) {
            styleGuideInput.value = (STYLE_PRESETS[selectedStyleKey] || STYLE_PRESETS.tien_hiep).guide;
        }
        buildAiPrompt();
    }

    function buildAiPrompt() {
        const styleLabel = getActiveStyleLabel();
        const preset = STYLE_PRESETS[selectedStyleKey] || STYLE_PRESETS.tien_hiep;
        const guideText = (styleGuideInput && styleGuideInput.value.trim()) ? styleGuideInput.value.trim() : preset.guide;
        const toneKey = toneSelect ? toneSelect.value : 'auto';
        const toneText = TONE_GUIDES[toneKey] || '';
        const extra = (customStyleNote.value || '').trim();

        const srtWithHints = dubCues.length
            ? dubCues.map((c, i) => {
                const slotSec = Math.max(0.3, (c.endMs - c.startMs) / 1000);
                const maxSyl = targetSyllablesForSlot(slotSec);
                const spkTag = getSpeakerDisplayName(c.speaker || 'S1');
                const origPart = c.origText || c.text || '';
                const viPart = (c.roughViText && c.roughViText !== origPart) ? ` | Nghĩa thô: ${c.roughViText}` : '';
                return `${i + 1}\n${formatMsSrt(c.startMs)} --> ${formatMsSrt(c.endMs)}\n[${spkTag} | Khe ${slotSec.toFixed(1)}s ~ tối đa ${maxSyl} âm tiết] Gốc: ${origPart}${viPart}`;
            }).join('\n\n')
            : `[Nội dung .SRT gốc sẽ tự động chèn tại đây ngay khi bạn chạy Bước 1 hoặc nhập file .SRT]`;

        const cueCountRule = dubCues.length
            ? `2. GIỮ NGUYÊN 100% số lượng câu (${dubCues.length} câu) và GIỮ NGUYÊN chính xác từng mốc thời gian Start --> End.`
            : `2. GIỮ NGUYÊN 100% số lượng câu và GIỮ NGUYÊN chính xác từng mốc thời gian Start --> End.`;

        const prompt =
`Bạn là Đạo diễn Lồng tiếng & Biên kịch Phim chuyên nghiệp hàng đầu.
Hãy dịch trau chuốt và VIẾT LẠI toàn bộ kịch bản phụ đề dưới đây sang Tiếng Việt để diễn viên AI lồng tiếng khớp khẩu hình video.

🎯 PHONG CÁCH CHỦ ĐẠO: ${styleLabel.toUpperCase()}
- Hướng dẫn văn phong: ${guideText}
${toneText ? `- Sắc thái giọng điệu: ${toneText}\n` : ''}${extra ? `- Quy ước xưng hô / Yêu cầu riêng: ${extra}\n` : ''}
⚠️ QUY TẮC BẮT BUỘC ĐỂ GHÉP TIMELINE LỒNG TIẾNG TỰ ĐỘNG:
1. Chỉ trả về DUY NHẤT định dạng chuẩn file .SRT (Số thứ tự -> Dòng mốc thời gian "HH:MM:SS,mmm --> HH:MM:SS,mmm" -> Dòng lời thoại Tiếng Việt đã viết lại).
${cueCountRule}
3. TUYỆT ĐỐI KHÔNG ghi kèm nhãn "[S1 | Khe ...]", "Gốc:", "Nghĩa thô:" hay lời giải thích thừa vào câu trả lời — mỗi block SRT chỉ chứa đúng lời thoại nhân vật sẽ đọc thành tiếng.
4. Độ dài câu viết lại PHẢI tương ứng với số âm tiết gợi ý của từng khe thời gian để giọng lồng vừa khít khẩu hình, không bị hụt hay tràn câu.

--- BẮT ĐẦU DỮ LIỆU GỐC CẦN VIẾT LẠI ---
${srtWithHints}
--- KẾT THÚC ---`;

        aiPromptBox.value = prompt;
        if (!isSwitchingBatchItem && activeBatchIndex >= 0 && batchItems[activeBatchIndex]) {
            batchItems[activeBatchIndex].aiPromptText = prompt;
        }
        return prompt;
    }

    // ==================== STEP 2: STYLE SELECTOR, CHIPS, PROMPT & AI REWRITE ====================
    refreshUserStylesDropdown();

    styleChips.forEach(chip => {
        chip.addEventListener('click', () => {
            const key = chip.dataset.style || 'tien_hiep';
            applySelectedStyleToControls(key, true);
            if (key === 'tu_chon') customStyleNameInput?.focus();
            setElStatus(step2Status, `🎨 Đã đổi sang phong cách "${getActiveStyleLabel()}" — lệnh Prompt đã tự cập nhật!`, 'ok');
        });
    });

    styleSelect?.addEventListener('change', () => {
        const key = styleSelect.value || 'tien_hiep';
        applySelectedStyleToControls(key, true);
        if (key === 'tu_chon') customStyleNameInput?.focus();
        setElStatus(step2Status, `🎨 Đã chọn phong cách "${getActiveStyleLabel()}" — lệnh Prompt đã tự cập nhật!`, 'ok');
    });

    toneSelect?.addEventListener('change', () => {
        buildAiPrompt();
        setElStatus(step2Status, `🎭 Đã cập nhật sắc thái giọng điệu vào lệnh Prompt.`, 'info');
    });

    styleGuideInput?.addEventListener('input', () => buildAiPrompt());
    customStyleNameInput?.addEventListener('input', () => buildAiPrompt());
    customStyleNote.addEventListener('input', () => buildAiPrompt());
    lengthRuleSelect.addEventListener('change', () => buildAiPrompt());

    saveCustomStyleBtn?.addEventListener('click', () => {
        const defaultName = selectedStyleKey === 'tu_chon'
            ? (customStyleNameInput?.value.trim() || '')
            : `${getActiveStyleLabel()} (Bản riêng)`;
        const name = prompt('Đặt tên cho mẫu phong cách mới để dùng lâu dài:', defaultName);
        if (!name || !name.trim()) return;
        const guide = (styleGuideInput?.value || '').trim();
        if (!guide) return setElStatus(step2Status, 'Vui lòng nhập Hướng dẫn văn phong trước khi lưu mẫu.', 'error');

        const id = 'user_' + Date.now();
        userSavedStyles[id] = { label: name.trim(), guide };
        localStorage.setItem('dub_custom_styles_v1', JSON.stringify(userSavedStyles));
        refreshUserStylesDropdown();
        applySelectedStyleToControls(id, true);
        setElStatus(step2Status, `✅ Đã lưu mẫu phong cách "${name.trim()}" vào máy bạn!`, 'ok');
    });

    deleteCustomStyleBtn?.addEventListener('click', () => {
        if (!userSavedStyles[selectedStyleKey]) return;
        const label = userSavedStyles[selectedStyleKey].label;
        if (!confirm(`Xoá phong cách tự lưu "${label}"?`)) return;
        delete userSavedStyles[selectedStyleKey];
        delete STYLE_PRESETS[selectedStyleKey];
        localStorage.setItem('dub_custom_styles_v1', JSON.stringify(userSavedStyles));
        refreshUserStylesDropdown();
        applySelectedStyleToControls('tien_hiep', true);
        setElStatus(step2Status, `Đã xoá phong cách "${label}".`, 'info');
    });

    buildPromptBtn.addEventListener('click', () => {
        buildAiPrompt();
        setElStatus(step2Status, `✅ Đã cập nhật lại lệnh Prompt theo phong cách "${getActiveStyleLabel()}".`, 'ok');
    });

    function switchAiSubtab(tabKey) {
        aiSubtabs.forEach(b => b.classList.toggle('active', b.dataset.dubaitab === tabKey));
        aiPanes.forEach(p => p.classList.toggle('active', p.id === `dubai-${tabKey}`));
    }
    aiSubtabs.forEach(btn => btn.addEventListener('click', () => switchAiSubtab(btn.dataset.dubaitab)));

    copyPromptBtn.addEventListener('click', async () => {
        const p = aiPromptBox.value.trim() || buildAiPrompt();
        if (!p) return setElStatus(step2Status, 'Chưa có nội dung Prompt để sao chép.', 'error');
        await navigator.clipboard.writeText(p);
        setElStatus(step2Status, '✅ Đã sao chép lệnh Prompt vào Clipboard! Dán vào ChatGPT / Gemini / Claude rồi chép kết quả .SRT sang tab "✨ File .SRT Đã Viết Lại".', 'ok');
    });

    copyAndOpenGeminiBtn.addEventListener('click', async () => {
        const p = aiPromptBox.value.trim() || buildAiPrompt();
        if (!p) return setElStatus(step2Status, 'Chưa có nội dung Prompt để sao chép.', 'error');
        await navigator.clipboard.writeText(p);
        switchAiSubtab('geminiweb');
        setElStatus(step2Status, '✅ Đã sao chép Prompt! Bấm Ctrl+V vào khung Gemini bên trên, sau đó dán kết quả sang tab "✨ File .SRT Đã Viết Lại".', 'ok');
    });

    openGeminiNewTabBtn?.addEventListener('click', () => window.open('https://gemini.google.com/app', '_blank'));

    function applyRewrittenSrtToCues(rawSrt) {
        const parsed = parseSrt(rawSrt);
        if (!parsed.length) {
            setElStatus(step2Status, 'Không tìm thấy cấu trúc .SRT hợp lệ (thiếu dòng thời gian 00:00:00,000 --> ...).', 'error');
            return false;
        }
        DubTimeline.pushUndo();

        if (dubCues.length === 0) {
            loadSegmentsIntoStudio(parsed.map(p => ({
                startMs: p.startMs,
                endMs: p.endMs,
                speaker: 'S1',
                text: p.text,
                viText: p.text
            })));
            return true;
        }

        let updated = 0;
        if (parsed.length === dubCues.length) {
            parsed.forEach((p, idx) => {
                const cleanLine = cleanBracketHints(p.text);
                if (cleanLine && dubCues[idx].text !== cleanLine) {
                    dubCues[idx].text = cleanLine;
                    dubCues[idx].status = 'pending';
                    dubCues[idx].arrayBuffer = null;
                }
                if (p.startMs >= 0 && p.endMs > p.startMs) {
                    dubCues[idx].startMs = p.startMs;
                    dubCues[idx].endMs = p.endMs;
                }
                updated++;
            });
        } else {
            dubCues = parsed.map((p, idx) => {
                const mid = (p.startMs + p.endMs) / 2;
                const bestOld = dubCues.find(o => mid >= o.startMs && mid <= o.endMs) || dubCues[Math.min(idx, dubCues.length - 1)];
                updated++;
                return {
                    index: idx + 1,
                    startMs: p.startMs,
                    endMs: Math.max(p.startMs + 250, p.endMs),
                    trackRow: bestOld ? bestOld.trackRow : null,
                    speaker: bestOld ? bestOld.speaker : 'S1',
                    origText: bestOld ? bestOld.origText : '',
                    roughViText: bestOld ? bestOld.roughViText : '',
                    text: cleanBracketHints(p.text),
                    voiceId: bestOld ? bestOld.voiceId : '',
                    style: bestOld ? bestOld.style : '',
                    userSpeed: bestOld ? bestOld.userSpeed : 1.0,
                    status: 'pending',
                    arrayBuffer: null,
                    url: null,
                    rawDurationSec: null,
                    finalDurationSec: null,
                    appliedSpeed: 1.0,
                    overflowed: false
                };
            });
        }

        rewrittenSrtBox.value = buildDubSrtText();
        syncAllViews(true);
        setWorkflowStep(2);
        setElStatus(step2Status, `✅ Đã áp dụng ${updated} câu lời thoại "${getActiveStyleLabel()}" vào Timeline & Bảng Lồng Tiếng!`, 'ok');
        return true;
    }

    function cleanBracketHints(s) {
        return (s || '')
            .replace(/^\[[^\]]*?(?:Khe|âm tiết|S\d+)[^\]]*\]\s*/i, '')
            .replace(/^(?:Gốc|Nghĩa thô|Lời lồng)\s*:\s*/i, '')
            .trim();
    }

    async function callAiForCurrentItem(silent = false) {
        if (!dubCues.length && !aiPromptBox.value.trim()) {
            if (!silent) setElStatus(step2Status, 'Chưa có dữ liệu .SRT. Hãy chạy Bước 1 hoặc nhập file .SRT trước.', 'error');
            return false;
        }
        const curItem = (activeBatchIndex >= 0 && batchItems[activeBatchIndex]) ? batchItems[activeBatchIndex] : null;
        if (curItem) {
            curItem.aiStatus = 'running';
            renderBatchUi();
        }
        const userPrompt = buildAiPrompt() || aiPromptBox.value.trim();
        saveAiSettings();

        if (!silent) {
            setElStatus(step2Status, `⏳ Đang gửi ${dubCues.length} câu tới ${aiProviderSelect.value.toUpperCase()} (${aiModelInput.value}) để viết lại theo phong cách "${getActiveStyleLabel()}"...`, 'info');
        }
        try {
            const res = await fetch(`${API_BASE}/api/dub/ai-rewrite`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    provider: aiProviderSelect.value,
                    apiKey: aiApiKeyInput.value.trim(),
                    baseUrl: aiBaseUrlInput.value.trim(),
                    model: aiModelInput.value.trim(),
                    systemPrompt: 'Bạn là biên kịch lồng tiếng phim chuyên nghiệp. Chỉ xuất duy nhất nội dung file .SRT chuẩn xác, không giải thích thêm.',
                    userPrompt,
                    temperature: 0.72
                })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

            if (!isBatchItemActive(curItem) && curItem) {
                const idxInBatch = batchItems.findIndex(it => it.id === curItem.id);
                if (idxInBatch >= 0) loadBatchItemIntoWorkspace(idxInBatch);
            }
            rewrittenSrtBox.value = data.cleanSrt || data.content || '';
            const ok = applyRewrittenSrtToCues(rewrittenSrtBox.value);
            if (ok && curItem) {
                curItem.aiStatus = 'done';
                saveActiveProjectToBatchItem();
            }
            if (ok && !silent) {
                switchAiSubtab('rewritesrt');
                const sec = ((data.elapsedMs || 0) / 1000).toFixed(2);
                setElStatus(step2Status, `✅ ${data.modelUsed} đã viết lại toàn bộ ${dubCues.length} câu phong cách "${getActiveStyleLabel()}" trong ${sec}s & cập nhật vào Timeline!`, 'ok');
            }
            renderBatchUi();
            return ok;
        } catch (err) {
            if (curItem) {
                curItem.aiStatus = 'error';
                curItem.errorMsg = err.message || 'Lỗi AI';
            }
            if (!silent) setElStatus(step2Status, '❌ ' + err.message, 'error');
            renderBatchUi();
            return false;
        }
    }

    callAiBtn.addEventListener('click', async () => {
        callAiBtn.disabled = true;
        if (batchCallAiBtn) batchCallAiBtn.disabled = true;
        const origLabel = callAiBtn.textContent;
        callAiBtn.textContent = '⏳ AI đang viết lại kịch bản...';
        try {
            await callAiForCurrentItem(false);
        } finally {
            callAiBtn.disabled = false;
            if (batchCallAiBtn) batchCallAiBtn.disabled = false;
            callAiBtn.textContent = origLabel;
        }
    });

    batchBuildPromptBtn?.addEventListener('click', () => {
        const readyItems = batchItems.filter(it => it.cues && it.cues.length > 0);
        if (!readyItems.length) {
            return setElStatus(step2Status, 'Chưa có video nào được nhận diện .SRT ở Bước 1.', 'error');
        }
        const prevIdx = activeBatchIndex;
        let built = 0;
        for (let i = 0; i < batchItems.length; i++) {
            if (batchItems[i].cues && batchItems[i].cues.length > 0) {
                loadBatchItemIntoWorkspace(i);
                buildAiPrompt();
                saveActiveProjectToBatchItem();
                built++;
            }
        }
        if (prevIdx >= 0 && prevIdx < batchItems.length) loadBatchItemIntoWorkspace(prevIdx);
        setElStatus(step2Status, `✅ Đã tự động tạo Prompt "${getActiveStyleLabel()}" cho toàn bộ ${built} video!`, 'ok');
    });

    batchCallAiBtn?.addEventListener('click', async () => {
        const indices = [];
        batchItems.forEach((it, idx) => {
            if (it.cues && it.cues.length > 0) indices.push(idx);
        });
        if (!indices.length) {
            return setElStatus(step2Status, 'Chưa có video nào có .SRT để gọi AI. Hãy chạy Bước 1 trước.', 'error');
        }
        callAiBtn.disabled = true;
        batchCallAiBtn.disabled = true;
        const origBatchLabel = batchCallAiBtn.innerHTML;
        let okCount = 0;
        try {
            for (let k = 0; k < indices.length; k++) {
                const idx = indices[k];
                const it = batchItems[idx];
                loadBatchItemIntoWorkspace(idx);
                batchCallAiBtn.textContent = `⏳ Đang viết lại ${k + 1}/${indices.length}...`;
                setElStatus(step2Status, `🤖 [Hàng loạt ${k + 1}/${indices.length}] Tự động viết Prompt & gọi AI "${getActiveStyleLabel()}" cho "${it.file?.name || it.baseName}"...`, 'info');
                const ok = await callAiForCurrentItem(true);
                if (ok) okCount++;
            }
            if (indices.length > 0) loadBatchItemIntoWorkspace(indices[0]);
            setWorkflowStep(2);
            setElStatus(step2Status, `✅ Hoàn tất AI viết lại hàng loạt ${okCount}/${indices.length} video phong cách "${getActiveStyleLabel()}"! Bấm sang Bước 3 để chỉnh từng video.`, 'ok');
        } finally {
            callAiBtn.disabled = false;
            batchCallAiBtn.disabled = false;
            batchCallAiBtn.innerHTML = origBatchLabel;
            renderBatchUi();
        }
    });

    applyRewrittenSrtBtn.addEventListener('click', () => applyRewrittenSrtToCues(rewrittenSrtBox.value));

    reloadFromOrigSrtBtn.addEventListener('click', () => {
        const parsed = parseSrt(origSrtBox.value);
        if (!parsed.length) return setElStatus(step2Status, 'Nội dung .SRT gốc không hợp lệ.', 'error');
        loadSegmentsIntoStudio(parsed.map(p => ({
            startMs: p.startMs,
            endMs: p.endMs,
            speaker: 'S1',
            text: p.text,
            viText: p.text
        })));
        setElStatus(step2Status, `✅ Đã nạp lại ${dubCues.length} câu từ .SRT gốc.`, 'ok');
    });

    downloadOrigSrtBtn.addEventListener('click', () => {
        if (!origSrtBox.value.trim()) return;
        triggerBlobDownload(new Blob([origSrtBox.value], { type: 'text/plain;charset=utf-8' }), `${dubBaseName}_orig.srt`);
    });
    downloadRewrittenSrtBtn.addEventListener('click', () => {
        const txt = rewrittenSrtBox.value.trim() || buildDubSrtText();
        if (!txt) return;
        triggerBlobDownload(new Blob([txt], { type: 'text/plain;charset=utf-8' }), `${dubBaseName}_${selectedStyleKey}.srt`);
    });

    // ==================== STEP 3: CHARACTER FILTER TABLE & VOICE RESOLUTION ====================
    function resolveVoiceForCue(c) {
        if (c.voiceId) return c.voiceId;
        const role = speakerRoles[c.speaker || 'S1'];
        if (role && role.voiceId) return role.voiceId;
        return defaultVoiceSelect.value || (getAllVoices()[0]?.id || '');
    }

    function resolveStyleForCue(c) {
        if (c.style) return c.style;
        const role = speakerRoles[c.speaker || 'S1'];
        if (role && role.style) return role.style;
        return defaultStyleSelect.value || 'doc_truyen';
    }

    function setSpeakerFilter(spkKey) {
        activeSpeakerFilter = spkKey || '';
        renderCharacterFilterTable();
        renderCueTable();
        DubTimeline.render(false);
    }

    async function synthesizeOnlySpeaker(spkKey) {
        const indices = [];
        dubCues.forEach((c, idx) => {
            if ((c.speaker || 'S1') === spkKey) indices.push(idx);
        });
        if (!indices.length) {
            return setElStatus(step3Status, `Nhân vật ${getSpeakerDisplayName(spkKey)} chưa có câu thoại nào.`, 'error');
        }

        if (synthAbortCtrl) synthAbortCtrl.abort();
        synthAbortCtrl = new AbortController();
        synthAllBtn.disabled = true;
        stopSynthBtn.style.display = 'inline-flex';
        synthProgressWrap.classList.add('visible');
        synthProgressFill.style.width = '0%';

        let done = 0;
        try {
            for (let k = 0; k < indices.length; k++) {
                if (synthAbortCtrl.signal.aborted) break;
                const idx = indices[k];
                setElStatus(step3Status, `🎙️ Đang lồng giọng vai "${getSpeakerDisplayName(spkKey)}" (${k + 1}/${indices.length} — câu #${idx + 1})...`, 'info');
                await synthesizeSingleDubCue(idx, synthAbortCtrl.signal);
                if (dubCues[idx].status === 'ready') done++;
                synthProgressFill.style.width = `${Math.round(((k + 1) / indices.length) * 100)}%`;
            }
            if (done > 0) {
                rebuildDubMasterWav();
                setElStatus(step3Status, `✅ Đã tạo xong ${done}/${indices.length} câu cho nhân vật "${getSpeakerDisplayName(spkKey)}"!`, 'ok');
                refreshCacheStats();
            }
        } catch (_) {
        } finally {
            synthAllBtn.disabled = false;
            stopSynthBtn.style.display = 'none';
        }
    }

    function renderCharacterFilterTable() {
        const speakers = getAllSpeakerKeys();
        if (activeSpeakerFilter && !speakers.includes(activeSpeakerFilter)) {
            activeSpeakerFilter = '';
        }

        showAllSpeakersBtn.style.display = activeSpeakerFilter ? 'inline-flex' : 'none';
        if (activeSpeakerFilter) {
            const cnt = dubCues.filter(c => (c.speaker || 'S1') === activeSpeakerFilter).length;
            activeFilterBanner.style.display = 'flex';
            activeFilterText.innerHTML =
                `🔍 Đang lọc nhân vật <strong style="color:#f5d061;">${getSpeakerDisplayName(activeSpeakerFilter)}</strong> — Chỉ hiển thị <b>${cnt} / ${dubCues.length}</b> câu thoại của vai này`;
        } else {
            activeFilterBanner.style.display = 'none';
        }

        // Render thanh Pills chọn nhân vật (Tất cả + từng nhân vật giống ảnh mẫu)
        if (charPillsBar) {
            charPillsBar.innerHTML = '';
            const allBtn = document.createElement('button');
            allBtn.type = 'button';
            allBtn.className = 'dub-char-pill' + (activeSpeakerFilter === '' ? ' active' : '');
            allBtn.innerHTML = `<span>👥 Tất cả</span><span class="dub-pill-badge">${dubCues.length}</span>`;
            allBtn.addEventListener('click', () => { cueCurrentPage = 1; setSpeakerFilter(''); });
            charPillsBar.appendChild(allBtn);

            speakers.forEach((spk) => {
                if (!speakerRoles[spk]) {
                    speakerRoles[spk] = { displayName: '', voiceId: defaultVoiceSelect.value || '', style: '' };
                }
                const cnt = dubCues.filter(c => (c.speaker || 'S1') === spk).length;
                const label = getSpeakerShortTag(spk);
                const initial = label.trim().charAt(0).toUpperCase() || 'S';
                const color = speakerHexColor(spk);
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'dub-char-pill' + (activeSpeakerFilter === spk ? ' active' : '');
                btn.title = `Bấm để chỉ hiện ${cnt} lời thoại của ${getSpeakerDisplayName(spk)}`;
                btn.innerHTML = `
                    <span class="dub-pill-avatar" style="background:${color};">${initial}</span>
                    <span>${label}</span>
                    <span style="color:var(--muted); font-size:0.74rem;">${cnt} câu</span>
                `;
                btn.addEventListener('click', () => {
                    cueCurrentPage = 1;
                    setSpeakerFilter(activeSpeakerFilter === spk ? '' : spk);
                });
                charPillsBar.appendChild(btn);
            });
        }
        updateStepTabBadges();

        charFilterTableBody.innerHTML = '';
        if (!speakers.length) {
            charFilterTableBody.innerHTML = `
                <tr>
                    <td colspan="5" style="text-align:center; color:var(--muted); padding:10px; font-size:0.8rem;">
                        Danh sách nhân vật (S1, S2...) sẽ xuất hiện tại đây ngay khi có lời thoại (hoặc bấm "+ Thêm nhân vật").
                    </td>
                </tr>`;
            return;
        }

        // Dòng 0: Tất cả nhân vật
        const readyTotal = dubCues.filter(c => c.status === 'ready').length;
        const allTr = document.createElement('tr');
        allTr.className = 'dub-char-row' + (activeSpeakerFilter === '' ? ' active-filter' : '');
        allTr.innerHTML = `
            <td>
                <div style="display:flex; align-items:center; gap:7px; font-weight:800; color:#f8fafc;">
                    <span>👥 Tất cả nhân vật</span>
                    ${activeSpeakerFilter === '' ? '<span class="srt-badge ok">Đang xem</span>' : ''}
                </div>
            </td>
            <td style="font-size:0.78rem; color:var(--muted);">Hiện toàn bộ kịch bản</td>
            <td style="font-size:0.8rem;"><b>${dubCues.length}</b> câu <small style="color:#86efac;">(${readyTotal} xong)</small></td>
            <td style="font-size:0.78rem; color:var(--muted);">Theo cấu hình từng vai bên dưới</td>
            <td style="text-align:right;">
                <button type="button" class="btn-secondary btn-sm" style="padding:3px 9px; font-size:0.74rem;">👥 Xem tất cả</button>
            </td>
        `;
        allTr.addEventListener('click', () => setSpeakerFilter(''));
        charFilterTableBody.appendChild(allTr);

        // Từng nhân vật S1, S2...
        speakers.forEach((spk) => {
            if (!speakerRoles[spk]) {
                speakerRoles[spk] = { displayName: '', voiceId: defaultVoiceSelect.value || '', style: '' };
            }
            const role = speakerRoles[spk];
            const linesOfSpk = dubCues.filter(c => (c.speaker || 'S1') === spk);
            const readyOfSpk = linesOfSpk.filter(c => c.status === 'ready').length;
            const isSelected = activeSpeakerFilter === spk;
            const dotColor = speakerHexColor(spk);

            const tr = document.createElement('tr');
            tr.className = 'dub-char-row' + (isSelected ? ' active-filter' : '');
            tr.title = `Bấm để chỉ hiện ${linesOfSpk.length} lời thoại của ${getSpeakerDisplayName(spk)}`;
            tr.innerHTML = `
                <td></td>
                <td></td>
                <td></td>
                <td></td>
                <td style="text-align:right; white-space:nowrap;"></td>
            `;

            // Kích vào dòng -> lọc chỉ hiện lời thoại của nhân vật này (kích lần nữa để bỏ lọc)
            tr.addEventListener('click', (e) => {
                if (e.target.closest('input, select, button')) return;
                setSpeakerFilter(isSelected ? '' : spk);
            });

            // Cột 1: Mã vai + Trạng thái lọc
            const col1 = tr.children[0];
            const spkPill = document.createElement('div');
            spkPill.style.cssText = 'display:flex; align-items:center; gap:7px;';
            spkPill.innerHTML = `
                <span class="conv-dot" style="background:${dotColor};"></span>
                <strong style="color:#fff8dc; font-size:0.85rem;">${spk}</strong>
                ${isSelected ? '<span class="srt-badge fit">🔍 Đang lọc</span>' : '<span style="font-size:0.72rem; color:var(--muted);">(Bấm để lọc)</span>'}
            `;
            col1.appendChild(spkPill);

            // Cột 2: Đặt tên nhân vật (VD: Hàn Lập, Nữ Chính...)
            const col2 = tr.children[1];
            const nameIn = document.createElement('input');
            nameIn.type = 'text';
            nameIn.placeholder = `Tên vai ${spk} (vd: Nam chính)...`;
            nameIn.value = role.displayName || '';
            nameIn.style.cssText = 'width:100%; padding:4px 8px; font-size:0.78rem;';
            nameIn.addEventListener('change', () => {
                role.displayName = nameIn.value.trim();
                buildAiPrompt();
                renderCharacterFilterTable();
                renderCueTable();
                DubTimeline.render(false);
            });
            col2.appendChild(nameIn);

            // Cột 3: Số câu thoại
            tr.children[2].innerHTML = `<span style="font-size:0.8rem;"><b>${linesOfSpk.length}</b> câu <small style="color:#86efac;">(${readyOfSpk} xong)</small></span>`;

            // Cột 4: Giọng lồng & Cảm xúc của nhân vật
            const col4 = tr.children[3];
            const vRow = document.createElement('div');
            vRow.style.cssText = 'display:flex; gap:6px; align-items:center;';

            const vBtn = document.createElement('button');
            vBtn.type = 'button';
            vBtn.className = 'btn-secondary btn-sm';
            vBtn.style.cssText = 'flex:1; min-width:0; padding:4px 8px; font-size:0.76rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:left;';
            vBtn.textContent = '🎙️ ' + (role.voiceId ? getVoiceDisplayLabel(role.voiceId) : 'Theo giọng mặc định');
            vBtn.onclick = (e) => {
                e.stopPropagation();
                openVoicePicker({
                    currentVoiceId: role.voiceId || defaultVoiceSelect.value,
                    onSelect: (vid) => {
                        role.voiceId = vid;
                        dubCues.forEach(c => {
                            if ((c.speaker || 'S1') === spk && !c.voiceId && c.status === 'ready') c.status = 'pending';
                        });
                        renderCharacterFilterTable();
                        renderCueTable();
                        DubTimeline.updateToolbarButtons();
                    }
                });
            };

            const stSel = document.createElement('select');
            stSel.style.cssText = 'width:auto; max-width:132px; padding:4px 6px; font-size:0.75rem;';
            stSel.innerHTML = `
                <option value="">(Cảm xúc chung)</option>
                <option value="doc_truyen">📖 Kể chuyện</option>
                <option value="kich_tinh">🔥 Kịch tính</option>
                <option value="tu_nhien">🙂 Tự nhiên</option>
                <option value="buon_cham">😔 Trầm lắng</option>
                <option value="vui_ve">😄 Hào hứng</option>
                <option value="thi_tham">🤫 Thì thầm</option>
            `;
            stSel.value = role.style || '';
            stSel.onchange = () => {
                role.style = stSel.value;
                renderCueTable();
            };

            vRow.append(vBtn, stSel);
            col4.appendChild(vRow);

            // Cột 5: Nút Lọc vai & Tạo giọng riêng vai này
            const col5 = tr.children[4];
            const filterBtn = document.createElement('button');
            filterBtn.type = 'button';
            filterBtn.className = isSelected ? 'btn-success btn-sm' : 'btn-secondary btn-sm';
            filterBtn.style.cssText = 'padding:3px 7px; font-size:0.74rem;';
            filterBtn.textContent = isSelected ? '✓ Đang hiện' : '🔍 Chỉ hiện';
            filterBtn.onclick = (e) => {
                e.stopPropagation();
                setSpeakerFilter(isSelected ? '' : spk);
            };

            const synthRoleBtn = document.createElement('button');
            synthRoleBtn.type = 'button';
            synthRoleBtn.className = 'btn-primary btn-sm';
            synthRoleBtn.style.cssText = 'padding:3px 8px; font-size:0.74rem; margin-left:4px;';
            synthRoleBtn.textContent = '🎙️ Lồng vai';
            synthRoleBtn.title = `Tạo giọng cho tất cả ${linesOfSpk.length} câu của ${getSpeakerDisplayName(spk)}`;
            synthRoleBtn.onclick = (e) => {
                e.stopPropagation();
                synthesizeOnlySpeaker(spk);
            };

            col5.append(filterBtn, synthRoleBtn);
            charFilterTableBody.appendChild(tr);
        });
    }

    showAllSpeakersBtn.addEventListener('click', () => setSpeakerFilter(''));
    clearSpeakerFilterBtn.addEventListener('click', () => setSpeakerFilter(''));
    synthFilteredSpeakerBtn.addEventListener('click', () => {
        if (activeSpeakerFilter) synthesizeOnlySpeaker(activeSpeakerFilter);
    });

    addCharacterBtn.addEventListener('click', () => {
        const existing = getAllSpeakerKeys();
        let nextNum = existing.length + 1;
        while (existing.includes(`S${nextNum}`)) nextNum++;
        const defaultCode = `S${nextNum}`;
        const customName = prompt(`Nhập tên hiển thị cho nhân vật mới (${defaultCode}):`, `Nhân vật ${nextNum}`);
        if (customName === null) return;
        const voices = getAllVoices();
        speakerRoles[defaultCode] = {
            displayName: customName.trim(),
            voiceId: voices[(nextNum - 1) % Math.max(1, voices.length)]?.id || defaultVoiceSelect.value || '',
            style: ''
        };
        renderCharacterFilterTable();
        renderCueTable();
    });

    // ==================== MULTI-TRACK FREE-DRAG TIMELINE (DubTimeline) ====================
    const DubTimeline = (() => {
        const tracksEl = document.getElementById('dubTlTracks');
        const rulerEl = document.getElementById('dubTlRuler');
        const videoCanvas = document.getElementById('dubTlVideoCanvas');
        const origWaveCanvas = document.getElementById('dubTlOrigWaveCanvas');
        const dubWaveCanvas = document.getElementById('dubTlDubWaveCanvas');
        const cuesLane = document.getElementById('dubTlLaneCues');
        const dragTooltip = document.getElementById('dubTlDragTooltip');
        const playheadEl = document.getElementById('dubTlPlayhead');
        const playheadTimeEl = document.getElementById('dubTlPlayheadTime');
        const zoomRange = document.getElementById('dubTlZoomRange');

        const snapPlayheadBtn = document.getElementById('dubTlSnapPlayheadBtn');
        const undoBtn = document.getElementById('dubTlUndoBtn');
        const redoBtn = document.getElementById('dubTlRedoBtn');
        const splitBtn = document.getElementById('dubTlSplitBtn');
        const mergeBtn = document.getElementById('dubTlMergeBtn');
        const addBtn = document.getElementById('dubTlAddBtn');
        const deleteBtn = document.getElementById('dubTlDeleteBtn');

        const editBar = document.getElementById('dubTlEditBar');
        const selBadge = document.getElementById('dubTlSelBadge');
        const selSpeaker = document.getElementById('dubTlSelSpeaker');
        const selStart = document.getElementById('dubTlSelStart');
        const selEnd = document.getElementById('dubTlSelEnd');
        const selVoiceSelect = document.getElementById('dubTlSelVoiceSelect');
        const selVoiceBtn = document.getElementById('dubTlSelVoiceBtn');
        const selStyle = document.getElementById('dubTlSelStyle');
        const selSpeed = document.getElementById('dubTlSelSpeed');
        const selText = document.getElementById('dubTlSelText');
        const selPlayOrigBtn = document.getElementById('dubTlSelPlayOrigBtn');
        const selRegenBtn = document.getElementById('dubTlSelRegenBtn');

        const ROW_TOPS = [5, 48, 91]; // 3 tầng kéo thả tự do trong rãnh 132px
        let pxPerSec = 95;
        let selectedIdx = -1;
        let playheadSec = 0;
        let undoStack = [];
        let redoStack = [];
        let filmstripThumbs = [];
        let filmstripJobId = 0;

        function getTotalDurationSec() {
            return getMaxTimelineDurationMs() / 1000;
        }

        function snapshot() {
            return dubCues.map(c => ({ ...c }));
        }

        function pushUndo() {
            undoStack.push(snapshot());
            if (undoStack.length > 35) undoStack.shift();
            redoStack = [];
            updateToolbarButtons();
        }

        function updateToolbarButtons() {
            undoBtn.disabled = undoStack.length === 0;
            redoBtn.disabled = redoStack.length === 0;
            const valid = selectedIdx >= 0 && selectedIdx < dubCues.length;
            if (snapPlayheadBtn) snapPlayheadBtn.disabled = !valid;
            splitBtn.disabled = !valid;
            mergeBtn.disabled = !(valid && selectedIdx + 1 < dubCues.length);
            deleteBtn.disabled = !valid;

            if (valid) {
                const c = dubCues[selectedIdx];
                editBar.style.display = 'flex';
                selBadge.textContent = `#${selectedIdx + 1}`;
                selSpeaker.value = c.speaker || 'S1';
                selStart.value = formatMsSrt(c.startMs);
                selEnd.value = formatMsSrt(c.endMs);
                selVoiceBtn.textContent = c.voiceId
                    ? `🎙️ ${getVoiceDisplayLabel(c.voiceId)}`
                    : `🎙️ Kho giọng`;
                if (selVoiceSelect) {
                    const voices = getAllVoices();
                    const roleVoice = resolveVoiceForCue({ ...c, voiceId: '' });
                    selVoiceSelect.innerHTML = '';
                    const defOpt = document.createElement('option');
                    defOpt.value = '';
                    defOpt.textContent = `Theo vai (${getVoiceDisplayLabel(roleVoice)})`;
                    selVoiceSelect.appendChild(defOpt);
                    voices.forEach(v => {
                        const o = document.createElement('option');
                        o.value = v.id;
                        o.textContent = getVoiceDisplayLabel(v.id);
                        selVoiceSelect.appendChild(o);
                    });
                    selVoiceSelect.value = c.voiceId || '';
                }
                selStyle.value = c.style || '';
                selSpeed.value = String(c.userSpeed || 1);
                if (selText !== document.activeElement) selText.value = c.text || '';
            } else {
                editBar.style.display = 'none';
            }
        }

        function updateSubOverlay(sec) {
            if (!videoSubOverlay) return;
            const mode = subDisplayMode.value;
            if (mode === 'off') {
                videoSubOverlay.classList.remove('visible');
                return;
            }
            const offset = parseInt(globalOffsetMs.value || '0', 10) || 0;
            const ms = sec * 1000;
            const active = dubCues.filter(c => ms >= (c.startMs + offset) && ms <= (c.endMs + offset));
            if (active.length) {
                const lines = active.map(c => {
                    if (mode === 'both' && c.origText && c.origText !== c.text) {
                        return `${c.text}\n(${c.origText})`;
                    }
                    return c.text;
                });
                videoSubOverlay.textContent = lines.join('\n');
                videoSubOverlay.style.whiteSpace = 'pre-line';
                videoSubOverlay.classList.add('visible');
            } else {
                videoSubOverlay.classList.remove('visible');
            }
        }

        const tlScrollEl = document.getElementById('dubTlScroll');

        function updatePlayhead(sec, autoScroll = false) {
            playheadSec = Math.max(0, sec || 0);
            const leftPx = Math.round(playheadSec * pxPerSec);
            if (playheadEl) playheadEl.style.left = `${leftPx}px`;
            if (playheadTimeEl) playheadTimeEl.textContent = formatMsShort(playheadSec * 1000);
            if (autoScroll && tlScrollEl) {
                const viewLeft = tlScrollEl.scrollLeft;
                const viewRight = viewLeft + tlScrollEl.clientWidth;
                if (leftPx < viewLeft + 20 || leftPx > viewRight - 60) {
                    tlScrollEl.scrollLeft = Math.max(0, leftPx - Math.round(tlScrollEl.clientWidth * 0.25));
                }
            }
            updateSubOverlay(playheadSec);
        }

        function drawRuler(totalSec) {
            rulerEl.innerHTML = '';
            const stepSec = pxPerSec >= 130 ? 1 : (pxPerSec >= 65 ? 2 : 5);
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

        function drawFilmstrip(widthPx) {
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
                if (best && best.canvas) ctx.drawImage(best.canvas, x, 0, thumbW - 1, 54);
            }
        }

        async function extractFilmstrip() {
            const jobId = ++filmstripJobId;
            filmstripThumbs = [];
            if (!dubVideoUrl || !previewVideo || !isFinite(previewVideo.duration) || previewVideo.duration <= 0 || !previewVideo.videoWidth) return;

            const dur = previewVideo.duration;
            const maxThumbs = Math.min(36, Math.max(8, Math.ceil(dur / 2.2)));
            const v = document.createElement('video');
            v.src = dubVideoUrl;
            v.muted = true;
            v.playsInline = true;
            v.preload = 'auto';

            await new Promise(resolve => { v.onloadeddata = resolve; v.onerror = resolve; });
            if (jobId !== filmstripJobId) return;

            for (let i = 0; i < maxThumbs; i++) {
                if (jobId !== filmstripJobId) return;
                const t = (i / maxThumbs) * dur;
                await new Promise(resolve => {
                    const done = () => { v.onseeked = null; resolve(); };
                    v.onseeked = done;
                    try { v.currentTime = Math.min(dur - 0.05, Math.max(0, t)); } catch (_) { resolve(); }
                    setTimeout(done, 380);
                });
                const c = document.createElement('canvas');
                c.width = 96;
                c.height = 54;
                try { c.getContext('2d').drawImage(v, 0, 0, 96, 54); } catch (_) {}
                filmstripThumbs.push({ timeSec: t, canvas: c });
            }
            if (jobId === filmstripJobId) {
                const totalSec = getTotalDurationSec();
                drawFilmstrip(Math.ceil(totalSec * pxPerSec));
            }
        }

        function drawFloatWaveform(canvas, height, samples, sr, bgHex, centerHex, barHex, widthPx) {
            canvas.width = Math.max(1, Math.min(16000, Math.round(widthPx)));
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = bgHex;
            ctx.fillRect(0, 0, canvas.width, height);
            ctx.fillStyle = centerHex;
            ctx.fillRect(0, Math.floor(height / 2), canvas.width, 1.5);

            if (!samples || !samples.length) return;
            const maxX = Math.min(canvas.width, Math.round((samples.length / sr) * pxPerSec));
            ctx.fillStyle = barHex;
            for (let x = 0; x < maxX; x += 2) {
                const s0 = Math.floor((x / pxPerSec) * sr);
                const s1 = Math.min(samples.length, Math.floor(((x + 2) / pxPerSec) * sr));
                let peak = 0;
                const step = Math.max(1, Math.floor((s1 - s0) / 36));
                for (let i = s0; i < s1; i += step) {
                    const a = Math.abs(samples[i]);
                    if (a > peak) peak = a;
                }
                const h = Math.max(2, Math.round(peak * (height - 6)));
                ctx.fillRect(x, Math.round((height - h) / 2), 1.5, h);
            }
        }

        function drawWaveforms(widthPx) {
            drawFloatWaveform(origWaveCanvas, 44, dubOrigAudio16k, 16000, '#0a1929', 'rgba(96,165,250,0.25)', '#38bdf8', widthPx);
            let dubSamples = null;
            let dubSr = SAMPLE_RATE;
            if (dubMasterWavBuffer && dubMasterWavBuffer.byteLength > 44) {
                const parsed = parseWavToFloat32Mono(dubMasterWavBuffer);
                dubSamples = parsed.samples;
                dubSr = parsed.sampleRate;
            }
            drawFloatWaveform(dubWaveCanvas, 52, dubSamples, dubSr, '#0b2416', 'rgba(74,222,128,0.25)', '#22c55e', widthPx);
        }

        function renderCueBlocks() {
            cuesLane.innerHTML = '';
            const rowEnds = [0, 0, 0];

            dubCues.forEach((c, idx) => {
                const leftPx = Math.round((c.startMs / 1000) * pxPerSec);
                const slotSec = Math.max(0.18, (c.endMs - c.startMs) / 1000);
                const widthPx = Math.max(28, Math.round(slotSec * pxPerSec));

                let laneRow;
                if (typeof c.trackRow === 'number' && c.trackRow >= 0 && c.trackRow <= 2) {
                    laneRow = c.trackRow;
                } else {
                    laneRow = 0;
                    if (c.startMs < rowEnds[0] - 40) {
                        laneRow = (c.startMs >= rowEnds[1] - 40) ? 1 : 2;
                    }
                }
                rowEnds[laneRow] = Math.max(rowEnds[laneRow], c.endMs);

                const spkKey = c.speaker || 'S1';
                const dimmed = activeSpeakerFilter && spkKey !== activeSpeakerFilter;
                const colorCls = speakerBlockColorClass(spkKey);

                const block = document.createElement('div');
                block.className = `tl-block ${colorCls}`
                    + (idx === selectedIdx ? ' selected' : '')
                    + (dimmed ? ' dimmed-speaker' : '');
                block.dataset.cueIdx = String(idx);
                block.style.left = `${leftPx}px`;
                block.style.width = `${widthPx}px`;
                block.style.top = `${ROW_TOPS[laneRow]}px`;
                block.title = `#${idx + 1} [${getSpeakerDisplayName(spkKey)}] (${formatMsSrt(c.startMs)} → ${formatMsSrt(c.endMs)}): ${c.text}\n💡 Kéo ngang/dọc để đặt vào bất kỳ vị trí nào!`;

                const hL = document.createElement('div');
                hL.className = 'tl-handle tl-handle-l';
                const txt = document.createElement('span');
                txt.className = 'tl-block-text';
                txt.textContent = `[${getSpeakerShortTag(spkKey)}] ${c.text}`;
                const hR = document.createElement('div');
                hR.className = 'tl-handle tl-handle-r';

                // Vạch hiển thị độ dài WAV thực tế bên trong khối
                if (c.status === 'ready' && (c.finalDurationSec || c.rawDurationSec)) {
                    const wavSec = c.finalDurationSec || c.rawDurationSec || slotSec;
                    const wavBar = document.createElement('div');
                    wavBar.className = 'tl-block-wav-bar';
                    wavBar.style.width = `${Math.min(100, Math.round((wavSec / slotSec) * 100))}%`;
                    block.appendChild(wavBar);
                }

                const pBtn = document.createElement('button');
                pBtn.type = 'button';
                pBtn.className = 'tl-block-play';
                pBtn.textContent = c.url ? '🔊' : '👂';
                pBtn.title = c.url ? 'Nghe giọng lồng câu này' : 'Nghe đoạn gốc của câu này';
                pBtn.addEventListener('mousedown', (e) => e.stopPropagation());
                pBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (c.url) {
                        singleCueAudio.src = c.url;
                        singleCueAudio.play().catch(() => {});
                    } else {
                        playOrigSlice(c.startMs, c.endMs);
                    }
                });

                block.append(hL, txt, pBtn, hR);

                const startDrag = (mode, e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    selectedIdx = idx;
                    updateToolbarButtons();
                    if (previewVideo && isFinite(previewVideo.duration)) {
                        previewVideo.currentTime = Math.min(previewVideo.duration, c.startMs / 1000);
                    }
                    const startX = e.clientX;
                    const origStart = c.startMs;
                    const origEnd = c.endMs;
                    const origRow = laneRow;
                    let moved = false;

                    const onMove = (ev) => {
                        const dxPx = ev.clientX - startX;
                        const laneRect = cuesLane.getBoundingClientRect();
                        const relY = ev.clientY - laneRect.top;
                        const hoverRow = relY < 44 ? 0 : (relY < 88 ? 1 : 2);

                        if ((Math.abs(dxPx) > 2 || (mode === 'move' && hoverRow !== origRow)) && !moved) {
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
                            c.trackRow = hoverRow;
                            block.style.top = `${ROW_TOPS[hoverRow]}px`;
                        } else if (mode === 'left') {
                            c.startMs = Math.max(0, Math.min(origEnd - 150, origStart + dMs));
                        } else if (mode === 'right') {
                            c.endMs = Math.max(origStart + 150, origEnd + dMs);
                        }

                        const curLeft = Math.round((c.startMs / 1000) * pxPerSec);
                        const curWidth = Math.max(28, Math.round(((c.endMs - c.startMs) / 1000) * pxPerSec));
                        block.style.left = `${curLeft}px`;
                        block.style.width = `${curWidth}px`;

                        // Mở rộng chiều ngang timeline tức thì nếu kéo vượt quá mép phải
                        if (curLeft + curWidth + 120 > tracksEl.clientWidth) {
                            tracksEl.style.width = `${curLeft + curWidth + 240}px`;
                        }

                        selStart.value = formatMsSrt(c.startMs);
                        selEnd.value = formatMsSrt(c.endMs);
                        updatePlayhead(c.startMs / 1000);
                        if (previewVideo && isFinite(previewVideo.duration) && previewVideo.paused) {
                            try { previewVideo.currentTime = Math.min(previewVideo.duration, c.startMs / 1000); } catch (_) {}
                        }

                        if (dragTooltip) {
                            const activeRow = typeof c.trackRow === 'number' ? c.trackRow + 1 : laneRow + 1;
                            dragTooltip.style.display = 'block';
                            dragTooltip.style.left = `${Math.max(4, curLeft)}px`;
                            dragTooltip.textContent = `📍 ${formatMsSrt(c.startMs)} → ${formatMsSrt(c.endMs)} · Tầng ${activeRow}`;
                        }
                    };

                    const onUp = () => {
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                        if (dragTooltip) dragTooltip.style.display = 'none';
                        if (moved) {
                            syncAllViews(true);
                        } else {
                            render(false);
                        }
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

                cuesLane.appendChild(block);
            });
        }

        // Nhấp đúp vào vùng trống bất kỳ trên rãnh Thoại -> tạo câu lồng tiếng ngay tại đúng mốc và tầng đó!
        cuesLane.addEventListener('dblclick', (e) => {
            if (e.target.closest('.tl-block')) return;
            const rect = cuesLane.getBoundingClientRect();
            const clickSec = Math.max(0, (e.clientX - rect.left) / pxPerSec);
            const relY = e.clientY - rect.top;
            const row = relY < 44 ? 0 : (relY < 88 ? 1 : 2);
            pushUndo();
            const startMs = Math.round(clickSec * 1000);
            const spk = activeSpeakerFilter || 'S1';
            const nc = {
                index: dubCues.length + 1,
                startMs,
                endMs: startMs + 2500,
                trackRow: row,
                speaker: spk,
                origText: '',
                roughViText: '',
                text: 'Lời lồng tiếng mới...',
                voiceId: '',
                style: '',
                userSpeed: 1.0,
                status: 'pending',
                arrayBuffer: null,
                url: null,
                rawDurationSec: null,
                finalDurationSec: null,
                appliedSpeed: 1.0,
                overflowed: false
            };
            dubCues.push(nc);
            selectedIdx = dubCues.length - 1;
            autoAssignSpeakerVoices();
            syncAllViews(false);
            selText.focus();
            selText.select();
        });

        function render(redrawAudio = false) {
            if (!tracksEl) return;
            const totalSec = getTotalDurationSec();
            const widthPx = Math.max(620, Math.ceil(totalSec * pxPerSec));
            tracksEl.style.width = `${widthPx}px`;
            drawRuler(totalSec);
            drawFilmstrip(widthPx);
            if (redrawAudio || dubWaveCanvas.width !== Math.min(16000, widthPx)) {
                drawWaveforms(widthPx);
            }
            renderCueBlocks();
            updatePlayhead(playheadSec);
            updateToolbarButtons();
        }

        function onVideoLoaded() {
            render(true);
            extractFilmstrip();
        }

        const scrubAtClientX = (clientX) => {
            if (!rulerEl) return;
            const rect = rulerEl.getBoundingClientRect();
            const sec = Math.max(0, (clientX - rect.left) / pxPerSec);
            updatePlayhead(sec, false);
            if (previewVideo && isFinite(previewVideo.duration)) {
                previewVideo.currentTime = Math.min(previewVideo.duration, sec);
            }
            if (masterAudio && masterAudio.src && isFinite(masterAudio.duration)) {
                masterAudio.currentTime = Math.min(masterAudio.duration, sec);
            }
            if (bgmAudio && bgmAudio.src && isFinite(bgmAudio.duration)) {
                bgmAudio.currentTime = Math.min(bgmAudio.duration, sec);
            }
            if (dubSeparateOrigAudioUrl && isFinite(origSeparateAudio.duration)) {
                origSeparateAudio.currentTime = Math.min(origSeparateAudio.duration, sec);
            }
        };

        [rulerEl, videoCanvas, origWaveCanvas, dubWaveCanvas].forEach(el => {
            if (!el) return;
            el.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                scrubAtClientX(e.clientX);
                const onMove = (ev) => scrubAtClientX(ev.clientX);
                const onUp = () => {
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
            });
        });

        zoomRange.addEventListener('input', () => {
            pxPerSec = parseInt(zoomRange.value, 10) || 95;
            render(true);
        });
        subDisplayMode.addEventListener('change', () => updateSubOverlay(playheadSec));

        // Nút Đặt câu đang chọn tới vị trí con trỏ Video hiện tại
        snapPlayheadBtn?.addEventListener('click', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            pushUndo();
            const c = dubCues[selectedIdx];
            const dur = Math.max(250, c.endMs - c.startMs);
            c.startMs = Math.max(0, Math.round(playheadSec * 1000));
            c.endMs = c.startMs + dur;
            syncAllViews(true);
        });

        undoBtn.addEventListener('click', () => {
            if (!undoStack.length) return;
            redoStack.push(snapshot());
            dubCues = undoStack.pop();
            selectedIdx = Math.min(selectedIdx, dubCues.length - 1);
            syncAllViews(true);
        });
        redoBtn.addEventListener('click', () => {
            if (!redoStack.length) return;
            undoStack.push(snapshot());
            dubCues = redoStack.pop();
            selectedIdx = Math.min(selectedIdx, dubCues.length - 1);
            syncAllViews(true);
        });

        splitBtn.addEventListener('click', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            const c = dubCues[selectedIdx];
            if (c.endMs - c.startMs < 350) return;
            pushUndo();
            let splitMs = Math.round(playheadSec * 1000);
            if (splitMs <= c.startMs + 140 || splitMs >= c.endMs - 140) {
                splitMs = Math.round((c.startMs + c.endMs) / 2);
            }
            const words = (c.text || '').trim().split(/\s+/);
            const mid = Math.max(1, Math.floor(words.length / 2));
            const leftTxt = words.slice(0, mid).join(' ') || c.text;
            const rightTxt = words.slice(mid).join(' ') || c.text;
            const second = {
                ...c,
                startMs: splitMs,
                endMs: c.endMs,
                text: rightTxt,
                status: 'pending',
                arrayBuffer: null,
                url: null
            };
            c.endMs = splitMs;
            c.text = leftTxt;
            c.status = 'pending';
            c.arrayBuffer = null;
            dubCues.splice(selectedIdx + 1, 0, second);
            syncAllViews(true);
        });

        mergeBtn.addEventListener('click', () => {
            if (selectedIdx < 0 || selectedIdx + 1 >= dubCues.length) return;
            pushUndo();
            const cur = dubCues[selectedIdx];
            const nxt = dubCues[selectedIdx + 1];
            cur.endMs = Math.max(cur.endMs, nxt.endMs);
            cur.origText = [cur.origText, nxt.origText].filter(Boolean).join(' ');
            cur.roughViText = [cur.roughViText, nxt.roughViText].filter(Boolean).join(' ');
            cur.text = [cur.text, nxt.text].filter(Boolean).join(' ');
            cur.status = 'pending';
            cur.arrayBuffer = null;
            if (nxt.url) URL.revokeObjectURL(nxt.url);
            dubCues.splice(selectedIdx + 1, 1);
            syncAllViews(true);
        });

        addBtn.addEventListener('click', () => {
            pushUndo();
            const startMs = Math.round(playheadSec * 1000);
            const spk = activeSpeakerFilter || 'S1';
            const nc = {
                index: dubCues.length + 1,
                startMs,
                endMs: startMs + 2500,
                trackRow: null,
                speaker: spk,
                origText: '',
                roughViText: '',
                text: 'Lời lồng tiếng mới...',
                voiceId: '',
                style: '',
                userSpeed: 1.0,
                status: 'pending',
                arrayBuffer: null,
                url: null,
                rawDurationSec: null,
                finalDurationSec: null,
                appliedSpeed: 1.0,
                overflowed: false
            };
            dubCues.push(nc);
            selectedIdx = dubCues.indexOf(nc);
            autoAssignSpeakerVoices();
            syncAllViews(false);
            selText.focus();
            selText.select();
        });

        deleteBtn.addEventListener('click', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            pushUndo();
            if (dubCues[selectedIdx].url) URL.revokeObjectURL(dubCues[selectedIdx].url);
            dubCues.splice(selectedIdx, 1);
            selectedIdx = -1;
            syncAllViews(true);
        });

        selSpeaker.addEventListener('change', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            pushUndo();
            dubCues[selectedIdx].speaker = selSpeaker.value.trim() || 'S1';
            autoAssignSpeakerVoices();
            syncAllViews(false);
        });

        const applyQuickTime = () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            const ns = parseFlexibleTimeToMs(selStart.value);
            const ne = parseFlexibleTimeToMs(selEnd.value);
            if (ns === null || ne === null) return;
            pushUndo();
            dubCues[selectedIdx].startMs = ns;
            dubCues[selectedIdx].endMs = Math.max(ns + 150, ne);
            syncAllViews(true);
        };
        selStart.addEventListener('change', applyQuickTime);
        selEnd.addEventListener('change', applyQuickTime);

        selVoiceSelect?.addEventListener('change', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            const c = dubCues[selectedIdx];
            c.voiceId = selVoiceSelect.value || '';
            if (c.status === 'ready') c.status = 'pending';
            saveActiveProjectToBatchItem();
            renderCueTable();
            updateToolbarButtons();
            DubTimeline.render(false);
        });

        selVoiceBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            const c = dubCues[selectedIdx];
            openVoicePicker({
                currentVoiceId: resolveVoiceForCue(c),
                onSelect: (vid) => {
                    c.voiceId = vid;
                    if (c.status === 'ready') c.status = 'pending';
                    saveActiveProjectToBatchItem();
                    renderCueTable();
                    updateToolbarButtons();
                    DubTimeline.render(false);
                }
            });
        });

        selStyle.addEventListener('change', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            dubCues[selectedIdx].style = selStyle.value;
            if (dubCues[selectedIdx].status === 'ready') dubCues[selectedIdx].status = 'pending';
            renderCueTable();
        });

        selSpeed.addEventListener('change', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            dubCues[selectedIdx].userSpeed = parseFloat(selSpeed.value) || 1.0;
            renderCueTable();
            if (dubCues.some(x => x.arrayBuffer)) rebuildDubMasterWav();
        });

        selText.addEventListener('focus', () => { lastFocusedInput = selText; });
        selText.addEventListener('input', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            const c = dubCues[selectedIdx];
            c.text = selText.value;
            const blk = cuesLane.querySelector(`.tl-block[data-cue-idx="${selectedIdx}"] .tl-block-text`);
            if (blk) blk.textContent = `[${getSpeakerShortTag(c.speaker || 'S1')}] ${c.text}`;
            const rowIn = cueTableBody.querySelector(`input.dub-line-input[data-idx="${selectedIdx}"]`);
            if (rowIn && rowIn !== document.activeElement) rowIn.value = c.text;
            rewrittenSrtBox.value = buildDubSrtText();
            updateSubOverlay(playheadSec);
        });

        selPlayOrigBtn.addEventListener('click', () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            playOrigSlice(dubCues[selectedIdx].startMs, dubCues[selectedIdx].endMs);
        });

        selRegenBtn.addEventListener('click', async () => {
            if (selectedIdx < 0 || selectedIdx >= dubCues.length) return;
            await synthesizeSingleDubCue(selectedIdx);
            rebuildDubMasterWav();
        });

        return {
            render,
            onVideoLoaded,
            updatePlayhead,
            updateToolbarButtons,
            pushUndo,
            getPlayheadSec: () => playheadSec,
            moveBlockLive: (idx, startMs, endMs) => {
                const blk = cuesLane.querySelector(`.tl-block[data-cue-idx="${idx}"]`);
                if (blk) {
                    blk.style.left = `${Math.round((startMs / 1000) * pxPerSec)}px`;
                    blk.style.width = `${Math.max(28, Math.round(((endMs - startMs) / 1000) * pxPerSec))}px`;
                }
                updatePlayhead(startMs / 1000);
            },
            selectCue: (idx) => { selectedIdx = idx; updateToolbarButtons(); render(false); }
        };
    })();

    // ==================== TOOLBAR EVENTS (SEARCH, FIND/REPLACE, VIEW MODE, PAGINATION, MAGIC TOOLS) ====================
    toggleRolesPanelBtn?.addEventListener('click', () => {
        if (!charTableBox) return;
        const open = charTableBox.style.display !== 'none';
        charTableBox.style.display = open ? 'none' : 'block';
    });
    quickAssignRolesBtn?.addEventListener('click', () => {
        if (!charTableBox) return;
        const open = charTableBox.style.display !== 'none';
        charTableBox.style.display = open ? 'none' : 'block';
    });

    cueSearchInput?.addEventListener('input', () => {
        cueSearchQuery = (cueSearchInput.value || '').trim().toLowerCase();
        cueCurrentPage = 1;
        renderCueTable();
    });

    findReplaceToggleBtn?.addEventListener('click', () => {
        if (!findReplaceBar) return;
        const open = findReplaceBar.style.display !== 'none';
        findReplaceBar.style.display = open ? 'none' : 'flex';
        if (!open) findInput?.focus();
    });
    closeFindReplaceBtn?.addEventListener('click', () => { if (findReplaceBar) findReplaceBar.style.display = 'none'; });
    applyReplaceAllBtn?.addEventListener('click', () => {
        const needle = (findInput?.value || '');
        const rep = (replaceInput?.value || '');
        if (!needle) return;
        DubTimeline.pushUndo();
        let count = 0;
        dubCues.forEach(c => {
            if (c.text && c.text.includes(needle)) {
                c.text = c.text.split(needle).join(rep);
                if (c.status === 'ready') c.status = 'pending';
                count++;
            }
        });
        syncAllViews(false);
        markSavedBrief();
        setElStatus(step3Status, `✅ Đã thay thế "${needle}" → "${rep}" trong ${count} câu thoại.`, 'ok');
    });

    pageSizeBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            cuePageSize = parseInt(btn.dataset.pagesize || '50', 10) || 0;
            cueCurrentPage = 1;
            pageSizeBtns.forEach(b => b.classList.toggle('active', b === btn));
            renderCueTable();
        });
    });
    pagePrevBtn?.addEventListener('click', () => {
        if (cueCurrentPage > 1) { cueCurrentPage--; renderCueTable(); }
    });
    pageNextBtn?.addEventListener('click', () => {
        cueCurrentPage++;
        renderCueTable();
    });

    viewModeBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            cueViewMode = btn.dataset.viewmode || 'detail';
            viewModeBtns.forEach(b => b.classList.toggle('active', b === btn));
            renderCueTable();
        });
    });

    sortByTimeBtn?.addEventListener('click', () => {
        if (!dubCues.length) return;
        DubTimeline.pushUndo();
        dubCues.sort((a, b) => a.startMs - b.startMs);
        syncAllViews(true);
        setElStatus(step3Status, '✅ Đã sắp xếp lại toàn bộ câu thoại theo mốc thời gian tăng dần.', 'ok');
    });

    quickTranslateBtn?.addEventListener('click', () => {
        if (!dubCues.length) return;
        let filled = 0;
        dubCues.forEach(c => {
            if (!c.text || !c.text.trim()) {
                c.text = c.roughViText || c.origText || '';
                filled++;
            }
        });
        syncAllViews(false);
        setElStatus(step3Status, filled ? `✅ Đã điền nhanh ${filled} câu từ bản dịch nháp.` : 'Tất cả các câu đều đã có lời thoại.', 'info');
    });

    quickBalanceTimeBtn?.addEventListener('click', () => {
        if (!dubCues.some(c => c.arrayBuffer)) {
            return setElStatus(step3Status, 'Hãy bấm "🎙️ 3. Tạo Giọng Lồng Tiếng Toàn Bộ" trước khi cân thời lượng.', 'info');
        }
        rebuildDubMasterWav();
        setElStatus(step3Status, '✅ Đã cân khớp thời lượng WAV & cảm xúc toàn bộ Timeline.', 'ok');
    });

    // ==================== RENDER STUDIO CUE CARDS (MATCHING REFERENCE SCREENSHOT) ====================
    function renderCueTable() {
        const allSpeakers = getAllSpeakerKeys();
        const filteredEntries = [];
        dubCues.forEach((c, idx) => {
            c.index = idx + 1;
            if (activeSpeakerFilter && (c.speaker || 'S1') !== activeSpeakerFilter) return;
            if (cueSearchQuery) {
                const hay = `${c.text || ''} ${c.origText || ''} ${c.roughViText || ''} ${getSpeakerDisplayName(c.speaker)}`.toLowerCase();
                if (!hay.includes(cueSearchQuery)) return;
            }
            filteredEntries.push({ c, idx });
        });

        if (cueCountLabel) cueCountLabel.textContent = String(dubCues.length);
        synthBtnCount.textContent = String(dubCues.length);
        srtSummaryBadge.textContent = `${dubCues.length} câu SRT`;
        srtSummaryBadge.className = 'srt-badge ' + (dubCues.length ? 'ok' : 'pending');
        updateStepTabBadges();

        cueTableBody.innerHTML = '';
        if (!dubCues.length) {
            if (paginationBar) paginationBar.style.display = 'none';
            cueTableBody.innerHTML = `
                <div style="text-align:center; color:var(--muted); padding:28px 16px; border:1px dashed var(--border); border-radius:12px;">
                    Chưa có phân đoạn lồng tiếng. Hãy quay lại <b>Bước 1</b> nạp Video &amp; nhận diện mốc thời gian (hoặc bấm <b>"+ Thêm câu"</b>).
                </div>`;
            return;
        }
        if (!filteredEntries.length) {
            if (paginationBar) paginationBar.style.display = 'none';
            cueTableBody.innerHTML = `
                <div style="text-align:center; color:var(--muted); padding:24px 16px; border:1px dashed var(--border); border-radius:12px;">
                    Không tìm thấy câu lời thoại nào khớp bộ lọc hiện tại.
                </div>`;
            return;
        }

        const totalPages = cuePageSize > 0 ? Math.max(1, Math.ceil(filteredEntries.length / cuePageSize)) : 1;
        if (cueCurrentPage > totalPages) cueCurrentPage = totalPages;
        const pageSlice = cuePageSize > 0
            ? filteredEntries.slice((cueCurrentPage - 1) * cuePageSize, cueCurrentPage * cuePageSize)
            : filteredEntries;

        if (paginationBar) {
            paginationBar.style.display = totalPages > 1 ? 'flex' : 'none';
            if (pageInfoText) pageInfoText.textContent = `Trang ${cueCurrentPage} / ${totalPages} (${filteredEntries.length} câu)`;
            if (pagePrevBtn) pagePrevBtn.disabled = cueCurrentPage <= 1;
            if (pageNextBtn) pageNextBtn.disabled = cueCurrentPage >= totalPages;
        }

        const maxDurMs = getMaxTimelineDurationMs();

        pageSlice.forEach(({ c, idx }) => {
            const slotSec = Math.max(0.15, (c.endMs - c.startMs) / 1000);
            const words = (c.text || '').trim() ? (c.text || '').trim().split(/\s+/).length : 0;
            const estSec = c.status === 'ready'
                ? (c.finalDurationSec || c.rawDurationSec || (words / 3.8))
                : Math.max(0.2, words / 3.8);
            const remainSec = slotSec - estSec;
            const speedPct = c.appliedSpeed && c.appliedSpeed > 1.02
                ? `+${Math.round((c.appliedSpeed - 1) * 100)}%`
                : `${Math.round(((c.userSpeed || 1) - 1) * 100)}%`;

            const card = document.createElement('div');
            card.className = 'dub-cue-card';
            card.dataset.cueIdx = String(idx);

            // Drag & Drop sắp xếp thẻ
            card.addEventListener('dragover', (e) => {
                if (draggedTableCueIdx < 0 || draggedTableCueIdx === idx) return;
                e.preventDefault();
                card.classList.add('dub-row-drop-target');
            });
            card.addEventListener('dragleave', () => card.classList.remove('dub-row-drop-target'));
            card.addEventListener('drop', (e) => {
                e.preventDefault();
                card.classList.remove('dub-row-drop-target');
                if (draggedTableCueIdx < 0 || draggedTableCueIdx === idx) return;
                DubTimeline.pushUndo();
                const [movedItem] = dubCues.splice(draggedTableCueIdx, 1);
                dubCues.splice(idx, 0, movedItem);
                draggedTableCueIdx = -1;
                syncAllViews(false);
            });

            // ---- ROW 1: HEADER (⠿ #idx + 00:15.13 → 00:21.09) ----
            const head = document.createElement('div');
            head.className = 'dub-card-head';

            const dragHandle = document.createElement('span');
            dragHandle.className = 'conv-drag-handle';
            dragHandle.textContent = '⠿';
            dragHandle.title = 'Giữ kéo để sắp xếp thứ tự thẻ';
            dragHandle.draggable = true;
            dragHandle.addEventListener('dragstart', (e) => {
                draggedTableCueIdx = idx;
                card.classList.add('dub-row-dragging');
                e.dataTransfer.effectAllowed = 'move';
            });
            dragHandle.addEventListener('dragend', () => {
                draggedTableCueIdx = -1;
                card.classList.remove('dub-row-dragging');
            });

            const idxSpan = document.createElement('span');
            idxSpan.className = 'dub-card-idx';
            idxSpan.textContent = `⛁ #${idx + 1}`;
            idxSpan.onclick = () => {
                DubTimeline.selectCue(idx);
                if (previewVideo && isFinite(previewVideo.duration)) previewVideo.currentTime = Math.min(previewVideo.duration, c.startMs / 1000);
            };

            const timePill = document.createElement('span');
            timePill.className = 'dub-card-timepill';
            timePill.textContent = `${formatMsMinSec(c.startMs)} → ${formatMsMinSec(c.endMs)}`;
            timePill.title = 'Bấm để tua Video & chọn khối này trên Timeline';
            timePill.onclick = () => {
                DubTimeline.selectCue(idx);
                if (previewVideo && isFinite(previewVideo.duration)) previewVideo.currentTime = Math.min(previewVideo.duration, c.startMs / 1000);
            };

            const stBadge = document.createElement('span');
            stBadge.style.marginLeft = 'auto';
            if (c.status === 'generating') stBadge.innerHTML = '<span class="srt-badge generating">⏳ Đang tạo giọng...</span>';
            else if (c.status === 'error') stBadge.innerHTML = '<span class="srt-badge warn">❌ Lỗi</span>';
            else if (c.status === 'ready') stBadge.innerHTML = `<span class="srt-badge ok">✓ Đã lồng ${(c.finalDurationSec || c.rawDurationSec || 0).toFixed(2)}s</span>`;

            head.append(dragHandle, idxSpan, timePill, stBadge);
            card.appendChild(head);

            // ---- ROW 2: ACTION TOOLBAR (CHẾ ĐỘ CHI TIẾT) ----
            if (cueViewMode === 'detail') {
                const actBar = document.createElement('div');
                actBar.className = 'dub-card-actions-bar';

                const makeActBtn = (label, title, onClick, disabled = false) => {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'dub-cact-btn';
                    b.textContent = label;
                    b.title = title;
                    b.disabled = disabled;
                    b.onclick = onClick;
                    return b;
                };

                actBar.append(
                    makeActBtn('▶ Phát nguồn', 'Nghe đoạn tiếng gốc của Video ở câu này', () => playOrigSlice(c.startMs, c.endMs)),
                    makeActBtn('🎧 Nghe giọng', 'Nghe giọng AI đã lồng câu này', () => {
                        if (c.url) { singleCueAudio.src = c.url; singleCueAudio.play().catch(() => {}); }
                    }, !c.url),
                    makeActBtn('↻ Tạo lại', 'Tạo lại giọng AI cho riêng câu này', async () => {
                        await synthesizeSingleDubCue(idx);
                        rebuildDubMasterWav();
                    }),
                    makeActBtn('⚡ Tự động', 'Đưa tốc độ riêng về 1.0x và tự khớp độ dài khe theo giọng đã tạo', () => {
                        DubTimeline.pushUndo();
                        c.userSpeed = 1.0;
                        if (c.rawDurationSec && c.rawDurationSec > 0.25) {
                            c.endMs = c.startMs + Math.round(c.rawDurationSec * 1000) + 120;
                        }
                        syncAllViews(true);
                    }),
                    makeActBtn('⤓ Gộp câu ↑', 'Gộp câu này lên câu phía trên', () => {
                        if (idx <= 0) return;
                        DubTimeline.pushUndo();
                        const prev = dubCues[idx - 1];
                        prev.endMs = Math.max(prev.endMs, c.endMs);
                        prev.origText = [prev.origText, c.origText].filter(Boolean).join(' ');
                        prev.roughViText = [prev.roughViText, c.roughViText].filter(Boolean).join(' ');
                        prev.text = [prev.text, c.text].filter(Boolean).join(' ');
                        prev.status = 'pending';
                        prev.arrayBuffer = null;
                        if (c.url) URL.revokeObjectURL(c.url);
                        dubCues.splice(idx, 1);
                        syncAllViews(true);
                    }, idx === 0),
                    makeActBtn('⤓ Gộp nhanh ↓', 'Gộp câu này với câu kế tiếp bên dưới', () => {
                        if (idx + 1 >= dubCues.length) return;
                        DubTimeline.pushUndo();
                        const nxt = dubCues[idx + 1];
                        c.endMs = Math.max(c.endMs, nxt.endMs);
                        c.origText = [c.origText, nxt.origText].filter(Boolean).join(' ');
                        c.roughViText = [c.roughViText, nxt.roughViText].filter(Boolean).join(' ');
                        c.text = [c.text, nxt.text].filter(Boolean).join(' ');
                        c.status = 'pending';
                        c.arrayBuffer = null;
                        if (nxt.url) URL.revokeObjectURL(nxt.url);
                        dubCues.splice(idx + 1, 1);
                        syncAllViews(true);
                    }, idx + 1 >= dubCues.length),
                    makeActBtn('❐ Nhân bản', 'Nhân đôi câu này ngay phía dưới', () => {
                        DubTimeline.pushUndo();
                        const dur = Math.max(400, c.endMs - c.startMs);
                        const clone = { ...c, startMs: c.endMs + 100, endMs: c.endMs + 100 + dur, status: 'pending', arrayBuffer: null, url: null };
                        dubCues.splice(idx + 1, 0, clone);
                        syncAllViews(false);
                    })
                );
                card.appendChild(actBar);
            }

            // ---- ROW 3: NHÂN VẬT · GIỌNG ĐỌC · TỐC ĐỘ · CẢM XÚC ----
            const ctrlRow = document.createElement('div');
            ctrlRow.className = 'dub-card-controls-row';

            const spkSelect = document.createElement('select');
            spkSelect.className = 'dub-ctrl-select';
            spkSelect.title = 'Chọn nhân vật nói câu này';
            allSpeakers.forEach(sk => {
                const opt = document.createElement('option');
                opt.value = sk;
                opt.textContent = `👤 ${getSpeakerShortTag(sk)}`;
                spkSelect.appendChild(opt);
            });
            const newOpt = document.createElement('option');
            newOpt.value = '__NEW__';
            newOpt.textContent = '+ Thêm vai mới...';
            spkSelect.appendChild(newOpt);
            spkSelect.value = c.speaker || 'S1';
            spkSelect.onchange = () => {
                if (spkSelect.value === '__NEW__') {
                    let n = allSpeakers.length + 1;
                    while (allSpeakers.includes(`S${n}`)) n++;
                    const code = `S${n}`;
                    const label = prompt(`Đặt tên cho nhân vật mới (${code}):`, `Nhân vật ${n}`);
                    if (label === null) { spkSelect.value = c.speaker || 'S1'; return; }
                    speakerRoles[code] = { displayName: label.trim(), voiceId: defaultVoiceSelect.value || '', style: '' };
                    c.speaker = code;
                } else {
                    c.speaker = spkSelect.value;
                }
                if (c.status === 'ready' && !c.voiceId) c.status = 'pending';
                renderCharacterFilterTable();
                renderCueTable();
                DubTimeline.render(false);
                markSavedBrief();
            };

            const effVoice = resolveVoiceForCue(c);
            const vBtn = document.createElement('button');
            vBtn.type = 'button';
            vBtn.className = 'dub-ctrl-voice-btn';
            vBtn.textContent = `🎙️ ${getVoiceDisplayLabel(effVoice)} ▾`;
            vBtn.title = c.voiceId ? 'Giọng riêng của câu này (Bấm để đổi)' : 'Giọng theo nhân vật (Bấm để đổi riêng câu này)';
            vBtn.onclick = () => {
                openVoicePicker({
                    currentVoiceId: effVoice,
                    onSelect: (vid) => {
                        c.voiceId = vid;
                        if (c.status === 'ready') c.status = 'pending';
                        renderCueTable();
                        DubTimeline.updateToolbarButtons();
                        markSavedBrief();
                    }
                });
            };

            const spdSel = document.createElement('select');
            spdSel.className = 'dub-ctrl-select';
            spdSel.innerHTML = `
                <option value="0.85">⏱ 0.85x</option>
                <option value="0.92">⏱ 0.92x</option>
                <option value="1">⏱ 1x</option>
                <option value="1.08">⏱ 1.08x</option>
                <option value="1.15">⏱ 1.15x</option>
                <option value="1.25">⏱ 1.25x</option>
                <option value="1.35">⏱ 1.35x</option>
            `;
            spdSel.value = String(c.userSpeed || 1);
            spdSel.onchange = () => {
                c.userSpeed = parseFloat(spdSel.value) || 1.0;
                if (dubCues.some(x => x.arrayBuffer)) rebuildDubMasterWav();
                markSavedBrief();
            };

            const stSel = document.createElement('select');
            stSel.className = 'dub-ctrl-select';
            stSel.innerHTML = `
                <option value="">😊 Mặc định</option>
                <option value="doc_truyen">📖 Kể chuyện</option>
                <option value="kich_tinh">🔥 Kịch tính</option>
                <option value="tu_nhien">🙂 Tự nhiên</option>
                <option value="buon_cham">😔 Trầm lắng</option>
                <option value="vui_ve">😄 Hào hứng</option>
                <option value="thi_tham">🤫 Thì thầm</option>
            `;
            stSel.value = c.style || '';
            stSel.onchange = () => {
                c.style = stSel.value;
                if (c.status === 'ready') c.status = 'pending';
                markSavedBrief();
            };

            ctrlRow.append(spkSelect, vBtn, spdSel, stSel);
            card.appendChild(ctrlRow);

            // ---- ROW 4: SỬA / GỐC EDITOR + INLINE TIMESTAMPS + ACTION ICONS ----
            const edGrid = document.createElement('div');
            edGrid.className = 'dub-card-editor-grid';

            const suaCol = document.createElement('div');
            suaCol.className = 'dub-sua-col';
            suaCol.innerHTML = `<span class="dub-sua-badge">SỬA</span><span class="dub-zh-label">GỐC</span>`;

            const linesCol = document.createElement('div');
            linesCol.className = 'dub-card-lines-col';

            // Line 1: Vietnamese Dubbing Text + Icon buttons
            const viRow = document.createElement('div');
            viRow.className = 'dub-line-row';

            const viInput = document.createElement('input');
            viInput.type = 'text';
            viInput.className = 'dub-vi-input dub-line-input';
            viInput.dataset.idx = String(idx);
            viInput.value = c.text || '';
            viInput.placeholder = 'Nhập lời lồng tiếng Tiếng Việt...';
            viInput.addEventListener('focus', () => { lastFocusedInput = viInput; });
            viInput.addEventListener('input', () => {
                c.text = viInput.value;
                if (c.status === 'ready') c.status = 'pending';
                rewrittenSrtBox.value = buildDubSrtText();
                DubTimeline.render(false);
            });
            viInput.addEventListener('change', () => { markSavedBrief(); renderCueTable(); });

            const greenPlayBtn = document.createElement('button');
            greenPlayBtn.type = 'button';
            greenPlayBtn.className = 'dub-icon-sq-btn play-green';
            greenPlayBtn.textContent = c.url ? '🔊' : '▶';
            greenPlayBtn.title = c.url ? 'Nghe giọng lồng câu này' : 'Tạo giọng & nghe ngay câu này';
            greenPlayBtn.onclick = async () => {
                if (c.url) {
                    singleCueAudio.src = c.url;
                    singleCueAudio.play().catch(() => {});
                } else {
                    await synthesizeSingleDubCue(idx);
                    rebuildDubMasterWav();
                    if (dubCues[idx]?.url) {
                        singleCueAudio.src = dubCues[idx].url;
                        singleCueAudio.play().catch(() => {});
                    }
                }
            };

            const sqRegen = document.createElement('button');
            sqRegen.type = 'button';
            sqRegen.className = 'dub-icon-sq-btn';
            sqRegen.textContent = '↻';
            sqRegen.title = 'Tạo lại giọng câu này';
            sqRegen.onclick = async () => {
                await synthesizeSingleDubCue(idx);
                rebuildDubMasterWav();
            };

            const sqSplit = document.createElement('button');
            sqSplit.type = 'button';
            sqSplit.className = 'dub-icon-sq-btn';
            sqSplit.textContent = '✂';
            sqSplit.title = 'Cắt đôi câu này';
            sqSplit.onclick = () => {
                if (c.endMs - c.startMs < 350) return;
                DubTimeline.pushUndo();
                const midMs = Math.round((c.startMs + c.endMs) / 2);
                const w = (c.text || '').trim().split(/\s+/);
                const m = Math.max(1, Math.floor(w.length / 2));
                const second = { ...c, startMs: midMs, endMs: c.endMs, text: w.slice(m).join(' ') || c.text, status: 'pending', arrayBuffer: null, url: null };
                c.endMs = midMs;
                c.text = w.slice(0, m).join(' ') || c.text;
                c.status = 'pending';
                c.arrayBuffer = null;
                dubCues.splice(idx + 1, 0, second);
                syncAllViews(true);
            };

            const sqDup = document.createElement('button');
            sqDup.type = 'button';
            sqDup.className = 'dub-icon-sq-btn';
            sqDup.textContent = '❐';
            sqDup.title = 'Nhân bản câu này';
            sqDup.onclick = () => {
                DubTimeline.pushUndo();
                const dur = Math.max(400, c.endMs - c.startMs);
                dubCues.splice(idx + 1, 0, { ...c, startMs: c.endMs + 100, endMs: c.endMs + 100 + dur, status: 'pending', arrayBuffer: null, url: null });
                syncAllViews(false);
            };

            const sqDel = document.createElement('button');
            sqDel.type = 'button';
            sqDel.className = 'dub-icon-sq-btn';
            sqDel.style.color = '#fca5a5';
            sqDel.textContent = '🗑';
            sqDel.title = 'Xoá câu này';
            sqDel.onclick = () => {
                DubTimeline.pushUndo();
                if (c.url) URL.revokeObjectURL(c.url);
                dubCues.splice(idx, 1);
                syncAllViews(true);
            };

            viRow.append(viInput, greenPlayBtn, sqRegen, sqSplit, sqDup, sqDel);

            // Line 2: Original text + Start -> End + Duration + % + Snap Video + Insert (+)
            const origRow = document.createElement('div');
            origRow.className = 'dub-line-row';

            const origIn = document.createElement('input');
            origIn.type = 'text';
            origIn.className = 'dub-orig-input';
            origIn.value = c.origText || '';
            origIn.placeholder = 'Lời gốc Video (Trung / Anh / Nhật...)';
            origIn.addEventListener('change', () => { c.origText = origIn.value; markSavedBrief(); });

            const sIn = document.createElement('input');
            sIn.type = 'text';
            sIn.className = 'srt-time-input';
            sIn.value = formatMsMinSec(c.startMs);
            sIn.title = 'Mốc bắt đầu';

            const arrSpan = document.createElement('span');
            arrSpan.textContent = '→';
            arrSpan.style.cssText = 'color:var(--muted); font-size:0.75rem;';

            const eIn = document.createElement('input');
            eIn.type = 'text';
            eIn.className = 'srt-time-input';
            eIn.value = formatMsMinSec(c.endMs);
            eIn.title = 'Mốc kết thúc';

            const onTimeEdit = () => {
                const ns = parseFlexibleTimeToMs(sIn.value);
                const ne = parseFlexibleTimeToMs(eIn.value);
                if (ns === null || ne === null) {
                    sIn.value = formatMsMinSec(c.startMs);
                    eIn.value = formatMsMinSec(c.endMs);
                    return;
                }
                DubTimeline.pushUndo();
                c.startMs = ns;
                c.endMs = Math.max(ns + 150, ne);
                syncAllViews(true);
                markSavedBrief();
            };
            sIn.addEventListener('change', onTimeEdit);
            eIn.addEventListener('change', onTimeEdit);

            const durPill = document.createElement('span');
            durPill.className = 'dub-dur-pill' + (remainSec < -0.25 ? ' warn' : '');
            durPill.textContent = `${slotSec.toFixed(1)}s`;

            const pctPill = document.createElement('span');
            pctPill.className = 'dub-pct-pill';
            pctPill.textContent = speedPct;
            pctPill.title = 'Tỷ lệ co/giãn tốc độ đọc';

            const snapBtn = document.createElement('button');
            snapBtn.type = 'button';
            snapBtn.className = 'dub-icon-sq-btn';
            snapBtn.textContent = '📍';
            snapBtn.title = 'Đặt câu lồng tiếng này vào đúng vị trí Video đang dừng';
            snapBtn.onclick = () => {
                DubTimeline.pushUndo();
                const dur = Math.max(200, c.endMs - c.startMs);
                const curMs = (previewVideo && isFinite(previewVideo.currentTime))
                    ? Math.round(previewVideo.currentTime * 1000)
                    : Math.round(DubTimeline.getPlayheadSec() * 1000);
                c.startMs = Math.max(0, curMs);
                c.endMs = c.startMs + dur;
                syncAllViews(true);
            };

            const insertAfterBtn = document.createElement('button');
            insertAfterBtn.type = 'button';
            insertAfterBtn.className = 'dub-icon-sq-btn';
            insertAfterBtn.textContent = '+';
            insertAfterBtn.title = 'Chèn thêm câu mới ngay sau câu này';
            insertAfterBtn.onclick = () => {
                DubTimeline.pushUndo();
                dubCues.splice(idx + 1, 0, {
                    index: idx + 2,
                    startMs: c.endMs + 100,
                    endMs: c.endMs + 2300,
                    trackRow: null,
                    speaker: c.speaker || 'S1',
                    origText: '',
                    roughViText: '',
                    text: 'Lời thoại mới...',
                    voiceId: '',
                    style: '',
                    userSpeed: 1.0,
                    status: 'pending',
                    arrayBuffer: null,
                    url: null,
                    rawDurationSec: null,
                    finalDurationSec: null,
                    appliedSpeed: 1.0,
                    overflowed: false
                });
                syncAllViews(false);
            };

            origRow.append(origIn, sIn, arrSpan, eIn, durPill, pctPill, snapBtn, insertAfterBtn);
            linesCol.append(viRow, origRow);
            edGrid.append(suaCol, linesCol);
            card.appendChild(edGrid);

            // ---- ROW 5: THANH KÉO VỊ TRÍ LỒNG TIẾNG TỰ DO & TRẠNG THÁI ƯỚC TÍNH ----
            const foot = document.createElement('div');
            foot.className = 'dub-card-footer-bar';

            const sliderWrap = document.createElement('div');
            sliderWrap.className = 'dub-card-fill-track';

            const posSlider = document.createElement('input');
            posSlider.type = 'range';
            posSlider.className = 'dub-pos-slider';
            posSlider.min = '0';
            posSlider.max = String(Math.max(maxDurMs, c.endMs + 2000));
            posSlider.step = '20';
            posSlider.value = String(c.startMs);
            posSlider.title = 'Kéo trái/phải để đặt câu lồng tiếng này vào bất kỳ vị trí nào trên Video';

            let sliderUndoDone = false;
            posSlider.addEventListener('mousedown', () => { sliderUndoDone = false; });
            posSlider.addEventListener('input', () => {
                if (!sliderUndoDone) { DubTimeline.pushUndo(); sliderUndoDone = true; }
                const dur = Math.max(150, c.endMs - c.startMs);
                const ns = Math.max(0, parseInt(posSlider.value, 10) || 0);
                c.startMs = ns;
                c.endMs = ns + dur;
                sIn.value = formatMsMinSec(c.startMs);
                eIn.value = formatMsMinSec(c.endMs);
                timePill.textContent = `${formatMsMinSec(c.startMs)} → ${formatMsMinSec(c.endMs)}`;
                DubTimeline.moveBlockLive(idx, c.startMs, c.endMs);
                if (previewVideo && isFinite(previewVideo.duration) && previewVideo.paused) {
                    try { previewVideo.currentTime = Math.min(previewVideo.duration, c.startMs / 1000); } catch (_) {}
                }
            });
            posSlider.addEventListener('change', () => { syncAllViews(true); markSavedBrief(); });
            sliderWrap.appendChild(posSlider);

            const estSpan = document.createElement('span');
            estSpan.className = 'dub-card-est-text';
            if (remainSec >= 0) {
                estSpan.innerHTML = `<span style="color:#94a3b8;">Còn dư</span> · Ước tính <b>${estSec.toFixed(1)}s / ${slotSec.toFixed(1)}s</b> <span style="color:#4ade80;">(+${remainSec.toFixed(1)}s)</span>`;
            } else {
                estSpan.innerHTML = `<span style="color:#fca5a5;">Vượt khe</span> · Ước tính <b>${estSec.toFixed(1)}s / ${slotSec.toFixed(1)}s</b> <span style="color:#fca5a5;">(${remainSec.toFixed(1)}s)</span>`;
            }

            foot.append(sliderWrap, estSpan);
            card.appendChild(foot);

            cueTableBody.appendChild(card);
        });
    }

    function syncAllViews(rebuildWav = false) {
        rewrittenSrtBox.value = buildDubSrtText();
        renderCharacterFilterTable();
        renderCueTable();
        if (rebuildWav && dubCues.some(c => c.arrayBuffer)) {
            rebuildDubMasterWav();
        } else {
            DubTimeline.render(true);
        }
        if (!isSwitchingBatchItem) renderBatchUi();
    }

    copyOrigToDubBtn.addEventListener('click', () => {
        dubCues.forEach(c => {
            if (!c.text || !c.text.trim()) c.text = c.roughViText || c.origText || '';
        });
        syncAllViews(false);
    });

    addCueRowBtn.addEventListener('click', () => {
        DubTimeline.pushUndo();
        const lastEnd = dubCues.length ? Math.max(...dubCues.map(c => c.endMs)) : 0;
        const startMs = dubCues.length ? lastEnd + 250 : 0;
        const spk = activeSpeakerFilter || 'S1';
        dubCues.push({
            index: dubCues.length + 1,
            startMs,
            endMs: startMs + 2600,
            trackRow: null,
            speaker: spk,
            origText: '',
            roughViText: '',
            text: 'Lời thoại mới...',
            voiceId: '',
            style: '',
            userSpeed: 1.0,
            status: 'pending',
            arrayBuffer: null,
            url: null,
            rawDurationSec: null,
            finalDurationSec: null,
            appliedSpeed: 1.0,
            overflowed: false
        });
        autoAssignSpeakerVoices();
        syncAllViews(false);
    });

    // ==================== SYNTHESIZE CUES & BUILD FREE-POSITION MASTER WAV ====================
    async function synthesizeSingleDubCue(idx, signal = undefined, targetItem = null) {
        const item = targetItem || ((activeBatchIndex >= 0 && batchItems[activeBatchIndex]) ? batchItems[activeBatchIndex] : null);
        const cuesArr = item ? item.cues : dubCues;
        const c = cuesArr[idx];
        if (!c || !(c.text || '').trim()) return;
        const rolesMap = item ? (item.speakerRoles || {}) : speakerRoles;
        const defVoice = (item && item.defaultVoiceId) ? item.defaultVoiceId : (defaultVoiceSelect.value || (getAllVoices()[0]?.id || ''));
        const defStyle = (item && item.defaultStyle) ? item.defaultStyle : (defaultStyleSelect.value || 'doc_truyen');
        const voice = c.voiceId || rolesMap[c.speaker || 'S1']?.voiceId || defVoice;
        if (!voice) {
            if (isBatchItemActive(item)) setElStatus(step3Status, 'Vui lòng chọn Giọng lồng mặc định trước.', 'error');
            return;
        }
        const style = c.style || rolesMap[c.speaker || 'S1']?.style || defStyle;
        c.status = 'generating';
        if (isBatchItemActive(item)) {
            renderCharacterFilterTable();
            renderCueTable();
        }

        try {
            const dubEngine = defaultEngineSelect?.value || 'vieoffine';
            const { arrayBuffer } = await fetchTtsWithCache(c.text.trim(), voice, getTemperature(), signal, style, dubEngine);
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
            if (isBatchItemActive(item)) setElStatus(step3Status, `Lỗi tạo giọng câu #${idx + 1}: ${err.message}`, 'error');
        }
        if (isBatchItemActive(item)) {
            renderCharacterFilterTable();
            renderCueTable();
        }
    }

    function rebuildDubMasterWav() {
        const ready = dubCues
            .filter(c => c.arrayBuffer && c.arrayBuffer.byteLength > 44)
            .slice()
            .sort((a, b) => a.startMs - b.startMs);

        if (!ready.length) {
            dubMasterWavBuffer = null;
            DubTimeline.render(true);
            return null;
        }

        const syncMode = syncModeSelect.value || 'fit_slot';
        const maxSpeed = Math.max(1.0, Math.min(2.5, parseFloat(maxSpeedSelect.value || '1.45')));
        const offsetMs = parseInt(globalOffsetMs.value || '0', 10) || 0;

        const placements = [];
        let cursorSample = 0;
        let maxEndSample = 0;
        let fittedCount = 0;

        for (let i = 0; i < ready.length; i++) {
            const c = ready[i];
            const parsed = parseWavToFloat32Mono(c.arrayBuffer);
            let pcm = resampleFloat32(parsed.samples, parsed.sampleRate, SAMPLE_RATE);

            const uSpd = c.userSpeed || 1.0;
            if (Math.abs(uSpd - 1.0) > 0.02) {
                pcm = timeScaleWsola(pcm, uSpd, SAMPLE_RATE);
            }
            const rawSec = pcm.length / SAMPLE_RATE;

            const startMsAdj = Math.max(0, (c.startMs || 0) + offsetMs);
            const endMsAdj = Math.max(startMsAdj + 150, (c.endMs || (startMsAdj + 2000)) + offsetMs);
            const slotSec = Math.max(0.2, (endMsAdj - startMsAdj) / 1000);

            let fitSpd = 1.0;
            if (syncMode === 'fit_slot' && rawSec > slotSec + 0.08) {
                fitSpd = Math.min(maxSpeed, rawSec / slotSec);
                if (fitSpd > 1.02) {
                    pcm = timeScaleWsola(pcm, fitSpd, SAMPLE_RATE);
                    fittedCount++;
                }
            }

            // Đặt chính xác tại mốc startMsAdj mà người dùng đã kéo thả!
            // Chỉ khi chọn rõ chế độ 'push_next' mới tự đẩy lùi câu sau.
            let startSample = Math.round((startMsAdj / 1000) * SAMPLE_RATE);
            if (syncMode === 'push_next' && startSample < cursorSample) {
                startSample = cursorSample;
            }

            const endSample = startSample + pcm.length;
            const slotEndSample = Math.round((endMsAdj / 1000) * SAMPLE_RATE);
            c.rawDurationSec = rawSec;
            c.finalDurationSec = pcm.length / SAMPLE_RATE;
            c.appliedSpeed = uSpd * fitSpd;
            c.overflowed = endSample > slotEndSample + Math.round(0.18 * SAMPLE_RATE);

            placements.push({ pcm, startSample });
            cursorSample = Math.max(cursorSample, endSample + Math.round(0.03 * SAMPLE_RATE));
            if (endSample > maxEndSample) maxEndSample = endSample;
            if (slotEndSample > maxEndSample) maxEndSample = slotEndSample;
        }

        const outFloat = new Float32Array(maxEndSample);
        for (const p of placements) {
            for (let s = 0; s < p.pcm.length; s++) {
                const idx = p.startSample + s;
                if (idx < maxEndSample) {
                    outFloat[idx] = Math.max(-1, Math.min(1, outFloat[idx] + p.pcm[s]));
                }
            }
        }

        dubMasterWavBuffer = encodeMonoWav16(outFloat, SAMPLE_RATE);
        if (dubMasterUrl) URL.revokeObjectURL(dubMasterUrl);
        dubMasterUrl = URL.createObjectURL(new Blob([dubMasterWavBuffer], { type: 'audio/wav' }));
        masterAudio.src = dubMasterUrl;

        const sizeMB = (dubMasterWavBuffer.byteLength / (1024 * 1024)).toFixed(2);
        masterInfo.textContent =
            `✓ Đã ghép ${ready.length}/${dubCues.length} câu đúng vị trí kéo thả · ${formatMsShort((maxEndSample / SAMPLE_RATE) * 1000)} · 48kHz (${sizeMB} MB)`
            + (fittedCount ? ` · Co khớp ${fittedCount} câu` : '');

        renderCharacterFilterTable();
        renderCueTable();
        DubTimeline.render(true);
        setWorkflowStep(3);
        return dubMasterWavBuffer;
    }

    async function synthAllForCurrentItem(signal, silent = false, targetItem = null) {
        const curItem = targetItem || ((activeBatchIndex >= 0 && batchItems[activeBatchIndex]) ? batchItems[activeBatchIndex] : null);
        const cuesArr = curItem ? curItem.cues : dubCues;
        if (!cuesArr.length) return 0;
        if (curItem) {
            curItem.ttsStatus = 'running';
            renderBatchUi();
        }
        let done = 0;
        for (let i = 0; i < cuesArr.length; i++) {
            if (signal && signal.aborted) break;
            if (!silent && isBatchItemActive(curItem)) {
                setElStatus(step3Status, `🎙️ Đang tổng hợp giọng lồng câu ${i + 1}/${cuesArr.length} ([${getSpeakerShortTag(cuesArr[i].speaker || 'S1')}])...`, 'info');
                synthProgressFill.style.width = `${Math.round(((i + 1) / cuesArr.length) * 100)}%`;
            }
            await synthesizeSingleDubCue(i, signal, curItem);
            if (cuesArr[i].status === 'ready') done++;
        }
        if (done > 0) {
            if (!isBatchItemActive(curItem) && curItem) {
                const idxInBatch = batchItems.findIndex(it => it.id === curItem.id);
                if (idxInBatch >= 0) loadBatchItemIntoWorkspace(idxInBatch);
            }
            rebuildDubMasterWav();
            if (curItem) {
                curItem.ttsStatus = 'done';
                saveActiveProjectToBatchItem();
            }
        }
        renderBatchUi();
        return done;
    }

    synthAllBtn.addEventListener('click', async () => {
        if (!dubCues.length) return setElStatus(step3Status, 'Chưa có câu thoại nào trên Timeline.', 'error');
        if (!defaultVoiceSelect.value && !getAllVoices().length) {
            return setElStatus(step3Status, 'Chưa tải được danh sách giọng đọc.', 'error');
        }

        if (synthAbortCtrl) synthAbortCtrl.abort();
        synthAbortCtrl = new AbortController();
        synthAllBtn.disabled = true;
        if (batchSynthAllBtn) batchSynthAllBtn.disabled = true;
        stopSynthBtn.style.display = 'inline-flex';
        synthProgressWrap.classList.add('visible');
        synthProgressFill.style.width = '0%';

        let done = 0;
        try {
            done = await synthAllForCurrentItem(synthAbortCtrl.signal, false);
            if (done > 0) {
                setElStatus(step3Status, `✅ Hoàn tất tổng hợp ${done}/${dubCues.length} câu! Bạn có thể kéo thả khối hoặc thanh trượt để chỉnh vị trí phát tuỳ ý.`, 'ok');
                refreshCacheStats();
            }
        } catch (err) {
            if (err.name === 'AbortError') {
                if (dubCues.some(c => c.arrayBuffer)) rebuildDubMasterWav();
                setElStatus(step3Status, `Đã dừng tổng hợp giọng.`, 'info');
            }
        } finally {
            synthAllBtn.disabled = false;
            if (batchSynthAllBtn) batchSynthAllBtn.disabled = false;
            stopSynthBtn.style.display = 'none';
        }
    });

    batchSynthAllBtn?.addEventListener('click', async () => {
        const indices = [];
        batchItems.forEach((it, idx) => {
            if (it.cues && it.cues.length > 0) indices.push(idx);
        });
        if (!indices.length) return setElStatus(step3Status, 'Chưa có video nào có câu thoại để tạo giọng.', 'error');
        if (!defaultVoiceSelect.value && !getAllVoices().length) {
            return setElStatus(step3Status, 'Chưa tải được danh sách giọng đọc.', 'error');
        }

        if (synthAbortCtrl) synthAbortCtrl.abort();
        synthAbortCtrl = new AbortController();
        synthAllBtn.disabled = true;
        batchSynthAllBtn.disabled = true;
        stopSynthBtn.style.display = 'inline-flex';
        synthProgressWrap.classList.add('visible');
        synthProgressFill.style.width = '0%';

        let okVideos = 0;
        try {
            for (let k = 0; k < indices.length; k++) {
                if (synthAbortCtrl.signal.aborted) break;
                const idx = indices[k];
                const it = batchItems[idx];
                loadBatchItemIntoWorkspace(idx);
                setElStatus(step3Status, `🎙️ [Hàng loạt ${k + 1}/${indices.length}] Đang tạo giọng lồng "${it.file?.name || it.baseName}" (${dubCues.length} câu)...`, 'info');
                const done = await synthAllForCurrentItem(synthAbortCtrl.signal, true);
                if (done > 0) okVideos++;
                synthProgressFill.style.width = `${Math.round(((k + 1) / indices.length) * 100)}%`;
            }
            if (indices.length > 0) loadBatchItemIntoWorkspace(indices[0]);
            setElStatus(step3Status, `✅ Hoàn tất tạo giọng hàng loạt cho ${okVideos}/${indices.length} video! Sang Bước 4 để xuất hàng loạt.`, 'ok');
            refreshCacheStats();
        } catch (err) {
            if (err.name === 'AbortError') {
                setElStatus(step3Status, 'Đã dừng tạo giọng hàng loạt.', 'info');
            }
        } finally {
            synthAllBtn.disabled = false;
            batchSynthAllBtn.disabled = false;
            stopSynthBtn.style.display = 'none';
        }
    });

    stopSynthBtn.addEventListener('click', () => { if (synthAbortCtrl) synthAbortCtrl.abort(); });
    rebuildMasterBtn.addEventListener('click', () => {
        if (!rebuildDubMasterWav()) return setElStatus(step3Status, 'Chưa có câu nào được tổng hợp giọng.', 'error');
        setElStatus(step3Status, '✅ Đã ghép lại Timeline WAV theo đúng vị trí hiện tại.', 'ok');
    });
    [syncModeSelect, maxSpeedSelect, globalOffsetMs].forEach(el => {
        el.addEventListener('change', () => {
            if (dubCues.some(c => c.arrayBuffer)) rebuildDubMasterWav();
        });
    });

    // ==================== REALTIME 3-CHANNEL PREVIEW MIXER SYNC ====================
    origVolRange.addEventListener('input', () => {
        const v = parseFloat(origVolRange.value);
        origVolVal.textContent = `${Math.round(v * 100)}%`;
        if (dubSeparateOrigAudioUrl) {
            previewVideo.volume = 0;
            origSeparateAudio.volume = v;
        } else {
            previewVideo.volume = v;
        }
    });
    bgmVolRange.addEventListener('input', () => {
        const v = parseFloat(bgmVolRange.value);
        bgmVolVal.textContent = `${Math.round(v * 100)}%`;
        bgmAudio.volume = Math.min(1, v);
    });
    voiceVolRange.addEventListener('input', () => {
        const v = parseFloat(voiceVolRange.value);
        voiceVolVal.textContent = `${Math.round(v * 100)}%`;
        masterAudio.volume = Math.min(1, v);
    });

    let playheadRafId = 0;
    function startPlayheadSyncLoop() {
        if (playheadRafId) return;
        const tick = () => {
            const vidPlaying = previewVideo && !previewVideo.paused && !previewVideo.ended;
            const masPlaying = masterAudio && !masterAudio.paused && !masterAudio.ended;
            if (vidPlaying) {
                DubTimeline.updatePlayhead(previewVideo.currentTime, true);
                playheadRafId = requestAnimationFrame(tick);
                return;
            }
            if (masPlaying) {
                const t = masterAudio.currentTime;
                DubTimeline.updatePlayhead(t, true);
                if (previewVideo && isFinite(previewVideo.duration) && Math.abs(previewVideo.currentTime - t) > 0.25) {
                    try { previewVideo.currentTime = Math.min(previewVideo.duration, t); } catch (_) {}
                }
                playheadRafId = requestAnimationFrame(tick);
                return;
            }
            playheadRafId = 0;
        };
        playheadRafId = requestAnimationFrame(tick);
    }

    previewVideo.addEventListener('play', () => {
        const t = previewVideo.currentTime;
        const ov = parseFloat(origVolRange.value);
        if (dubSeparateOrigAudioUrl) {
            previewVideo.volume = 0;
            if (ov > 0.005) {
                origSeparateAudio.currentTime = t;
                origSeparateAudio.volume = ov;
                origSeparateAudio.play().catch(() => {});
            }
        } else {
            previewVideo.volume = ov;
        }
        if (masterAudio.src) {
            masterAudio.currentTime = t;
            masterAudio.volume = Math.min(1, parseFloat(voiceVolRange.value));
            masterAudio.play().catch(() => {});
        }
        if (bgmAudio.src && parseFloat(bgmVolRange.value) > 0.01) {
            bgmAudio.currentTime = t;
            bgmAudio.volume = Math.min(1, parseFloat(bgmVolRange.value));
            bgmAudio.play().catch(() => {});
        }
        startPlayheadSyncLoop();
    });
    previewVideo.addEventListener('pause', () => {
        if (!masterAudio.paused) masterAudio.pause();
        if (!bgmAudio.paused) bgmAudio.pause();
        if (!origSeparateAudio.paused) origSeparateAudio.pause();
    });
    previewVideo.addEventListener('seeked', () => {
        const t = previewVideo.currentTime;
        if (masterAudio.src && masterAudio.paused) masterAudio.currentTime = t;
        if (bgmAudio.src && bgmAudio.paused) bgmAudio.currentTime = t;
        if (dubSeparateOrigAudioUrl && origSeparateAudio.paused) origSeparateAudio.currentTime = t;
        DubTimeline.updatePlayhead(t, false);
    });
    previewVideo.addEventListener('timeupdate', () => {
        DubTimeline.updatePlayhead(previewVideo.currentTime, true);
    });

    masterAudio.addEventListener('play', () => {
        if (previewVideo.paused) {
            const t = masterAudio.currentTime;
            if (bgmAudio.src && parseFloat(bgmVolRange.value) > 0.01 && bgmAudio.paused) {
                bgmAudio.currentTime = t;
                bgmAudio.volume = Math.min(1, parseFloat(bgmVolRange.value));
                bgmAudio.play().catch(() => {});
            }
            startPlayheadSyncLoop();
        }
    });
    masterAudio.addEventListener('pause', () => {
        if (previewVideo.paused && !bgmAudio.paused) bgmAudio.pause();
    });
    masterAudio.addEventListener('seeked', () => {
        if (previewVideo.paused) {
            const t = masterAudio.currentTime;
            if (previewVideo && isFinite(previewVideo.duration)) {
                try { previewVideo.currentTime = Math.min(previewVideo.duration, t); } catch (_) {}
            }
            if (bgmAudio.src) bgmAudio.currentTime = t;
            DubTimeline.updatePlayhead(t, false);
        }
    });
    masterAudio.addEventListener('timeupdate', () => {
        if (previewVideo.paused) {
            DubTimeline.updatePlayhead(masterAudio.currentTime, true);
        }
    });

    // ==================== STEP 4: EXPORT SRT, WAV & FULL DUBBED VIDEO ====================
    exportSrtFinalBtn.addEventListener('click', () => {
        if (!dubCues.length) return setElStatus(exportStatus, 'Chưa có nội dung .SRT để xuất.', 'error');
        const srt = buildDubSrtText();
        triggerBlobDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), `${dubBaseName}_${selectedStyleKey}.srt`);
        setElStatus(exportStatus, '✅ Đã tải xuống file .SRT lồng tiếng!', 'ok');
    });

    exportWavMasterBtn.addEventListener('click', () => {
        if (!dubMasterWavBuffer) rebuildDubMasterWav();
        if (!dubMasterWavBuffer) return setElStatus(exportStatus, 'Hãy bấm "🎙️ 3. Tạo Giọng Lồng Tiếng Toàn Bộ" trước.', 'error');
        triggerDownload(dubMasterWavBuffer, `${dubBaseName}_dubbed_48k.wav`);
        setElStatus(exportStatus, '✅ Đã tải xuống file âm thanh lồng tiếng WAV 48 kHz!', 'ok');
    });

    redownloadVideoBtn.addEventListener('click', () => {
        if (!exportedVideoUrl || !exportedVideoFilename) return;
        const a = document.createElement('a');
        a.href = exportedVideoUrl;
        a.download = exportedVideoFilename;
        a.click();
    });

    cancelExportVideoBtn.addEventListener('click', () => {
        if (exportCancelFn) exportCancelFn();
    });

    function drawSubtitleOnCanvas(ctx, w, h, sec) {
        const mode = subDisplayMode.value;
        if (mode === 'off') return;
        const offset = parseInt(globalOffsetMs.value || '0', 10) || 0;
        const ms = sec * 1000;
        const active = dubCues.filter(c => ms >= (c.startMs + offset) && ms <= (c.endMs + offset));
        if (!active.length) return;

        const mainText = active.map(c => c.text).filter(Boolean).join(' ');
        if (!mainText) return;

        const fontSize = Math.max(18, Math.round(h * 0.044));
        ctx.save();
        ctx.font = `700 ${fontSize}px "Segoe UI", Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';

        const maxW = w * 0.88;
        const words = mainText.split(/\s+/);
        const lines = [];
        let cur = '';
        for (const word of words) {
            const test = cur ? `${cur} ${word}` : word;
            if (ctx.measureText(test).width > maxW && cur) {
                lines.push(cur);
                cur = word;
            } else {
                cur = test;
            }
        }
        if (cur) lines.push(cur);

        const lineH = Math.round(fontSize * 1.32);
        const bottomPad = Math.round(h * 0.065);
        const boxW = Math.min(w * 0.92, Math.max(...lines.map(l => ctx.measureText(l).width)) + 28);
        const boxH = lines.length * lineH + 14;
        const boxX = (w - boxW) / 2;
        const boxY = h - bottomPad - boxH + 6;

        ctx.fillStyle = 'rgba(6, 11, 16, 0.72)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(boxX, boxY, boxW, boxH, 8);
        else ctx.rect(boxX, boxY, boxW, boxH);
        ctx.fill();

        ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.14));
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
        ctx.fillStyle = '#fff8dc';

        lines.forEach((line, idx) => {
            const y = h - bottomPad - (lines.length - 1 - idx) * lineH;
            ctx.strokeText(line, w / 2, y);
            ctx.fillText(line, w / 2, y);
        });
        ctx.restore();
    }

    async function exportVideoForCurrentItem(autoDownload = true, prefixLabel = '') {
        if (!dubVideoFile || !dubVideoUrl) {
            setElStatus(exportStatus, 'Vui lòng nạp Video ở Bước 1 trước khi xuất.', 'error');
            return false;
        }
        if (!dubMasterWavBuffer) rebuildDubMasterWav();
        if (!dubMasterWavBuffer) {
            setElStatus(exportStatus, 'Chưa có giọng lồng tiếng. Hãy bấm "🎙️ 3. Tạo Giọng Lồng Tiếng Toàn Bộ" ở Bước 3 trước.', 'error');
            return false;
        }

        const curItem = (activeBatchIndex >= 0 && batchItems[activeBatchIndex]) ? batchItems[activeBatchIndex] : null;
        if (curItem) {
            curItem.exportStatus = 'running';
            renderBatchUi();
        }

        const origVol = parseFloat(origVolRange.value);
        const bgmVol = parseFloat(bgmVolRange.value);
        const dubVol = parseFloat(voiceVolRange.value);
        const burnSubs = burnSubCb.checked;

        let cancelled = false;
        exportProgressWrap.classList.add('visible');
        exportProgressFill.style.width = '0%';
        setElStatus(exportStatus, `${prefixLabel}⏳ Đang khởi tạo bộ trộn 3 kênh âm thanh & luồng Video "${dubVideoFile.name}"...`, 'info');

        let audioCtx = null;
        let offVideo = null;
        let recorder = null;
        let dubSource = null;
        let bgmSource = null;
        let origSeparateSource = null;
        let renderTimer = null;

        try {
            offVideo = document.createElement('video');
            offVideo.src = dubVideoUrl;
            offVideo.playsInline = true;
            offVideo.preload = 'auto';
            offVideo.muted = (origVol <= 0.001 || Boolean(dubSeparateOrigAudioBlob));
            offVideo.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:16px;height:16px;opacity:0.01;pointer-events:none;';
            document.body.appendChild(offVideo);

            await new Promise((resolve, reject) => {
                offVideo.onloadedmetadata = resolve;
                offVideo.onerror = () => reject(new Error('Trình duyệt không giải mã được định dạng video này.'));
            });

            const duration = offVideo.duration || 1;
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            audioCtx = new AudioCtx({ sampleRate: SAMPLE_RATE });
            const dest = audioCtx.createMediaStreamDestination();

            const dubBuf = await audioCtx.decodeAudioData(dubMasterWavBuffer.slice(0));
            dubSource = audioCtx.createBufferSource();
            dubSource.buffer = dubBuf;
            const dubGain = audioCtx.createGain();
            dubGain.gain.value = dubVol;
            dubSource.connect(dubGain);
            dubGain.connect(dest);

            if (dubBgmBuffer && bgmVol > 0.005) {
                const bgmBuf = await audioCtx.decodeAudioData(dubBgmBuffer.slice(0));
                bgmSource = audioCtx.createBufferSource();
                bgmSource.buffer = bgmBuf;
                const bgmGain = audioCtx.createGain();
                bgmGain.gain.value = bgmVol;
                bgmSource.connect(bgmGain);
                bgmGain.connect(dest);
            }

            if (origVol > 0.001) {
                if (dubSeparateOrigAudioBlob) {
                    const origArr = await dubSeparateOrigAudioBlob.arrayBuffer();
                    const origDecoded = await audioCtx.decodeAudioData(origArr.slice(0));
                    origSeparateSource = audioCtx.createBufferSource();
                    origSeparateSource.buffer = origDecoded;
                    const origGain = audioCtx.createGain();
                    origGain.gain.value = origVol;
                    origSeparateSource.connect(origGain);
                    origGain.connect(dest);
                } else {
                    const vidSrc = audioCtx.createMediaElementSource(offVideo);
                    const origGain = audioCtx.createGain();
                    origGain.gain.value = origVol;
                    vidSrc.connect(origGain);
                    origGain.connect(dest);
                }
            }

            let videoTracks = [];
            if (burnSubs && offVideo.videoWidth > 0 && offVideo.videoHeight > 0) {
                const canvas = document.createElement('canvas');
                canvas.width = offVideo.videoWidth;
                canvas.height = offVideo.videoHeight;
                const ctx2d = canvas.getContext('2d');
                const drawFrame = () => {
                    if (cancelled || !offVideo) return;
                    ctx2d.drawImage(offVideo, 0, 0, canvas.width, canvas.height);
                    drawSubtitleOnCanvas(ctx2d, canvas.width, canvas.height, offVideo.currentTime);
                };
                drawFrame();
                renderTimer = setInterval(drawFrame, 33);
                videoTracks = canvas.captureStream(30).getVideoTracks();
            } else {
                const cap = offVideo.captureStream ? offVideo.captureStream() : (offVideo.mozCaptureStream ? offVideo.mozCaptureStream() : null);
                if (!cap) throw new Error('Trình duyệt không hỗ trợ captureStream(). Hãy dùng Chrome hoặc Edge.');
                videoTracks = cap.getVideoTracks();
            }

            const combinedStream = new MediaStream([...videoTracks, ...dest.stream.getAudioTracks()]);
            const mimeCandidates = [
                { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
                { mime: 'video/mp4', ext: 'mp4' },
                { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
                { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
                { mime: 'video/webm', ext: 'webm' }
            ];
            const chosen = mimeCandidates.find(c => MediaRecorder.isTypeSupported(c.mime)) || { mime: '', ext: 'webm' };
            const recOpts = chosen.mime
                ? { mimeType: chosen.mime, videoBitsPerSecond: 4_500_000, audioBitsPerSecond: 192_000 }
                : { videoBitsPerSecond: 4_500_000, audioBitsPerSecond: 192_000 };

            const chunks = [];
            recorder = new MediaRecorder(combinedStream, recOpts);
            recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
            const stoppedPromise = new Promise(resolve => { recorder.onstop = resolve; });

            exportCancelFn = () => {
                cancelled = true;
                try { offVideo.pause(); } catch (_) {}
                try { dubSource.stop(); } catch (_) {}
                try { if (bgmSource) bgmSource.stop(); } catch (_) {}
                try { if (origSeparateSource) origSeparateSource.stop(); } catch (_) {}
                try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (_) {}
            };

            offVideo.ontimeupdate = () => {
                const pct = Math.min(99, Math.round((offVideo.currentTime / duration) * 100));
                exportProgressFill.style.width = `${pct}%`;
                setElStatus(exportStatus, `${prefixLabel}🎬 Đang kết xuất "${dubBaseName}": ${formatMsShort(offVideo.currentTime * 1000)} / ${formatMsShort(duration * 1000)} (${pct}%)...`, 'info');
            };

            const endedPromise = new Promise(resolve => { offVideo.onended = resolve; });

            recorder.start(250);
            if (audioCtx.state === 'suspended') await audioCtx.resume();
            const tStart = audioCtx.currentTime;
            dubSource.start(tStart);
            if (bgmSource) bgmSource.start(tStart);
            if (origSeparateSource) origSeparateSource.start(tStart);
            await offVideo.play();
            await endedPromise;

            if (renderTimer) { clearInterval(renderTimer); renderTimer = null; }
            try { dubSource.stop(); } catch (_) {}
            try { if (bgmSource) bgmSource.stop(); } catch (_) {}
            try { if (origSeparateSource) origSeparateSource.stop(); } catch (_) {}
            if (recorder.state !== 'inactive') recorder.stop();
            await stoppedPromise;

            if (cancelled) {
                if (curItem) curItem.exportStatus = 'pending';
                setElStatus(exportStatus, 'Đã huỷ kết xuất video.', 'info');
                return 'cancelled';
            }

            exportProgressFill.style.width = '100%';
            const outBlob = new Blob(chunks, { type: chosen.mime || 'video/webm' });
            const outName = `${dubBaseName}_${selectedStyleKey}_dubbed.${chosen.ext}`;

            if (!curItem && exportedVideoUrl) URL.revokeObjectURL(exportedVideoUrl);
            if (curItem && curItem.exportedVideoUrl) URL.revokeObjectURL(curItem.exportedVideoUrl);
            exportedVideoUrl = URL.createObjectURL(outBlob);
            exportedVideoFilename = outName;
            redownloadVideoBtn.style.display = 'inline-flex';
            if (curItem) {
                curItem.exportedVideoUrl = exportedVideoUrl;
                curItem.exportedVideoFilename = outName;
                curItem.exportStatus = 'done';
                saveActiveProjectToBatchItem();
            }

            if (autoDownload) triggerBlobDownload(outBlob, outName);
            const mb = (outBlob.size / (1024 * 1024)).toFixed(2);
            setElStatus(exportStatus, `✅ Xuất thành công Video lồng tiếng "${outName}" (${mb} MB)!`, 'ok');
            renderBatchUi();
            return true;
        } catch (err) {
            if (curItem) {
                curItem.exportStatus = 'error';
                curItem.errorMsg = err.message || 'Lỗi xuất video';
            }
            if (!cancelled) setElStatus(exportStatus, '❌ Lỗi xuất video: ' + err.message, 'error');
            renderBatchUi();
            return false;
        } finally {
            exportCancelFn = null;
            if (renderTimer) clearInterval(renderTimer);
            if (offVideo && offVideo.parentNode) offVideo.parentNode.removeChild(offVideo);
            if (audioCtx) { try { await audioCtx.close(); } catch (_) {} }
        }
    }

    exportVideoFinalBtn.addEventListener('click', async () => {
        exportVideoFinalBtn.disabled = true;
        if (batchExportVideoBtn) batchExportVideoBtn.disabled = true;
        cancelExportVideoBtn.style.display = 'inline-flex';
        redownloadVideoBtn.style.display = 'none';
        try {
            await exportVideoForCurrentItem(true, '');
        } finally {
            exportVideoFinalBtn.disabled = false;
            if (batchExportVideoBtn) batchExportVideoBtn.disabled = false;
            cancelExportVideoBtn.style.display = 'none';
        }
    });

    batchExportSrtBtn?.addEventListener('click', async () => {
        const prevIdx = activeBatchIndex;
        let count = 0;
        for (let i = 0; i < batchItems.length; i++) {
            if (batchItems[i].cues && batchItems[i].cues.length > 0) {
                loadBatchItemIntoWorkspace(i);
                const srt = buildDubSrtText();
                triggerBlobDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), `${dubBaseName}_${selectedStyleKey}.srt`);
                count++;
                await new Promise(r => setTimeout(r, 260));
            }
        }
        if (prevIdx >= 0 && prevIdx < batchItems.length) loadBatchItemIntoWorkspace(prevIdx);
        setElStatus(exportStatus, count ? `✅ Đã tải xuống ${count} file .SRT hàng loạt!` : 'Chưa có file .SRT nào để xuất.', count ? 'ok' : 'error');
    });

    batchExportWavBtn?.addEventListener('click', async () => {
        const prevIdx = activeBatchIndex;
        let count = 0;
        for (let i = 0; i < batchItems.length; i++) {
            if (batchItems[i].cues && batchItems[i].cues.some(c => c.arrayBuffer)) {
                loadBatchItemIntoWorkspace(i);
                if (!dubMasterWavBuffer) rebuildDubMasterWav();
                if (dubMasterWavBuffer) {
                    triggerDownload(dubMasterWavBuffer, `${dubBaseName}_dubbed_48k.wav`);
                    count++;
                    await new Promise(r => setTimeout(r, 320));
                }
            }
        }
        if (prevIdx >= 0 && prevIdx < batchItems.length) loadBatchItemIntoWorkspace(prevIdx);
        setElStatus(exportStatus, count ? `✅ Đã tải xuống ${count} file WAV 48kHz hàng loạt!` : 'Chưa có video nào đã tạo giọng lồng.', count ? 'ok' : 'error');
    });

    batchExportVideoBtn?.addEventListener('click', async () => {
        const indices = [];
        batchItems.forEach((it, idx) => {
            if (it.file && it.cues && it.cues.some(c => c.arrayBuffer)) indices.push(idx);
        });
        if (!indices.length) {
            return setElStatus(exportStatus, 'Chưa có video nào đã tạo giọng lồng để xuất hàng loạt.', 'error');
        }
        exportVideoFinalBtn.disabled = true;
        batchExportVideoBtn.disabled = true;
        cancelExportVideoBtn.style.display = 'inline-flex';
        let okCount = 0;
        try {
            for (let k = 0; k < indices.length; k++) {
                const idx = indices[k];
                loadBatchItemIntoWorkspace(idx);
                const res = await exportVideoForCurrentItem(true, `[Xuất hàng loạt ${k + 1}/${indices.length}] `);
                if (res === 'cancelled') break;
                if (res === true) okCount++;
                await new Promise(r => setTimeout(r, 350));
            }
            setElStatus(exportStatus, `✅ Hoàn tất xuất hàng loạt ${okCount}/${indices.length} video! (Nếu trình duyệt chặn tải nhiều file cùng lúc, hãy bấm nút "⬇ Tải" ở từng dòng bên dưới.)`, 'ok');
        } finally {
            exportVideoFinalBtn.disabled = false;
            batchExportVideoBtn.disabled = false;
            cancelExportVideoBtn.style.display = 'none';
            renderBatchUi();
        }
    });

    // ==================== PUBLIC API FOR CROSS-TAB INTEGRATION ====================
    window.VieDubStudio = {
        onTabActivated: () => {
            DubTimeline.render(true);
        },
        getActiveInput: () => lastFocusedInput,
        importFromStt: (segments, mediaFile, baseName) => {
            if (mediaFile) {
                handleLoadedMediaFile(mediaFile, 'từ tab Giọng nói → Văn bản');
            }
            if (baseName) dubBaseName = baseName;
            if (Array.isArray(segments) && segments.length) {
                loadSegmentsIntoStudio(segments);
                setWorkflowStep(1);
                switchDubStep(2);
                setElStatus(step1Status, `✅ Đã chuyển ${dubCues.length} phân đoạn từ tab "Giọng nói → Văn bản" sang Studio Lồng Tiếng AI!`, 'ok');
                setElStatus(step2Status, `✨ Đã tạo sẵn lệnh Prompt "${getActiveStyleLabel()}" cho ${dubCues.length} câu!`, 'ok');
            }
        }
    };

    const savedInitStyle = localStorage.getItem('dub_selected_style') || 'tien_hiep';
    applySelectedStyleToControls(STYLE_PRESETS[savedInitStyle] ? savedInitStyle : 'tien_hiep', true);
    renderCharacterFilterTable();
    switchDubStep(1);
    DubTimeline.render(true);
})();
