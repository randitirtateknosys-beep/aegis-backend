const firebaseConfig = {
    apiKey: "AIzaSyDnqlbMx-UMFP3MHG_6tUM50NlPsPzsuzw",
    authDomain: "aegis-kalideres.firebaseapp.com",
    databaseURL: "https://aegis-kalideres-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "aegis-kalideres",
    storageBucket: "aegis-kalideres.firebasestorage.app",
    messagingSenderId: "928229188111",
    appId: "1:928229188111:web:4fc633bc2a1f102350797a"
};

if (!firebase.apps.length) { firebase.initializeApp(firebaseConfig); }
const database = firebase.database();

// ================= KONFIGURASI BOT TELEGRAM A.E.G.I.S =================
const TELEGRAM_BOT_TOKEN = "8747686027:AAHv-CpXhgpM7EvPYFdjh_vSkF6CKLVt_6Q";
const TELEGRAM_CHAT_ID   = "8233815181";

// ================= KONFIGURASI LOKASI, KALIBRASI MULTI-SITE & WATCHDOG =================
const DEFAULT_SITE_CONFIG = {
    siteName: "Kp. Sawah Mede, Kalideres",
    nodeLabel: "NODE UTAMA - KP. SAWAH MEDE",
    poskoName: "POSKO KEL. KAMAL",
    lat: -6.1044,
    lng: 106.7022,
    poskoLat: -6.1015,
    poskoLng: 106.7085,
    tinggiDasarCm: 30.0,
    batasWaspadaCm: 22.0,
    batasBahayaCm: 14.0,
    atsCutoverV: 7.0,
    atsRecoverV: 8.0,
    offlineTimeoutSec: 60,
    yoloApiUrl: "http://127.0.0.1:8000/api/yolo/detect",
    yoloConf: 0.35
};

function loadLocalSiteConfig() {
    try {
        const raw = localStorage.getItem('aegis_site_config');
        if (!raw) return { ...DEFAULT_SITE_CONFIG };
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_SITE_CONFIG, ...parsed };
    } catch (e) {
        return { ...DEFAULT_SITE_CONFIG };
    }
}

let SITE_CONFIG       = loadLocalSiteConfig();
let TINGGI_DASAR_CM   = Number(SITE_CONFIG.tinggiDasarCm) || 30.0;
let BATAS_BAHAYA_CM   = Number(SITE_CONFIG.batasBahayaCm) || 14.0;
let BATAS_WASPADA_CM  = Number(SITE_CONFIG.batasWaspadaCm) || 22.0;
let ATS_CUTOVER_V     = Number(SITE_CONFIG.atsCutoverV) || 7.0;
let ATS_RECOVER_V     = Number(SITE_CONFIG.atsRecoverV) || 8.0;
let OFFLINE_TIMEOUT_S = Number(SITE_CONFIG.offlineTimeoutSec) || 60;
let YOLO_API_URL      = String(SITE_CONFIG.yoloApiUrl || "http://127.0.0.1:8000/api/yolo/detect");
let YOLO_CONF_MIN     = Math.min(0.9, Math.max(0.15, Number(SITE_CONFIG.yoloConf) || 0.35));
const SERVO_STEP      = 15;

// Helper Ikon Vektor SVG seragam di seluruh UI
function svgIcon(name, cls = 'ico') {
    return `<svg class="${cls}" aria-hidden="true"><use href="#ico-${name}"></use></svg>`;
}

function toNum(val, fallback = 0) {
    if (val === undefined || val === null || val === "") return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
}

function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.innerText = val;
}
function setHTML(id, val) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = val;
}

function bersihkanIP(raw) {
    if (!raw) return "";
    return String(raw)
        .replace(/^https?:\/\//i, '')
        .replace(/:81\/stream.*$/i, '')
        .replace(/\/.*$/, '')
        .trim();
}

// Helper kompatibel data firmware terbaru (water_height_cm & water_level_pct) dan log lama
function getWaterHeightCm(item) {
    if (!item) return 0;
    if (item.water_height_cm !== undefined && item.water_height_cm !== null && item.water_height_cm !== "") {
        return Math.max(0, Math.min(TINGGI_DASAR_CM, toNum(item.water_height_cm, 0)));
    }
    if (item.distance_cm !== undefined && item.distance_cm !== null && item.distance_cm !== "") {
        const dist = toNum(item.distance_cm, TINGGI_DASAR_CM);
        if (dist <= TINGGI_DASAR_CM + 0.5) {
            return Math.max(0, Math.min(TINGGI_DASAR_CM, Number((TINGGI_DASAR_CM - dist).toFixed(1))));
        }
    }
    return Math.max(0, Math.min(TINGGI_DASAR_CM, toNum(item.water_level, 0)));
}

function getWaterPct(item, heightCm) {
    if (!item) return 0;
    if (item.water_level_pct !== undefined && item.water_level_pct !== null && item.water_level_pct !== "") {
        return Math.min(100, Math.max(0, toNum(item.water_level_pct, 0)));
    }
    return Math.min(100, Math.max(0, Math.round((heightCm / TINGGI_DASAR_CM) * 100)));
}

function hitungWaterPctSimulasi(tinggiCm) {
    const jarak = Math.max(0, Math.min(TINGGI_DASAR_CM, TINGGI_DASAR_CM - tinggiCm));
    if (jarak <= BATAS_BAHAYA_CM) {
        return Number((100 - ((jarak / BATAS_BAHAYA_CM) * 20)).toFixed(1));
    } else if (jarak <= BATAS_WASPADA_CM) {
        return Number((75 - (((jarak - BATAS_BAHAYA_CM) / (BATAS_WASPADA_CM - BATAS_BAHAYA_CM)) * 25)).toFixed(1));
    } else {
        return Number((25 - (((jarak - BATAS_WASPADA_CM) / (TINGGI_DASAR_CM - BATAS_WASPADA_CM)) * 25)).toFixed(1));
    }
}

// ================= VARIABEL GLOBAL SISTEM =================
let userRole = 'developer';
let userName = 'Operator';
let loginSubmitted  = false;
let lastLocalCtrlMs = 0;

let ESPCAM_IP       = bersihkanIP(localStorage.getItem('aegis_cam_ip') || "");
let camAutoIP       = "";
let ESPMAIN_IP      = bersihkanIP(localStorage.getItem('aegis_main_ip') || "");
let isLocalCamMode  = false;
let localCamSession = 0;
let localCamTimer   = null;
let localCamWatchdg = null;
let localCamLastMs  = 0;
let lastCloudFrame  = "";

let currentCamZoom = 1.0;
let isCamCoverMode = false;
let cloudPanAngle  = 90;
let cloudTiltAngle = 90;
let isAutoSweep    = false;

// State kontrol (/kontrol) & state fisik aktual (/aegis_node)
let relayCH1_Pump    = false;
let relayCH2_Alarm   = false;
let relayCH3_Lamp    = false;
let relayCH4_Charge  = "SOLAR";
let isAutoATS        = true;
let isAutoSensorMode = true;
let localFlashStep   = 0;

let actualPumpActive  = false;
let actualAlarmActive = false;
let actualLampActive  = false;
let testAlarmLoop     = null;

let currentWaterHeightCm = 0;
let currentWaterPct      = 0;
let currentStatus        = "AMAN";
let previousStatus       = null;
let currentDeltaWater    = 0;
let currentNextPred      = 0;
let isEvacActive         = false;
let isRouteAddedToMap    = false;
let alarmPlaying         = false;
let waspadaPlaying       = false;
let systemBooted         = false;
let globalHistory        = [];
let latestLoRaRSSI       = null;
let latestLoRaSNR        = null;
let latestLoRaPackets    = 0;
let latestLoRaQuality    = "NO RF";
let latestLoRaFreqMhz    = 433.0;
let latestLoRaSF         = null;
let lastLoRaRxMs         = 0;
let lastLoRaSig          = "";
let loraConnState        = "WAIT"; // WAIT | LIVE | LOST
let latestYoloDetections = [];
let latestYoloMs         = 0;
let latestNodeData       = {};
window.lastTimestamp     = null;
let lastDeviceSeenMs     = 0;
let lastSeenDataSig      = "";
let deviceConnState      = "CONNECTING"; // CONNECTING | ONLINE | OFFLINE
let bootCompletedAtMs    = 0;

let iconAman, iconWaspada, iconBahaya;
var map, markerHulu, markerHilir, markerUtama, markerPosko;
var waterChart, powerVoltageChart, powerCurrentChart, routingControl, ctx;

// ================= FUNGSI KIRIM NOTIFIKASI TELEGRAM (MANUAL / PERINTAH) =================
window.sendTelegramNotification = function(pesan) {
    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: TELEGRAM_CHAT_ID,
            text: pesan
        })
    })
    .then(res => res.json())
    .then(data => {
        if (data.ok) addLog('NET', '📲 Notifikasi Telegram terkirim ke HP.');
        else addLog('ERR', 'Gagal mengirim notifikasi Telegram.');
    })
    .catch(() => addLog('ERR', 'Koneksi ke API Telegram terputus.'));
};

// Kirim perintah lokal instan ke ESP32 Utama bila halaman dibuka via HTTP satu jaringan
function kirimKontrolLokalOpsional(pathQuery) {
    if (window.location.protocol !== 'http:' || !ESPMAIN_IP) return;
    fetch(`http://${ESPMAIN_IP}${pathQuery}`).catch(() => {});
}

// ================= AUDIO SYNTHESIZER & BEEP KONFIRMASI HALUS =================
let audioCtx = null;
function getAudioContext() {
    if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
    }
    return audioCtx;
}

function playBeep(freq = 800, type = 'sine', duration = 0.1, vol = 0.05) {
    try {
        const ctxAudio = getAudioContext();
        if (!ctxAudio) return;
        let osc1 = ctxAudio.createOscillator();
        let osc2 = ctxAudio.createOscillator();
        let gain = ctxAudio.createGain();
        osc1.type = type;
        osc1.frequency.setValueAtTime(freq, ctxAudio.currentTime);
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(freq * 1.5, ctxAudio.currentTime);
        gain.gain.setValueAtTime(vol, ctxAudio.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.00001, ctxAudio.currentTime + duration);
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctxAudio.destination);
        osc1.start();
        osc2.start();
        osc1.stop(ctxAudio.currentTime + duration);
        osc2.stop(ctxAudio.currentTime + duration);
    } catch (e) {}
}

function playVoiceCommandBeep() {
    playBeep(880, 'sine', 0.08, 0.04);
    setTimeout(() => { playBeep(1320, 'sine', 0.12, 0.05); }, 90);
}

function formatAngkaSuara(nilai) {
    let num = toNum(nilai, 0);
    let bulat = Math.round(num * 10) / 10;
    let teks  = bulat.toString();
    if (teks.includes('.')) {
        let bagian = teks.split('.');
        if (bagian[1] === '0' || bagian[1] === '00') return bagian[0];
        return `${bagian[0]} koma ${bagian[1]}`;
    }
    return teks;
}

function bersihkanTeksSuara(teks) {
    if (!teks) return "";
    return String(teks)
        .replace(/(\d+)\.0+\b/g, '$1')
        .replace(/(\d+)\.(\d+)/g, (match, p1, p2) => {
            let desimal = p2.replace(/0+$/, '');
            if (!desimal) return p1;
            return `${p1} koma ${desimal.split('').join(' ')}`;
        })
        .replace(/\bpukul\b/gi, '')
        .replace(/\b(aegis|ejis|agis)\b/gi, 'sistem');
}

function addLog(tipe, pesan) {
    let term = document.getElementById('terminalLog');
    if (!term) return;
    let time = new Date().toLocaleTimeString('id-ID', { hour12: false });
    let clr = tipe === 'ERR' ? '#ef4444' : (tipe === 'AI' ? '#c084fc' : (tipe === 'NET' ? '#10b981' : (tipe === 'CMD' ? '#facc15' : '#38bdf8')));

    const line = document.createElement('div');
    line.className = 'terminal-line';

    const spanTime = document.createElement('span');
    spanTime.style.cssText = 'color:#94a3b8; width:65px; flex-shrink:0;';
    spanTime.textContent = time;

    const spanType = document.createElement('span');
    spanType.style.cssText = `color:${clr}; font-weight:bold; width:50px; flex-shrink:0;`;
    spanType.textContent = `[${tipe}]`;

    const spanMsg = document.createElement('span');
    spanMsg.style.color = 'var(--terminal-text)';
    spanMsg.textContent = pesan;

    line.append(spanTime, spanType, spanMsg);
    term.appendChild(line);

    while (term.children.length > 80) {
        term.removeChild(term.firstElementChild);
    }
    term.scrollTop = term.scrollHeight;
}

// ================= FUNGSI ANALISIS SEMUA SITUASI LENGKAP =================
function buatAnalisaSituasiLengkap() {
    let sV    = formatAngkaSuara(document.getElementById('top-solar-v')?.innerText || 0);
    let sI    = formatAngkaSuara(document.getElementById('top-solar-i')?.innerText || 0);
    let bV    = formatAngkaSuara(document.getElementById('top-batt-v')?.innerText || 0);
    let bPct  = (document.getElementById('top-batt-pct')?.innerText || '0%').replace('%', ' persen');
    let suhu  = formatAngkaSuara(document.getElementById('teks-suhu')?.innerText || 28);
    let cuaca = document.getElementById('teks-cuaca')?.innerText || 'cerah';
    let flow  = formatAngkaSuara(document.getElementById('yf-flowrate')?.innerText || 0);
    let air   = formatAngkaSuara(currentWaterHeightCm);
    let pct   = formatAngkaSuara(currentWaterPct);
    let pred  = formatAngkaSuara(currentNextPred);

    let trenKalimat = "stabil";
    if (currentDeltaWater > 0) trenKalimat = `naik ${formatAngkaSuara(currentDeltaWater)} sentimeter dengan prediksi mencapai ${pred} sentimeter`;
    else if (currentDeltaWater < 0) trenKalimat = `surut ${formatAngkaSuara(Math.abs(currentDeltaWater))} sentimeter`;

    let mitigasiKalimat = actualPumpActive
        ? `Pompa penguras sedang aktif bekerja dengan debit aliran ${flow} liter per menit.`
        : `Pompa penguras dalam posisi siaga.`;

    let modeKalimat = isAutoSensorMode ? "mode otomatis sensor" : "mode kendali manual";
    let dayaKalimat = `Tegangan panel surya ${sV} volt dengan arus ${sI} miliampere, sedangkan tegangan baterai ${bV} volt pada kapasitas ${bPct} menggunakan mode pengisian ${relayCH4_Charge}.`;

    let kesimpulan = "";
    if (currentStatus === 'BAHAYA') {
        kesimpulan = "Peringatan darurat! Situasi saat ini berstatus BAHAYA kritis, protokol pompa dan evakuasi sedang dijalankan.";
    } else if (currentStatus === 'WASPADA') {
        kesimpulan = "Perhatian, situasi saat ini berstatus SIAGA WASPADA, lampu peringatan oranye aktif.";
    } else {
        kesimpulan = "Situasi lingkungan saat ini AMAN dan terkendali.";
    }

    return `${kesimpulan} Sistem berjalan pada ${modeKalimat}. Tinggi air ${air} sentimeter atau ${pct} persen dan tren air ${trenKalimat}. Cuaca ${cuaca} dengan suhu ${suhu} derajat celcius. ${mitigasiKalimat} ${dayaKalimat}`;
}

// ================= 1. ASISTEN PINTAR A.E.G.I.S & OUTPUT SUARA (TTS) =================
let isSpeakingAI       = false;
let voiceOutputEnabled = true;
let isAssistantOpen    = false;
let assistantGreeted   = false;

function isTTSSpeaking() {
    return !!(window.speechSynthesis && window.speechSynthesis.speaking);
}

function updateAssistantUI() {
    const btn       = document.getElementById('btn-assistant');
    const txt       = document.getElementById('assistant-text');
    const stLabel   = document.getElementById('assistant-status-label');
    const btnVoice  = document.getElementById('btn-voice-toggle');
    const btnStop   = document.getElementById('btn-voice-stop');

    if (btn && txt) {
        btn.classList.toggle('active', isAssistantOpen);
        btn.classList.toggle('speaking', isSpeakingAI);
        if (isSpeakingAI) {
            txt.innerText = 'ASISTEN BERBICARA...';
        } else {
            txt.innerText = 'ASISTEN PINTAR';
        }
    }

    if (stLabel) {
        if (isSpeakingAI) {
            stLabel.innerText = 'SEDANG MEMBACAKAN LAPORAN...';
        } else if (voiceOutputEnabled) {
            stLabel.innerText = 'SIAP MEMBANTU • SUARA AKTIF';
        } else {
            stLabel.innerText = 'SIAP MEMBANTU • SUARA MUTE';
        }
    }

    if (btnVoice) {
        btnVoice.innerHTML = voiceOutputEnabled ? `${svgIcon('volume-2', 'ico ico-sm')} ON` : `${svgIcon('volume-x', 'ico ico-sm')} MUTE`;
        btnVoice.classList.toggle('muted', !voiceOutputEnabled);
    }

    if (btnStop) {
        btnStop.style.display = (isSpeakingAI || isTTSSpeaking()) ? 'inline-flex' : 'none';
    }
}

function bicaraAI(teks, pitch = 1.05, rate = 0.98) {
    if (!voiceOutputEnabled) return;
    if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return;
    try {
        isSpeakingAI = true;
        let teksBersih = bersihkanTeksSuara(teks);
        window.speechSynthesis.cancel();

        let msg = new SpeechSynthesisUtterance(teksBersih);
        msg.lang = 'id-ID';
        msg.pitch = pitch;
        msg.rate = rate;
        updateAssistantUI();
                        updateYoloButtonsUI();

        const selesaiBicara = () => {
            isSpeakingAI = false;
            updateAssistantUI();
        };

        msg.onend = selesaiBicara;
        msg.onerror = selesaiBicara;
        window.speechSynthesis.speak(msg);
    } catch (e) {
        isSpeakingAI = false;
        updateAssistantUI();
    }
}

window.stopVoiceSpeech = function() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    isSpeakingAI = false;
    updateAssistantUI();
};

window.toggleVoiceOutput = function() {
    voiceOutputEnabled = !voiceOutputEnabled;
    if (!voiceOutputEnabled && window.speechSynthesis) {
        window.speechSynthesis.cancel();
        isSpeakingAI = false;
    } else if (voiceOutputEnabled) {
        playVoiceCommandBeep();
    }
    updateAssistantUI();
    addLog('AI', voiceOutputEnabled ? '🔊 Output suara Asisten Pintar diaktifkan.' : '🔇 Output suara Asisten Pintar dibisukan.');
};

function appendAssistantMessage(sender, text) {
    const container = document.getElementById('assistant-messages');
    if (!container) return;

    const msgEl = document.createElement('div');
    msgEl.className = `assistant-msg ${sender === 'user' ? 'user' : 'bot'}`;

    const meta = document.createElement('span');
    meta.className = 'assistant-msg-meta';
    const waktu = new Date().toLocaleTimeString('id-ID', { hour12: false });
    meta.textContent = sender === 'user' ? `${userName.toUpperCase()} • ${waktu}` : `ASISTEN PINTAR • ${waktu}`;

    const body = document.createElement('div');
    body.textContent = text;

    msgEl.append(meta, body);
    container.appendChild(msgEl);

    while (container.children.length > 40) {
        container.removeChild(container.firstElementChild);
    }
    container.scrollTop = container.scrollHeight;
}

function initAssistantGreeting() {
    if (assistantGreeted) return;
    assistantGreeted = true;
    appendAssistantMessage(
        'bot',
        `Halo ${userName}! Saya Asisten Pintar A.E.G.I.S.\nKlik tombol cepat di atas atau ketik perintah seperti: "analisa lengkap", "cek air", "cek solar & baterai", "cek pompa", atau "kirim telegram".`
    );
}

window.toggleSmartAssistant = function(forceState = null) {
    const panel = document.getElementById('smart-assistant-panel');
    if (!panel) return;
    isAssistantOpen = (forceState !== null) ? Boolean(forceState) : !isAssistantOpen;
    panel.classList.toggle('open', isAssistantOpen);
    panel.setAttribute('aria-hidden', String(!isAssistantOpen));

    if (isAssistantOpen) {
        playVoiceCommandBeep();
        initAssistantGreeting();
        setTimeout(() => { document.getElementById('assistant-input')?.focus(); }, 180);
    }
    updateAssistantUI();
};

function prosesPerintahAsisten(rawText) {
    const perintah = String(rawText || '').toLowerCase().trim();
    if (!perintah) return "";

    let jawaban = "";

    if (perintah.includes('help') || perintah.includes('bantuan') || perintah === 'perintah') {
        jawaban =
            'Daftar yang bisa saya bantu:\n' +
            '• "analisa lengkap" — Ringkasan penuh kondisi air, cuaca, pompa, solar & baterai\n' +
            '• "cek air" / "cek cuaca" / "cek pompa" / "cek solar & baterai" / "cek lora"\n' +
            '• "kirim telegram" — Kirim laporan live ke Telegram\n' +
            '• "menu utama" / "menu daya" / "menu database" / "fokus posko"\n' +
            '• Khusus Developer: "nyalakan/matikan pompa", "toggle mode sistem", "patroli kamera", "mode solar/adaptor", "kamera kiri/kanan/atas/bawah/tengah", "flash nyala/mati".';
    }
    else if (perintah.includes('telegram') || perintah.includes('kirim pesan')) {
        let sV = document.getElementById('top-solar-v')?.innerText || '0.00';
        let bV = document.getElementById('top-batt-v')?.innerText || '0.00';
        window.sendTelegramNotification(
            `📡 [LAPORAN ASISTEN PINTAR A.E.G.I.S]\n` +
            `Mode Sistem: ${isAutoSensorMode ? 'AUTO SENSOR' : 'MANUAL'}\n` +
            `Status: ${currentStatus}\n` +
            `Tinggi Air: ${currentWaterHeightCm.toFixed(1)} cm (${currentWaterPct.toFixed(1)}%)\n` +
            `Pompa (CH1): ${actualPumpActive ? 'MENYALA' : 'STANDBY'}\n` +
            `Solar: ${sV} V | Baterai: ${bV} V\n` +
            `Mode Charge (CH4): ${relayCH4_Charge}`
        );
        jawaban = "Siap. Laporan situasi lengkap telah dikirimkan ke Telegram Anda.";
    }
    else if (perintah.includes('situasi') || perintah.includes('kondisi') || perintah.includes('laporan') || perintah.includes('analisa') || perintah.includes('semua') || perintah.includes('ringkasan')) {
        jawaban = buatAnalisaSituasiLengkap();
    }
    else if (perintah.includes('toggle mode')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengubah mode sistem.";
        else {
            window.toggleSystemMode();
            jawaban = `Mode sistem dialihkan ke ${isAutoSensorMode ? 'otomatis sensor' : 'kendali manual'}.`;
        }
    }
    else if (perintah.includes('mode manual') || perintah.includes('sistem manual')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengubah mode sistem.";
        else { window.toggleSystemMode(false); jawaban = "Sistem dialihkan ke mode kendali manual."; }
    } else if (perintah.includes('mode sensor') || perintah.includes('sistem otomatis') || perintah.includes('mode auto')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengubah mode sistem.";
        else { window.toggleSystemMode(true); jawaban = "Sistem dialihkan ke mode otomatis sensor."; }
    }
    else if (perintah.includes('kamera lokal') || perintah.includes('mode lokal')) {
        window.toggleCamMode(true);
        jawaban = "Mencoba beralih ke kamera mode lokal.";
    } else if (perintah.includes('kamera cloud') || perintah.includes('mode cloud')) {
        window.toggleCamMode(false);
        jawaban = "Kamera dialihkan ke mode cloud Firebase.";
    }
    else if (perintah.includes('toggle patroli')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengatur patroli kamera.";
        else {
            window.toggleAutoSweep();
            jawaban = isAutoSweep ? "Siap. Patroli otomatis servo kamera diaktifkan." : "Siap. Patroli otomatis kamera telah dihentikan.";
        }
    }
    else if (perintah.includes('mulai patroli') || perintah.includes('aktifkan patroli') || perintah.includes('patroli kamera') || perintah.includes('patroli otomatis') || perintah.includes('patroli nyala')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengaktifkan patroli kamera.";
        else { window.toggleAutoSweep(true); jawaban = "Siap. Patroli otomatis servo kamera diaktifkan."; }
    } else if (perintah.includes('hentikan patroli') || perintah.includes('matikan patroli') || perintah.includes('stop patroli') || perintah.includes('patroli mati')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat menghentikan patroli kamera.";
        else { window.toggleAutoSweep(false); jawaban = "Siap. Patroli otomatis kamera telah dihentikan."; }
    }
    else if (perintah.includes('nyalakan pompa') || perintah.includes('hidupkan pompa') || perintah.includes('aktifkan pompa') || perintah.includes('pompa nyala') || perintah.includes('pompa on')) {
        if (userRole !== 'developer') jawaban = "Maaf, akses ditolak. Hanya Developer yang dapat menyalakan pompa penguras.";
        else {
            window.setRelayChannel(1, true);
            jawaban = "Siap. Menyalakan pompa penguras air pada jalur satu sekarang.";
        }
    } else if (perintah.includes('matikan pompa') || perintah.includes('hentikan pompa') || perintah.includes('pompa mati') || perintah.includes('pompa off')) {
        if (userRole !== 'developer') jawaban = "Maaf, akses ditolak. Hanya Developer yang dapat mematikan pompa penguras.";
        else {
            window.setRelayChannel(1, false);
            jawaban = "Siap. Perintah mematikan pompa penguras air telah dikirim.";
        }
    }
    else if (perintah.includes('ganti sumber charge') || perintah.includes('toggle charge')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengubah sumber pengisian daya.";
        else {
            window.toggleChargeMode();
            jawaban = `Siap. Sumber pengisian daya dialihkan ke mode ${relayCH4_Charge}.`;
        }
    }
    else if (perintah.includes('adaptor') || perintah.includes('cas listrik') || perintah.includes('charger')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengubah sumber pengisian daya.";
        else {
            window.setATSMode(false);
            window.toggleChargeMode('ADAPTOR');
            jawaban = "Siap. Mengalihkan jalur pengisian daya baterai ke mode Adaptor DC.";
        }
    } else if (perintah.includes('mode solar') || perintah.includes('pakai solar') || perintah.includes('ganti ke solar')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengubah sumber pengisian daya.";
        else {
            window.toggleChargeMode('SOLAR');
            jawaban = "Siap. Mengalihkan jalur pengisian daya baterai ke mode Solar Panel.";
        }
    } else if (perintah.includes('ats otomatis') || perintah.includes('ats auto')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengatur sistem ATS.";
        else { window.setATSMode(true); jawaban = "Mode Smart ATS otomatis diaktifkan."; }
    } else if (perintah.includes('ats manual')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat mengatur sistem ATS.";
        else { window.setATSMode(false); jawaban = "Mode Smart ATS diubah ke manual override."; }
    }
    else if (perintah.includes('menu daya') || perintah.includes('grafik daya') || perintah.includes('halaman daya')) {
        window.switchSubMenu('power'); jawaban = "Membuka tampilan telemetri daya dan Smart ATS.";
    } else if (perintah.includes('menu database') || perintah.includes('menu riwayat') || perintah.includes('tabel penuh')) {
        window.switchSubMenu('logs'); jawaban = "Membuka tampilan database riwayat lengkap.";
    } else if (perintah.includes('menu utama') || perintah.includes('dashboard utama') || perintah.includes('overview')) {
        window.switchSubMenu('overview'); jawaban = "Kembali ke tampilan dashboard utama.";
    } else if (perintah.includes('posko') || perintah.includes('evakuasi')) {
        window.focusPosko(); jawaban = "Mengarahkan peta ke titik Posko Evakuasi Kelurahan Kamal.";
    }
    else if (perintah.includes('kamera kiri') || perintah.includes('geser kiri')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat menggerakkan servo kamera.";
        else { window.moveCam('left'); jawaban = "Menggerakkan kamera ke kiri."; }
    } else if (perintah.includes('kamera kanan') || perintah.includes('geser kanan')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat menggerakkan servo kamera.";
        else { window.moveCam('right'); jawaban = "Menggerakkan kamera ke kanan."; }
    } else if (perintah.includes('kamera atas') || perintah.includes('arah atas')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat menggerakkan servo kamera.";
        else { window.moveCam('up'); jawaban = "Menggerakkan kamera ke atas."; }
    } else if (perintah.includes('kamera bawah') || perintah.includes('arah bawah')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat menggerakkan servo kamera.";
        else { window.moveCam('down'); jawaban = "Menggerakkan kamera ke bawah."; }
    } else if (perintah.includes('kamera tengah') || perintah.includes('reset kamera')) {
        if (userRole !== 'developer') jawaban = "Maaf, hanya Developer yang dapat menggerakkan servo kamera.";
        else { window.moveCam('center'); jawaban = "Mengembalikan posisi kamera ke tengah."; }
    }
    else if (perintah.includes('nyalakan lampu') || perintah.includes('hidupkan lampu')) {
        if (userRole === 'developer') { window.setRelayChannel(3, true); jawaban = "Lampu oranye tanda waspada telah dinyalakan."; }
        else jawaban = "Akses kontrol lampu hanya untuk Developer.";
    } else if (perintah.includes('matikan lampu')) {
        if (userRole === 'developer') { window.setRelayChannel(3, false); jawaban = "Lampu oranye tanda waspada telah dimatikan."; }
        else jawaban = "Akses kontrol lampu hanya untuk Developer.";
    } else if (perintah.includes('nyalakan alarm') || perintah.includes('test alarm')) {
        if (userRole === 'developer') { window.setRelayChannel(2, true); jawaban = "Alarm peringatan telah diaktifkan."; }
        else jawaban = "Akses kontrol alarm hanya untuk Developer.";
    } else if (perintah.includes('matikan alarm') || perintah.includes('hentikan alarm')) {
        if (userRole === 'developer') { window.setRelayChannel(2, false); jawaban = "Alarm peringatan telah dimatikan."; }
        else jawaban = "Akses kontrol alarm hanya untuk Developer.";
    } else if (perintah.includes('flash') || perintah.includes('lampu kamera')) {
        if (userRole === 'developer') {
            if (perintah.includes('mati')) window.toggleFlashLED('flash_off');
            else if (perintah.includes('nyala') || perintah.includes('hidup')) window.toggleFlashLED('flash_on');
            else window.toggleFlashLED('flash');
            jawaban = "Mengubah status lampu flash kamera pemantau.";
        } else jawaban = "Akses lampu flash kamera hanya untuk Developer.";
    }
    else if (perintah.includes('solar') && (perintah.includes('baterai') || perintah.includes('aki'))) {
        let sV   = formatAngkaSuara(document.getElementById('top-solar-v')?.innerText || 0);
        let sI   = formatAngkaSuara(document.getElementById('top-solar-i')?.innerText || 0);
        let bV   = formatAngkaSuara(document.getElementById('top-batt-v')?.innerText || 0);
        let bI   = formatAngkaSuara(document.getElementById('top-batt-i')?.innerText || 0);
        let bPct = (document.getElementById('top-batt-pct')?.innerText || '0%').replace('%', ' persen');
        jawaban = `Panel surya saat ini ${sV} volt dengan arus ${sI} miliampere. Baterai di angka ${bV} volt dengan arus ${bI} miliampere dan kapasitas ${bPct}. Sumber pengisian aktif: ${relayCH4_Charge} (ATS ${isAutoATS ? 'AUTO' : 'MANUAL'}).`;
    }
    else if ((perintah.includes('lora') || perintah.includes('sinyal')) && (perintah.includes('cuaca') || perintah.includes('suhu'))) {
        let rssiTxt = latestLoRaRSSI !== null ? `${latestLoRaRSSI} dBm dengan SNR ${formatAngkaSuara(latestLoRaSNR)} desibel` : "belum menerima paket dari gateway LoRa";
        let cuaca   = document.getElementById('teks-cuaca')?.innerText || 'cerah';
        let suhu    = formatAngkaSuara(document.getElementById('teks-suhu')?.innerText || 28);
        jawaban = `Sinyal radio LoRa terpantau ${rssiTxt}. Cuaca Kalideres saat ini ${cuaca} dengan suhu ${suhu} derajat celcius.`;
    }
    else if (perintah.includes('air') || perintah.includes('banjir') || perintah.includes('siaga') || perintah.includes('prediksi') || perintah.includes('jarak')) {
        jawaban = `Tinggi genangan air saat ini ${formatAngkaSuara(currentWaterHeightCm)} sentimeter atau ${formatAngkaSuara(currentWaterPct)} persen dengan status lingkungan ${currentStatus}. Prediksi selanjutnya ${formatAngkaSuara(currentNextPred)} sentimeter.`;
    } else if (perintah.includes('cuaca')) {
        jawaban = `Pemindaian cuaca di Kalideres saat ini menunjukkan kondisi ${document.getElementById('teks-cuaca')?.innerText || 'cerah'} dengan suhu ${formatAngkaSuara(document.getElementById('teks-suhu')?.innerText || 28)} derajat celcius.`;
    } else if (perintah.includes('pompa') || perintah.includes('flow') || perintah.includes('debit')) {
        jawaban = `Pompa penguras berstatus ${actualPumpActive ? 'menyala aktif' : 'siaga'} dengan debit aliran ${formatAngkaSuara(document.getElementById('yf-flowrate')?.innerText || 0)} liter per menit.`;
    } else if (perintah.includes('suhu')) {
        jawaban = `Suhu lingkungan saat ini berada di angka ${formatAngkaSuara(document.getElementById('teks-suhu')?.innerText || 28)} derajat celcius.`;
    } else if (perintah.includes('solar')) {
        let sV = formatAngkaSuara(document.getElementById('top-solar-v')?.innerText || 0);
        let sI = formatAngkaSuara(document.getElementById('top-solar-i')?.innerText || 0);
        jawaban = `Tegangan panel surya saat ini ${sV} volt dengan arus ${sI} miliampere.`;
    } else if (perintah.includes('baterai') || perintah.includes('aki') || perintah.includes('daya') || perintah.includes('tegangan')) {
        let bV   = formatAngkaSuara(document.getElementById('top-batt-v')?.innerText || 0);
        let bI   = formatAngkaSuara(document.getElementById('top-batt-i')?.innerText || 0);
        let bPct = (document.getElementById('top-batt-pct')?.innerText || '0%').replace('%', ' persen');
        jawaban = `Tegangan baterai saat ini ${bV} volt dengan arus ${bI} miliampere dan kapasitas ${bPct}. Sumber pengisian aktif menggunakan ${relayCH4_Charge}.`;
    } else if (perintah.includes('deteksi') || perintah.includes('yolo') || perintah.includes('objek')) {
        if (!yoloActive) {
            jawaban = "Deteksi AI kamera saat ini belum aktif. Klik tombol AI DETEKSI pada panel kamera untuk mulai memindai objek secara nyata.";
        } else if (latestYoloDetections.length === 0) {
            jawaban = `AI Vision aktif (${yoloEngineMode === 'server' ? 'YOLOv10n Server' : 'Browser TF.js'}), saat ini belum ada objek terdeteksi pada frame kamera.`;
        } else {
            const daftar = latestYoloDetections.map(d => `${d.label} ${Math.round(d.score * 100)} persen`).join(', ');
            jawaban = `AI Vision mendeteksi ${latestYoloDetections.length} objek aktual pada kamera: ${daftar}.`;
        }
    } else if (perintah.includes('sinyal') || perintah.includes('lora')) {
        let rssiTxt = (latestLoRaRSSI !== null && loraConnState === 'LIVE')
            ? `${latestLoRaRSSI} dBm (${latestLoRaQuality}) dengan SNR ${formatAngkaSuara(latestLoRaSNR ?? 0)} desibel, total ${latestLoRaPackets} paket diterima`
            : (loraConnState === 'LOST' ? `terputus atau tidak menerima paket baru, nilai terakhir ${latestLoRaRSSI} dBm` : "belum menerima paket dari gateway LoRa");
        jawaban = `Status radio LoRa Ra-02: ${rssiTxt}.`;
    } else {
        jawaban = `Status saat ini ${currentStatus} dengan tinggi air ${formatAngkaSuara(currentWaterHeightCm)} sentimeter. Ketik "bantuan" untuk melihat daftar lengkap perintah Asisten Pintar.`;
    }

    return jawaban;
}

window.askSmartAssistant = function(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (!isAssistantOpen) window.toggleSmartAssistant(true);

    appendAssistantMessage('user', clean);
    addLog('AI', `Asisten Pintar Masuk: "${clean}"`);
    playVoiceCommandBeep();

    const jawaban = prosesPerintahAsisten(clean);
    if (jawaban) {
        appendAssistantMessage('bot', jawaban);
        addLog('AI', `Asisten Pintar Jawab: "${jawaban}"`);
        setTimeout(() => { bicaraAI(jawaban); }, 120);
    }
};

window.submitAssistantInput = function() {
    const input = document.getElementById('assistant-input');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    window.askSmartAssistant(text);
};

document.getElementById('assistant-input')?.addEventListener('keypress', function(e) {
    if (e.key === 'Enter') window.submitAssistantInput();
});

// ================= 2. PATROLI OTOMATIS SERVO KAMERA (DIKENDALIKAN PENUH OLEH ESP32) =================
function updateAutoSweepUI() {
    const btnHeader = document.getElementById('btn-autosweep');
    const btnMini   = document.getElementById('btn-autosweep-mini');
    const lblServo  = document.getElementById('cam-servo-label');

    if (btnHeader) {
        btnHeader.innerHTML        = isAutoSweep ? `${svgIcon("refresh", "ico ico-xs")} PATROLI: ON` : `${svgIcon("refresh", "ico ico-xs")} PATROLI: OFF`;
        btnHeader.style.background = isAutoSweep ? "#10b981" : "";
        btnHeader.style.color      = isAutoSweep ? "#0f172a" : "#34d399";
    }
    if (btnMini) {
        btnMini.innerHTML        = isAutoSweep ? `${svgIcon("square", "ico ico-xs")} STOP` : `${svgIcon("refresh", "ico ico-xs")} PATROLI`;
        btnMini.style.background = isAutoSweep ? "#10b981" : "rgba(56, 189, 248, 0.16)";
        btnMini.style.color      = isAutoSweep ? "#000" : "#10b981";
    }
    if (lblServo) {
        lblServo.innerText = isAutoSweep
            ? `PATROLI (${cloudPanAngle}° / ${cloudTiltAngle}°)`
            : `${cloudPanAngle}° / ${cloudTiltAngle}°`;
    }
}

window.toggleAutoSweep = function(forceState = null) {
    if (userRole !== 'developer' && forceState === null) return;
    lastLocalCtrlMs = Date.now();
    isAutoSweep = (forceState !== null) ? Boolean(forceState) : !isAutoSweep;
    const swVal = isAutoSweep ? "ON" : "OFF";

    flashPcbLed('tx'); database.ref('kontrol').update({ auto_sweep: swVal });
    kirimKontrolLokalOpsional(`/servo?auto_sweep=${swVal}`);
    updateAutoSweepUI();
    addLog('SRV', isAutoSweep
        ? "🔄 Perintah Patroli Servo (30°–150°) dikirim ke ESP32."
        : "⏹️ Perintah Hentikan Patroli Servo dikirim ke ESP32.");
};

// ================= 3. MODE KAMERA DUAL: CLOUD BASE64 vs LOKAL (/capture) =================
function getActiveCamIP() {
    return ESPCAM_IP || camAutoIP || "";
}

function stopLocalCamLoop() {
    localCamSession++;
    if (localCamTimer) { clearTimeout(localCamTimer); localCamTimer = null; }
    if (localCamWatchdg) { clearTimeout(localCamWatchdg); localCamWatchdg = null; }
    const camEl = document.getElementById('espcam-stream');
    if (camEl) {
        camEl.onload = null;
        camEl.onerror = null;
    }
}

function startLocalCamLoop() {
    const ip = getActiveCamIP();
    const camEl = document.getElementById('espcam-stream');
    if (!ip || !camEl) return;

    stopLocalCamLoop();
    const mySession = localCamSession;
    localCamLastMs = performance.now();
    setText('cam-ip-label', `LOKAL ${ip} (MENGHUBUNGKAN...)`);

    function requestNextFrame() {
        if (!isLocalCamMode || mySession !== localCamSession) return;
        if (localCamWatchdg) clearTimeout(localCamWatchdg);
        localCamWatchdg = setTimeout(requestNextFrame, 2800);
        camEl.src = `http://${ip}/capture?t=${Date.now()}`;
    }

    camEl.onload = function() {
        if (!isLocalCamMode || mySession !== localCamSession) return;
        if (localCamWatchdg) clearTimeout(localCamWatchdg);
        const now = performance.now();
        const fps = (1000 / Math.max(1, now - localCamLastMs)).toFixed(1);
        localCamLastMs = now;
        setText('cam-ip-label', `LOKAL ${ip} (${fps} FPS)`);
        localCamTimer = setTimeout(requestNextFrame, 40);
    };

    camEl.onerror = function() {
        if (!isLocalCamMode || mySession !== localCamSession) return;
        if (localCamWatchdg) clearTimeout(localCamWatchdg);
        setText('cam-ip-label', `LOKAL ${ip} (RECONNECT...)`);
        localCamTimer = setTimeout(requestNextFrame, 500);
    };

    requestNextFrame();
}

function updateCamModeButtonUI() {
    const btn = document.getElementById('btn-cam-mode');
    if (!btn) return;
    if (isLocalCamMode) {
        btn.innerHTML = `${svgIcon("zap", "ico ico-xs")} LOKAL`;
        btn.style.background = "#10b981";
        btn.style.color = "#0f172a";
        btn.style.borderColor = "#10b981";
    } else {
        btn.innerHTML = `${svgIcon("cloud", "ico ico-xs")} CLOUD`;
        btn.style.background = "";
        btn.style.color = "#38bdf8";
        btn.style.borderColor = "rgba(56, 189, 248, 0.45)";
    }
}

window.toggleCamMode = function(forceLocal = null) {
    const targetLocal = (forceLocal !== null) ? Boolean(forceLocal) : !isLocalCamMode;

    if (targetLocal) {
        let ip = getActiveCamIP();
        if (!ip) {
            let inputIP = prompt("IP ESP32-CAM belum terdeteksi dari Firebase. Masukkan IP lokal ESP32-CAM (contoh: 192.168.43.100):", "");
            ip = bersihkanIP(inputIP);
            if (!ip) return;
            ESPCAM_IP = ip;
            localStorage.setItem('aegis_cam_ip', ESPCAM_IP);
        }
        isLocalCamMode = true;
        updateCamModeButtonUI();
        startLocalCamLoop();
        if (window.location.protocol === 'https:') {
            addLog('CAM', `⚡ Mode Lokal aktif (http://${ip}/capture). Jika gambar diblokir HTTPS browser, izinkan Mixed Content atau buka dashboard lokal.`);
        } else {
            addLog('CAM', `⚡ Beralih ke Mode Kamera Lokal langsung: http://${ip}/capture`);
        }
    } else {
        isLocalCamMode = false;
        stopLocalCamLoop();
        updateCamModeButtonUI();
        const camEl = document.getElementById('espcam-stream');
        if (camEl && lastCloudFrame) camEl.src = lastCloudFrame;
        setText('cam-ip-label', lastCloudFrame ? 'CLOUD CAM LIVE' : 'FIREBASE CLOUD CAM');
        addLog('CAM', '☁️ Beralih ke Mode Kamera Cloud Firebase.');
    }
};

// ================= 4. REAL AI OBJECT DETECTION (BROWSER TF.JS + FASTAPI YOLOv10n) =================
let yoloActive         = false;
let yoloEngineMode     = localStorage.getItem('aegis_yolo_engine') || 'browser'; // 'browser' | 'server'
let yoloModel          = null;
let yoloModelLoading   = false;
let yoloBusy           = false;
let yoloLoopTimer      = null;
let yoloLastAlertMs    = 0;
let yoloOffscreen      = null;

function updateYoloButtonsUI() {
    const btnToggle = document.getElementById('btn-yolo-toggle');
    const btnEngine = document.getElementById('btn-yolo-engine');
    const hudBadge  = document.getElementById('yolo-hud-badge');

    if (btnToggle) {
        btnToggle.innerHTML        = yoloActive
            ? `${svgIcon('scan', 'ico ico-xs')} AI DETEKSI: ON`
            : `${svgIcon('scan', 'ico ico-xs')} AI DETEKSI: OFF`;
        btnToggle.style.background = yoloActive ? '#22c55e' : '';
        btnToggle.style.color      = yoloActive ? '#020617' : '#4ade80';
    }
    if (btnEngine) {
        btnEngine.innerHTML = yoloEngineMode === 'server'
            ? `${svgIcon('cpu', 'ico ico-xs')} ENGINE: YOLOv10n`
            : `${svgIcon('cpu', 'ico ico-xs')} ENGINE: BROWSER`;
        btnEngine.style.borderColor = yoloEngineMode === 'server' ? '#38bdf8' : '#c084fc';
        btnEngine.style.color       = yoloEngineMode === 'server' ? '#38bdf8' : '#c084fc';
    }
    if (hudBadge) {
        hudBadge.style.display = yoloActive ? 'block' : 'none';
    }
}

function setYoloHud(text, color = '#4ade80') {
    const hudBadge = document.getElementById('yolo-hud-badge');
    if (!hudBadge) return;
    hudBadge.style.display     = yoloActive ? 'block' : 'none';
    hudBadge.style.color       = color;
    hudBadge.style.borderColor = color;
    hudBadge.innerText         = text;
}

window.toggleYoloEngine = function() {
    yoloEngineMode = (yoloEngineMode === 'browser') ? 'server' : 'browser';
    localStorage.setItem('aegis_yolo_engine', yoloEngineMode);
    updateYoloButtonsUI();
    addLog('AI', yoloEngineMode === 'server'
        ? `Engine AI dialihkan ke Backend FastAPI YOLOv10n (${YOLO_API_URL}).`
        : 'Engine AI dialihkan ke Browser Real-Time AI (TensorFlow.js COCO-SSD).');
    if (yoloActive) {
        clearYoloOverlay();
        scheduleNextYoloTick(120);
    }
};

function clearYoloOverlay() {
    const yCanvas = document.getElementById('yolo-canvas');
    if (yCanvas) yCanvas.innerHTML = '';
    latestYoloDetections = [];
}

// Hitung kotak gambar aktual di dalam #cctv-feed (sinkron object-fit contain/cover + currentCamZoom)
function getRenderedCamRect(camEl, containerEl) {
    const cw = containerEl.clientWidth;
    const ch = containerEl.clientHeight;
    const nw = camEl.naturalWidth || 0;
    const nh = camEl.naturalHeight || 0;
    if (!cw || !ch || !nw || !nh) return null;

    const imgRatio  = nw / nh;
    const contRatio = cw / ch;
    let baseW, baseH;

    if (isCamCoverMode) {
        if (imgRatio > contRatio) { baseH = ch; baseW = ch * imgRatio; }
        else { baseW = cw; baseH = cw / imgRatio; }
    } else {
        if (imgRatio > contRatio) { baseW = cw; baseH = cw / imgRatio; }
        else { baseH = ch; baseW = ch * imgRatio; }
    }

    const drawW = baseW * currentCamZoom;
    const drawH = baseH * currentCamZoom;
    const offX  = (cw - drawW) / 2;
    const offY  = (ch - drawH) / 2;
    return { offX, offY, drawW, drawH, nw, nh, cw, ch };
}

function renderRealYoloBoxes(detections, srcW, srcH) {
    const yCanvas = document.getElementById('yolo-canvas');
    const camEl   = document.getElementById('espcam-stream');
    if (!yCanvas || !camEl) return;

    const rect = getRenderedCamRect(camEl, yCanvas);
    yCanvas.innerHTML = '';
    if (!rect || !Array.isArray(detections) || detections.length === 0) return;

    const scaleX = rect.drawW / (srcW || rect.nw);
    const scaleY = rect.drawH / (srcH || rect.nh);

    const frag = document.createDocumentFragment();
    detections.forEach(det => {
        const [bx, by, bw, bh] = det.bbox;
        const left   = Math.max(0, rect.offX + bx * scaleX);
        const top    = Math.max(0, rect.offY + by * scaleY);
        const width  = Math.min(rect.cw - left, Math.max(14, bw * scaleX));
        const height = Math.min(rect.ch - top, Math.max(14, bh * scaleY));
        if (width <= 4 || height <= 4) return;

        const clsLower = String(det.label || 'objek').toLowerCase();
        const box = document.createElement('div');
        box.className = 'yolo-bbox';
        if (clsLower === 'person' || clsLower === 'orang') {
            box.classList.add('yolo-person');
        } else if (['car', 'motorcycle', 'truck', 'bus', 'boat', 'bicycle'].includes(clsLower)) {
            box.classList.add('yolo-vehicle');
        }
        box.style.left   = `${left.toFixed(1)}px`;
        box.style.top    = `${top.toFixed(1)}px`;
        box.style.width  = `${width.toFixed(1)}px`;
        box.style.height = `${height.toFixed(1)}px`;

        const lbl = document.createElement('div');
        lbl.className = 'yolo-label';
        lbl.textContent = `${String(det.label).toUpperCase()} ${(det.score * 100).toFixed(1)}%`;

        box.appendChild(lbl);
        frag.appendChild(box);
    });
    yCanvas.appendChild(frag);
}

// Ambil frame bersih dari #espcam-stream ke canvas (tanpa merusak tampilan lokal jika CORS ESP32-CAM belum aktif)
async function captureReadableFrameCanvas(camEl) {
    if (!camEl || !camEl.complete || !camEl.naturalWidth || !camEl.naturalHeight) {
        return { error: 'NO_FRAME' };
    }
    if (!yoloOffscreen) yoloOffscreen = document.createElement('canvas');
    const w = camEl.naturalWidth;
    const h = camEl.naturalHeight;
    yoloOffscreen.width  = w;
    yoloOffscreen.height = h;
    const oCtx = yoloOffscreen.getContext('2d');

    // Mode Cloud Base64 (data:image/...) -> langsung bisa dibaca 100% bebas CORS
    if (camEl.src && camEl.src.startsWith('data:')) {
        oCtx.drawImage(camEl, 0, 0, w, h);
        return { canvas: yoloOffscreen, w, h };
    }

    // Mode Lokal HTTP -> fetch dengan CORS agar canvas tidak tainted
    try {
        const resp = await fetch(camEl.src, { mode: 'cors', cache: 'no-store' });
        if (!resp.ok) return { error: 'FETCH_FAIL' };
        const blob = await resp.blob();
        const bmp  = await createImageBitmap(blob);
        yoloOffscreen.width  = bmp.width;
        yoloOffscreen.height = bmp.height;
        oCtx.drawImage(bmp, 0, 0);
        bmp.close();
        return { canvas: yoloOffscreen, w: yoloOffscreen.width, h: yoloOffscreen.height };
    } catch (err) {
        return { error: 'CORS_BLOCKED' };
    }
}

async function ensureBrowserAiModel() {
    if (yoloModel) return yoloModel;
    if (yoloModelLoading) return null;
    if (typeof cocoSsd === 'undefined') {
        setYoloHud('AI: LIBRARY TF.JS BELUM TERMUAT (CEK INTERNET)', '#f87171');
        return null;
    }
    yoloModelLoading = true;
    setYoloHud('AI: MEMUAT MODEL DETEKSI NYATA...', '#fbbf24');
    addLog('AI', 'Memuat model TensorFlow.js COCO-SSD untuk deteksi objek aktual pada kamera...');
    try {
        yoloModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
        addLog('AI', 'Model deteksi objek kamera siap digunakan.');
        return yoloModel;
    } catch (e) {
        setYoloHud('AI: GAGAL MEMUAT MODEL BROWSER', '#f87171');
        addLog('ERR', `Gagal memuat model browser AI: ${e.message || e}`);
        return null;
    } finally {
        yoloModelLoading = false;
    }
}

async function runYoloInferenceStep() {
    if (!yoloActive || yoloBusy) return;
    const camEl = document.getElementById('espcam-stream');
    if (!camEl || !camEl.src || !camEl.naturalWidth) {
        setYoloHud('AI: MENUNGGU FRAME KAMERA...', '#fbbf24');
        clearYoloOverlay();
        return;
    }

    yoloBusy = true;
    try {
        const frameRes = await captureReadableFrameCanvas(camEl);
        if (frameRes.error === 'NO_FRAME') {
            setYoloHud('AI: MENUNGGU FRAME KAMERA...', '#fbbf24');
            clearYoloOverlay();
            return;
        }
        if (frameRes.error === 'CORS_BLOCKED') {
            setYoloHud('AI: MODE LOKAL PERLU HEADER CORS (PAKAI CLOUD CAM)', '#f59e0b');
            clearYoloOverlay();
            return;
        }
        if (frameRes.error) {
            setYoloHud('AI: GAGAL BACA FRAME KAMERA', '#f87171');
            return;
        }

        const t0 = performance.now();
        let detections = [];
        let modelTag   = 'TF.JS';

        if (yoloEngineMode === 'server') {
            modelTag = 'YOLOv10n';
            const frameDataUrl = frameRes.canvas.toDataURL('image/jpeg', 0.8);
            const res = await fetch(YOLO_API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    image: frameDataUrl,
                    conf: YOLO_CONF_MIN
                })
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            if (json.error) {
                setYoloHud(`YOLOv10n: ${json.error}`, '#f59e0b');
                clearYoloOverlay();
                return;
            }
            detections = (json.detections || []).map(d => ({
                label: d.label,
                score: Number(d.score) || 0,
                bbox: d.bbox // [x, y, w, h] piksel
            }));
            latestYoloMs = Math.round(json.inference_ms || (performance.now() - t0));
        } else {
            const model = await ensureBrowserAiModel();
            if (!model) return;
            const preds = await model.detect(frameRes.canvas, 12, YOLO_CONF_MIN);
            detections = preds.map(p => ({
                label: p.class,
                score: p.score,
                bbox: p.bbox // [x, y, w, h] piksel
            }));
            latestYoloMs = Math.round(performance.now() - t0);
        }

        latestYoloDetections = detections;
        renderRealYoloBoxes(detections, frameRes.w, frameRes.h);

        if (detections.length > 0) {
            const hasPerson = detections.some(d => String(d.label).toLowerCase() === 'person');
            setYoloHud(
                `${modelTag} LIVE • ${detections.length} OBJEK (${latestYoloMs}ms)`,
                hasPerson && currentStatus === 'BAHAYA' ? '#f87171' : '#4ade80'
            );
            // Peringatan khusus jika orang terdeteksi di kamera saat status BAHAYA (throttle 25 detik)
            if (hasPerson && currentStatus === 'BAHAYA' && (Date.now() - yoloLastAlertMs) > 25000) {
                yoloLastAlertMs = Date.now();
                addLog('ERR', `AI CAMERA ALERT: Terdeteksi ORANG di area pantauan saat status BAHAYA!`);
                bicaraAI('Perhatian. Kamera mendeteksi keberadaan orang di area genangan saat status bahaya.');
            }
        } else {
            setYoloHud(`${modelTag} LIVE • 0 OBJEK (${latestYoloMs}ms)`, '#38bdf8');
        }
    } catch (err) {
        if (yoloEngineMode === 'server') {
            setYoloHud('YOLOv10n SERVER OFFLINE — JALANKAN main.py / GANTI BROWSER', '#f87171');
            addLog('ERR', `Backend YOLOv10n tidak terjangkau (${YOLO_API_URL}). Jalankan main.py atau klik ENGINE: BROWSER.`);
        } else {
            setYoloHud('AI VISION ERROR — MENCOBA ULANG...', '#f59e0b');
        }
    } finally {
        yoloBusy = false;
    }
}

function scheduleNextYoloTick(delayMs = null) {
    if (yoloLoopTimer) { clearTimeout(yoloLoopTimer); yoloLoopTimer = null; }
    if (!yoloActive) return;
    const interval = delayMs !== null ? delayMs : (yoloEngineMode === 'server' ? 700 : 350);
    yoloLoopTimer = setTimeout(async () => {
        await runYoloInferenceStep();
        scheduleNextYoloTick();
    }, interval);
}

window.toggleYolo = function() {
    yoloActive = !yoloActive;
    const yCanvas = document.getElementById('yolo-canvas');
    if (yoloLoopTimer) { clearTimeout(yoloLoopTimer); yoloLoopTimer = null; }

    updateYoloButtonsUI();
    if (!yCanvas) return;

    if (yoloActive) {
        yCanvas.style.display = 'block';
        playBeep(1400, 'sine', 0.14, 0.05);
        setYoloHud(yoloEngineMode === 'server' ? 'YOLOv10n: MENGHUBUNGKAN SERVER...' : 'AI: MENYIAPKAN DETEKSI...', '#fbbf24');
        addLog('AI', yoloEngineMode === 'server'
            ? `Mengaktifkan deteksi objek NYATA via Backend YOLOv10n (${YOLO_API_URL})...`
            : 'Mengaktifkan deteksi objek NYATA di browser (TensorFlow.js COCO-SSD)...');
        scheduleNextYoloTick(100);
    } else {
        yCanvas.style.display = 'none';
        clearYoloOverlay();
        addLog('AI', 'Deteksi objek AI kamera dinonaktifkan.');
    }
};

// ================= 5. KONTROL DASHBOARD, SIMULASI, SERVO, MODE SISTEM & RELAY =================
window.switchSubMenu = function(menuName) {
    const vOver  = document.getElementById('view-overview');
    const vPower = document.getElementById('view-power');
    const vLogs  = document.getElementById('view-logs');
    if (vOver)  vOver.style.display  = (menuName === 'overview') ? 'grid' : 'none';
    if (vPower) vPower.style.display = (menuName === 'power')    ? 'grid' : 'none';
    if (vLogs)  vLogs.style.display  = (menuName === 'logs')     ? 'block' : 'none';

    document.getElementById('tab-btn-overview')?.classList.toggle('active', menuName === 'overview');
    document.getElementById('tab-btn-power')?.classList.toggle('active', menuName === 'power');
    document.getElementById('tab-btn-logs')?.classList.toggle('active', menuName === 'logs');

    if (menuName === 'overview' && map) {
        setTimeout(() => { map.invalidateSize(); }, 200);
    }
    if (menuName === 'power' && powerVoltageChart && powerCurrentChart) {
        setTimeout(() => {
            powerVoltageChart.resize(); powerVoltageChart.update();
            powerCurrentChart.resize(); powerCurrentChart.update();
        }, 150);
    }
};

window.toggleDeck = function() {
    if (userRole !== 'developer') return;
    document.getElementById('control-deck')?.classList.toggle('open');
    playBeep(1200, 'square', 0.1);
};

window.updateSimValue = function(val) {
    const num = toNum(val, 0);
    setText('sim-val', num.toFixed(1));
    playBeep(400 + num * 15, 'sine', 0.05, 0.01);
};

window.pushSimData = function(val) {
    if (userRole !== 'developer') return;
    let tinggiCm = Math.max(0, Math.min(TINGGI_DASAR_CM, toNum(val, 0)));
    let jarakCm  = Number((TINGGI_DASAR_CM - tinggiCm).toFixed(1));
    let stat     = jarakCm <= BATAS_BAHAYA_CM ? "BAHAYA" : (jarakCm <= BATAS_WASPADA_CM ? "WASPADA" : "AMAN");
    let pct      = hitungWaterPctSimulasi(tinggiCm);
    let timeStr  = new Date().toLocaleTimeString('id-ID', { hour12: false });
    let lastLog  = globalHistory.length > 0 ? globalHistory[globalHistory.length - 1] : latestNodeData;

    const payload = {
        device_id: "NODE-SIM-1",
        status: stat,
        temperature: Number((28 + Math.random() * 2).toFixed(1)),
        timestamp: timeStr,
        water_level: pct,
        water_level_pct: pct,
        water_height_cm: Number(tinggiCm.toFixed(1)),
        distance_cm: jarakCm,
        flow_rate_lpm: stat === "BAHAYA" ? 12.5 : 0.0,
        mass_flow_kgs: stat === "BAHAYA" ? 0.21 : 0.0,
        solar_v: toNum(lastLog?.solar_v, 14.2),
        solar_i: toNum(lastLog?.solar_i, 310),
        solar_p: toNum(lastLog?.solar_p, 4402),
        batt_v: toNum(lastLog?.batt_v, 12.4),
        batt_i: toNum(lastLog?.batt_i, 190),
        batt_p: toNum(lastLog?.batt_p, 2356),
        batt_pct: toNum(lastLog?.batt_pct, 94),
        charge_mode: relayCH4_Charge,
        ats_mode: isAutoATS ? "AUTO" : "MANUAL",
        system_mode: isAutoSensorMode ? "AUTO" : "MANUAL",
        pump_active: (isAutoSensorMode ? (relayCH1_Pump || stat === "BAHAYA") : relayCH1_Pump) ? "ON" : "OFF",
        alarm_active: (isAutoSensorMode ? (relayCH2_Alarm || stat === "BAHAYA") : relayCH2_Alarm) ? "ON" : "OFF",
        lamp_orange: (isAutoSensorMode ? (relayCH3_Lamp || stat === "WASPADA") : relayCH3_Lamp) ? "ON" : "OFF"
    };

    database.ref('sensor/logs').push(payload);
    database.ref('aegis_node').update(payload);
    addLog('SYS', `🧪 SIMULASI: Tinggi Air ${tinggiCm.toFixed(1)} cm / Jarak ${jarakCm.toFixed(1)} cm (${pct}% - ${stat})`);
};

function updateATSButtonsUI() {
    const modeStr   = isAutoATS ? "AUTO" : "MANUAL";
    const btnAuto   = document.getElementById('btn-ats-auto');
    const btnManual = document.getElementById('btn-ats-manual');
    const badgeATS  = document.getElementById('ats-status-badge');
    const topATS    = document.getElementById('top-ats-stat');

    if (btnAuto && btnManual) {
        btnAuto.style.background   = isAutoATS ? 'var(--aman)' : '';
        btnAuto.style.color        = isAutoATS ? '#ffffff' : 'var(--primary)';
        btnManual.style.background = !isAutoATS ? 'var(--waspada)' : '';
        btnManual.style.color      = !isAutoATS ? '#ffffff' : 'var(--primary)';
    }
    if (badgeATS) {
        badgeATS.innerText = isAutoATS ? `AUTO CUTOVER (<${ATS_CUTOVER_V.toFixed(1)}V)` : 'MANUAL OVERRIDE';
        badgeATS.className = isAutoATS ? 'badge bg-aman' : 'badge bg-waspada';
    }
    if (topATS) {
        topATS.innerText   = modeStr;
        topATS.style.color = isAutoATS ? '#a7f3d0' : '#fde047';
    }
}

window.setATSMode = function(enableAuto) {
    if (userRole !== 'developer') return;
    lastLocalCtrlMs = Date.now();
    isAutoATS = Boolean(enableAuto);
    let modeStr = isAutoATS ? "AUTO" : "MANUAL";
    flashPcbLed('tx'); database.ref('kontrol').update({ ats_mode: modeStr });
    kirimKontrolLokalOpsional(`/relay?ats=${modeStr}`);
    updateATSButtonsUI();
    addLog('PWR', `🤖 Smart ATS diatur ke mode: ${modeStr}`);
};

function updateSystemModeUI() {
    const btnSys   = document.getElementById('btn-sys-mode');
    const badgeSys = document.getElementById('badge-sys-mode');
    const topSys   = document.getElementById('top-sys-mode');

    if (btnSys && badgeSys) {
        if (isAutoSensorMode) {
            badgeSys.innerText       = "AUTO SENSOR";
            btnSys.style.borderColor = "var(--aman)";
            btnSys.style.background  = "var(--aman)";
            btnSys.style.color       = "#ffffff";
        } else {
            badgeSys.innerText       = "MANUAL OVERRIDE";
            btnSys.style.borderColor = "var(--waspada)";
            btnSys.style.background  = "var(--waspada)";
            btnSys.style.color       = "#ffffff";
        }
    }
    if (topSys) {
        topSys.innerText   = isAutoSensorMode ? "AUTO" : "MANUAL";
        topSys.style.color = isAutoSensorMode ? "#d1fae5" : "#fde047";
    }
    const hdrSys = document.getElementById("hdr-sys-mode");
    if (hdrSys) {
        hdrSys.innerText   = isAutoSensorMode ? "AUTO" : "MANUAL";
        hdrSys.style.color = isAutoSensorMode ? "#4ade80" : "#fde047";
    }
}

window.toggleSystemMode = function(forceAuto = null) {
    if (userRole !== 'developer') return;
    lastLocalCtrlMs = Date.now();
    isAutoSensorMode = (forceAuto !== null) ? Boolean(forceAuto) : !isAutoSensorMode;
    const modeStr = isAutoSensorMode ? "AUTO" : "MANUAL";
    flashPcbLed('tx'); database.ref('kontrol').update({ system_mode: modeStr });
    kirimKontrolLokalOpsional(`/relay?sys=${modeStr}`);
    updateSystemModeUI();
    addLog('SYS', `⚙️ Mode Kendali Sistem diatur ke: ${isAutoSensorMode ? 'AUTO SENSOR' : 'MANUAL'}`);
};

window.simulateBatteryVoltage = function(simBattV) {
    if (userRole !== 'developer') return;
    const battVal = toNum(simBattV, 12.0);
    let lastLog = globalHistory.length > 0 ? globalHistory[globalHistory.length - 1] : latestNodeData;
    let timeStr = new Date().toLocaleTimeString('id-ID', { hour12: false });
    let sV      = toNum(lastLog?.solar_v, 14.2);
    let sI      = toNum(lastLog?.solar_i, 320);
    let bI      = battVal < ATS_CUTOVER_V ? 450 : 210;
    let bPct    = Math.max(0, Math.min(100, Math.round(((battVal - 6.0) / (12.8 - 6.0)) * 100)));
    let newChg  = relayCH4_Charge;

    if (isAutoATS) {
        if (battVal < ATS_CUTOVER_V) newChg = "ADAPTOR";
        else if (battVal >= ATS_RECOVER_V) newChg = "SOLAR";
        window.toggleChargeMode(newChg);
    }

    const payload = {
        device_id: "NODE-SIM-1",
        timestamp: timeStr,
        status: currentStatus,
        water_level: currentWaterPct,
        water_level_pct: currentWaterPct,
        water_height_cm: currentWaterHeightCm,
        distance_cm: Number(Math.max(0, TINGGI_DASAR_CM - currentWaterHeightCm).toFixed(1)),
        temperature: toNum(lastLog?.temperature, 28.5),
        flow_rate_lpm: toNum(lastLog?.flow_rate_lpm, 0),
        mass_flow_kgs: toNum(lastLog?.mass_flow_kgs, 0),
        solar_v: sV,
        solar_i: sI,
        solar_p: Math.round(sV * sI),
        batt_v: battVal,
        batt_i: bI,
        batt_p: Math.round(battVal * bI),
        batt_pct: bPct,
        charge_mode: newChg,
        ats_mode: isAutoATS ? "AUTO" : "MANUAL"
    };

    database.ref('sensor/logs').push(payload);
    database.ref('aegis_node').update(payload);
    addLog('PWR', `🧪 Simulasi Tegangan Aki: ${battVal.toFixed(2)}V -> Mode Charge: ${newChg}`);
};

window.moveCam = function(direction) {
    if (userRole !== 'developer') return;
    lastLocalCtrlMs = Date.now();
    if (isAutoSweep && (direction === 'left' || direction === 'right' || direction === 'center')) {
        isAutoSweep = false;
    }
    if (direction === 'left')   cloudPanAngle  = Math.min(180, cloudPanAngle + SERVO_STEP);
    if (direction === 'right')  cloudPanAngle  = Math.max(0, cloudPanAngle - SERVO_STEP);
    if (direction === 'up')     cloudTiltAngle = Math.min(180, cloudTiltAngle + SERVO_STEP);
    if (direction === 'down')   cloudTiltAngle = Math.max(0, cloudTiltAngle - SERVO_STEP);
    if (direction === 'center') { cloudPanAngle = 90; cloudTiltAngle = 90; }

    flashPcbLed('tx'); database.ref('kontrol').update({
        pan: cloudPanAngle,
        tilt: cloudTiltAngle,
        auto_sweep: isAutoSweep ? "ON" : "OFF"
    });
    kirimKontrolLokalOpsional(`/servo?pan=${cloudPanAngle}&tilt=${cloudTiltAngle}`);
    updateAutoSweepUI();
    addLog('SRV', `☁️ Servo -> X(Pan): ${cloudPanAngle}° | Y(Tilt): ${cloudTiltAngle}°`);
};

function syncTestAlarmSound() {
    if (relayCH2_Alarm) {
        document.body.classList.add('danger-mode');
        if (!testAlarmLoop) {
            playBeep(2000, 'square', 0.4, 0.12);
            testAlarmLoop = setInterval(() => { playBeep(1800, 'sawtooth', 0.25, 0.08); }, 1200);
        }
    } else {
        if (currentStatus !== 'BAHAYA') document.body.classList.remove('danger-mode');
        if (testAlarmLoop) { clearInterval(testAlarmLoop); testAlarmLoop = null; }
    }
}

function updateRelayButtonsUI() {
    const pumpOn  = isAutoSensorMode ? (actualPumpActive || relayCH1_Pump) : relayCH1_Pump;
    const alarmOn = isAutoSensorMode ? (actualAlarmActive || relayCH2_Alarm) : relayCH2_Alarm;
    const lampOn  = isAutoSensorMode ? (actualLampActive || relayCH3_Lamp) : relayCH3_Lamp;

    const btn1 = document.getElementById('btn-relay-ch1');
    const bdg1 = document.getElementById('badge-ch1');
    if (btn1 && bdg1) {
        bdg1.innerText = relayCH1_Pump ? "ON" : ((isAutoSensorMode && actualPumpActive) ? "ON (AUTO)" : "OFF");
        btn1.style.background = pumpOn ? "var(--primary)" : "";
        btn1.style.color      = pumpOn ? "#ffffff" : "var(--primary)";
    }
    setText('top-pump-stat', pumpOn ? "ON" : "OFF");

    const pBig = document.getElementById('top-pump-big');
    if (pBig) {
        pBig.innerText   = pumpOn ? "POMPA: AKTIF" : "POMPA: STANDBY";
        pBig.style.color = pumpOn ? "#fde047" : "#ffffff";
    }

    const pStatusTxt = document.getElementById('pump-status-text');
    if (pumpOn) {
        document.getElementById('pump-icon')?.classList.add('active');
        document.getElementById('flow-bar')?.classList.add('active');
        setText('pump-status-text', relayCH1_Pump ? 'RELAY CH1: ACTIVE (MANUAL)' : 'RELAY CH1: ACTIVE (AUTO)');
        if (pStatusTxt) pStatusTxt.style.color = 'var(--primary)';
    } else {
        document.getElementById('pump-icon')?.classList.remove('active');
        if (toNum(document.getElementById('yf-flowrate')?.innerText, 0) <= 0) {
            document.getElementById('flow-bar')?.classList.remove('active');
        }
        setText('pump-status-text', 'RELAY CH1: STANDBY');
        if (pStatusTxt) pStatusTxt.style.color = 'var(--text-muted)';
    }

    const btn2 = document.getElementById('btn-relay-ch2');
    const bdg2 = document.getElementById('badge-ch2');
    if (btn2 && bdg2) {
        bdg2.innerText = relayCH2_Alarm ? "ON" : ((isAutoSensorMode && actualAlarmActive) ? "ON (AUTO)" : "OFF");
        btn2.style.background = alarmOn ? "var(--bahaya)" : "";
        btn2.style.color      = alarmOn ? "#ffffff" : "var(--bahaya)";
    }
    const topAlarm = document.getElementById('top-alarm-stat');
    if (topAlarm) {
        topAlarm.innerText   = alarmOn ? "ON" : "OFF";
        topAlarm.style.color = alarmOn ? "#fecaca" : "#ffffff";
    }

    const btn3 = document.getElementById('btn-relay-ch3');
    const bdg3 = document.getElementById('badge-ch3');
    if (btn3 && bdg3) {
        bdg3.innerText = relayCH3_Lamp ? "ON" : ((isAutoSensorMode && actualLampActive) ? "ON (AUTO)" : "OFF");
        btn3.style.background = lampOn ? "var(--waspada)" : "";
        btn3.style.color      = lampOn ? "#ffffff" : "var(--waspada)";
    }
    const topLamp = document.getElementById('top-lamp-stat');
    if (topLamp) {
        topLamp.innerText   = lampOn ? "ON" : "OFF";
        topLamp.style.color = lampOn ? "#fde047" : "#ffffff";
    }

    const btn4   = document.getElementById('btn-relay-ch4');
    const bdg4   = document.getElementById('badge-ch4');
    const topChg = document.getElementById('top-charge-mode');
    const atsSrc = document.getElementById('ats-curr-source');
    if (btn4 && bdg4) {
        if (relayCH4_Charge === "ADAPTOR") {
            bdg4.innerText = "ADAPTOR";
            btn4.style.borderColor = "var(--ai-accent)";
            btn4.style.color       = "#ffffff";
            btn4.style.background  = "var(--ai-accent)";
            if (topChg) { topChg.innerText = "ADAPTOR DC"; topChg.style.color = "#fde047"; }
            if (atsSrc) { atsSrc.innerText = "ADAPTOR"; atsSrc.style.color = "var(--ai-accent)"; }
            const hdrChgA = document.getElementById("hdr-charge-mode");
            if (hdrChgA) { hdrChgA.innerText = "ADAPTOR"; hdrChgA.style.color = "#fde047"; }
        } else {
            bdg4.innerText = "SOLAR";
            btn4.style.borderColor = "var(--aman)";
            btn4.style.color       = "var(--aman)";
            btn4.style.background  = "";
            if (topChg) { topChg.innerText = "SOLAR PANEL"; topChg.style.color = "#ffffff"; }
            if (atsSrc) { atsSrc.innerText = "SOLAR"; atsSrc.style.color = "var(--aman)"; }
            const hdrChgS = document.getElementById("hdr-charge-mode");
            if (hdrChgS) { hdrChgS.innerText = "SOLAR"; hdrChgS.style.color = "#4ade80"; }
        }
    }
}

window.setRelayChannel = function(channel, targetOn) {
    if (userRole !== 'developer') return;
    lastLocalCtrlMs = Date.now();
    const st = targetOn ? "ON" : "OFF";
    if (channel === 1) {
        relayCH1_Pump = targetOn;
        flashPcbLed('tx'); database.ref('kontrol').update({ pompa: st });
        kirimKontrolLokalOpsional(`/relay?ch=1&val=${st}`);
        addLog('TST', `🚰 RELAY CH1 (Pompa): ${st}`);
    } else if (channel === 2) {
        relayCH2_Alarm = targetOn;
        flashPcbLed('tx'); database.ref('kontrol').update({ alarm: st });
        kirimKontrolLokalOpsional(`/relay?ch=2&val=${st}`);
        if (relayCH2_Alarm) bicaraAI("Pengujian sistem alarm sirine diaktifkan.");
        syncTestAlarmSound();
        addLog('TST', `🚨 RELAY CH2 (Alarm): ${st}`);
    } else if (channel === 3) {
        relayCH3_Lamp = targetOn;
        flashPcbLed('tx'); database.ref('kontrol').update({ lampu: st });
        kirimKontrolLokalOpsional(`/relay?ch=3&val=${st}`);
        addLog('TST', `🟠 RELAY CH3 (Lampu Waspada): ${st}`);
    }
    updateRelayButtonsUI();
};

window.toggleRelayTest = function(channel) {
    if (userRole !== 'developer') return;
    if (channel === 1) window.setRelayChannel(1, !relayCH1_Pump);
    else if (channel === 2) window.setRelayChannel(2, !relayCH2_Alarm);
    else if (channel === 3) window.setRelayChannel(3, !relayCH3_Lamp);
};

window.toggleChargeMode = function(forceMode = null) {
    if (userRole !== 'developer' && !forceMode) return;
    lastLocalCtrlMs = Date.now();
    relayCH4_Charge = forceMode ? forceMode : ((relayCH4_Charge === "SOLAR") ? "ADAPTOR" : "SOLAR");
    flashPcbLed('tx'); database.ref('kontrol').update({ charge_mode: relayCH4_Charge });
    kirimKontrolLokalOpsional(`/relay?ch=4&val=${relayCH4_Charge}`);
    addLog('PWR', `⚡ RELAY CH4 (Sumber Charge): MODE ${relayCH4_Charge}`);
    updateRelayButtonsUI();
};

function updateFlashUI() {
    const levels  = ['OFF', 'LOW (30%)', 'MED (60%)', 'MAX (100%)'];
    const lvlText = levels[localFlashStep] || 'OFF';
    const btnFlash = document.getElementById('btn-flash');
    if (btnFlash) {
        btnFlash.innerHTML = `${svgIcon("lightbulb", "ico ico-xs")} FLASH: ${lvlText}`;
        btnFlash.style.background = localFlashStep > 0 ? '#facc15' : '';
        btnFlash.style.color = localFlashStep > 0 ? '#0f172a' : '#facc15';
    }
    setText('cam-flash-badge', lvlText);
}

window.toggleFlashLED = function(customAction = 'flash') {
    if (userRole !== 'developer') return;
    if (customAction === 'flash_on') localFlashStep = 3;
    else if (customAction === 'flash_off') localFlashStep = 0;
    else localFlashStep = (localFlashStep + 1) % 4;

    updateFlashUI();
    flashPcbLed('tx'); database.ref('kontrol').update({ cam_flash: localFlashStep });

    const ip = getActiveCamIP();
    if (isLocalCamMode && ip) {
        fetch(`http://${ip}/flash?level=${localFlashStep}`).catch(() => {});
    }
    addLog('CAM', `💡 Lampu Flash ESP32-CAM diatur ke Level ${localFlashStep}`);
};

window.adjustZoom = function(delta) {
    currentCamZoom = Math.min(3.0, Math.max(0.5, Number((currentCamZoom + toNum(delta, 0)).toFixed(1))));
    const camEl = document.getElementById('espcam-stream');
    if (camEl) camEl.style.transform = `scale(${currentCamZoom})`;
    setText('cam-zoom-label', `${currentCamZoom.toFixed(1)}x`);
    if (yoloActive && latestYoloDetections.length) renderRealYoloBoxes(latestYoloDetections);
};

window.resetZoom = function() {
    currentCamZoom = 1.0;
    const camEl = document.getElementById('espcam-stream');
    if (camEl) camEl.style.transform = `scale(1.0)`;
    setText('cam-zoom-label', `1.0x`);
    if (yoloActive && latestYoloDetections.length) renderRealYoloBoxes(latestYoloDetections);
};

window.toggleCamFit = function() {
    isCamCoverMode = !isCamCoverMode;
    const camEl = document.getElementById('espcam-stream');
    if (camEl) camEl.style.objectFit = isCamCoverMode ? 'cover' : 'contain';
    setHTML('btn-fit', isCamCoverMode ? `${svgIcon('frame', 'ico ico-xs')} FIT LAYAR` : `${svgIcon('frame', 'ico ico-xs')} FULL SENSOR`);
    if (yoloActive && latestYoloDetections.length) renderRealYoloBoxes(latestYoloDetections);
};

window.changeCamIPPrompt = function() {
    if (userRole !== 'developer') return;
    let current = getActiveCamIP();
    let inputIP = prompt("Masukkan IP Lokal ESP32-CAM (contoh: 192.168.43.100) atau kosongkan untuk auto-detect dari Firebase:", current);
    if (inputIP === null) return;

    let cleanIP = bersihkanIP(inputIP);
    if (cleanIP !== "") {
        ESPCAM_IP = cleanIP;
        localStorage.setItem('aegis_cam_ip', ESPCAM_IP);
        addLog('CAM', `⚙️ IP Lokal ESP32-CAM disimpan: ${ESPCAM_IP}`);
        window.toggleCamMode(true);
    } else {
        localStorage.removeItem('aegis_cam_ip');
        ESPCAM_IP = "";
        addLog('CAM', '⚙️ IP manual dihapus, memakai auto-detect Firebase.');
        if (isLocalCamMode) startLocalCamLoop();
    }
};

window.toggleFullscreenCam = function() {
    const camBox = document.getElementById('cctv-feed');
    if (camBox && !document.fullscreenElement) {
        camBox.requestFullscreen().catch(() => {});
    } else if (document.fullscreenElement) {
        document.exitFullscreen();
    }
};

// ================= ROLE KEAMANAN & PENGGUNA ONLINE =================
function setDevElementsVisible(visible) {
    document.querySelectorAll('.dev-only').forEach(el => {
        if (el.dataset.origDisplay === undefined) {
            el.dataset.origDisplay = el.style.display || '';
        }
        el.style.display = visible ? el.dataset.origDisplay : 'none';
    });
}

function setupPresence(name, role) {
    let listRef = database.ref('presence');
    let userRef = listRef.push();
    let amOnline = database.ref('.info/connected');

    amOnline.on('value', snapshot => {
        if (snapshot.val()) {
            userRef.onDisconnect().remove();
            userRef.set({
                name: name,
                role: role,
                login_time: new Date().toLocaleTimeString('id-ID', { hour12: false })
            });
        }
    });

    listRef.on('value', snap => {
        let count = 0;
        let html = `<div style="font-weight:bold; color:var(--primary); border-bottom:1px solid var(--glass-border); padding-bottom:4px; margin-bottom:6px;">PENGGUNA AKTIF:</div>`;
        snap.forEach(child => {
            count++;
            let u = child.val();
            let badgeColor = u.role === 'developer' ? '#34d399' : '#38bdf8';
            let roleLabel  = u.role === 'developer' ? 'DEV' : 'VIEW';
            html += `<div style="display:flex; justify-content:space-between; align-items:center; padding:3px 0;">
                <span style="display:inline-flex; align-items:center; gap:6px;"><span class="live-pulse-dot" style="width:6px; height:6px;"></span> ${u.name}</span>
                <span style="font-size:9px; padding:1px 5px; border-radius:4px; border:1px solid ${badgeColor}; color:${badgeColor};">${roleLabel}</span>
            </div>`;
        });
        setText('online-count', count);
        setHTML('online-list', html);
    });
}

document.getElementById('pass-input')?.addEventListener('keypress', function(e) {
    if (e.key === 'Enter') window.verifyLogin();
});

window.verifyLogin = function() {
    if (loginSubmitted) return;
    let rawName = document.getElementById('user-name')?.value.trim() || "Operator";
    let pass    = document.getElementById('pass-input')?.value.toLowerCase().trim() || "";

    if (pass === 'admin' || pass === 'dev2026' || pass === 'aegis2026') {
        userRole = 'developer';
        userName = rawName;
        setDevElementsVisible(true);
        const rBadge = document.getElementById('role-badge');
        if (rBadge) { rBadge.innerText = 'DEVELOPER'; rBadge.className = 'badge bg-aman'; }
    } else if (pass === 'tamu' || pass === 'viewer') {
        userRole = 'viewer';
        userName = rawName;
        setDevElementsVisible(false);
        const rBadge = document.getElementById('role-badge');
        if (rBadge) { rBadge.innerText = 'VIEWER'; rBadge.className = 'badge bg-waspada'; }
    } else {
        playBeep(200, 'sawtooth', 0.3, 0.1);
        const err = document.getElementById('login-error');
        if (err) err.style.display = 'block';
        const pIn = document.getElementById('pass-input');
        if (pIn) pIn.value = '';
        return;
    }

    loginSubmitted = true;
    playBeep(1000, 'square', 0.2, 0.1);
    const lScr = document.getElementById('login-screen');
    if (lScr) lScr.style.opacity = '0';
    setTimeout(() => {
        if (lScr) lScr.style.visibility = 'hidden';
        setupPresence(userName, userRole);
        startBootSequence();
    }, 600);
};

// ================= ANIMASI AIR, CUACA, & PETA =================
let fluidOffset = 0;
let fluidColor  = 'rgba(255, 255, 255, 0.28)';
function renderFluid() {
    const fCanvas = document.getElementById('fluid-canvas');
    if (!fCanvas || !fCanvas.parentElement) return;
    const fCtx = fCanvas.getContext('2d');
    const pw = fCanvas.parentElement.clientWidth;
    const ph = fCanvas.parentElement.clientHeight;
    if (pw > 0 && ph > 0) {
        fCanvas.width  = pw;
        fCanvas.height = ph;
        fCtx.clearRect(0, 0, fCanvas.width, fCanvas.height);

        let ratio = Math.max(0, Math.min(1, currentWaterHeightCm / TINGGI_DASAR_CM));
        let fluidHeight = fCanvas.height - (ratio * fCanvas.height);
        if (fluidHeight < 14) fluidHeight = 14;
        if (fluidHeight > fCanvas.height) fluidHeight = fCanvas.height;

        fCtx.beginPath();
        fCtx.moveTo(0, fCanvas.height);
        for (let x = 0; x <= fCanvas.width; x += 5) {
            let y = fluidHeight + Math.sin((x + fluidOffset) * 0.03) * 6 + Math.cos((x + fluidOffset * 1.5) * 0.05) * 4;
            fCtx.lineTo(x, y);
        }
        fCtx.lineTo(fCanvas.width, fCanvas.height);
        fCtx.fillStyle = fluidColor;
        fCtx.fill();
        fluidOffset += 2.5;
    }
    requestAnimationFrame(renderFluid);
}

let rxLedTimer = null;
let txLedTimer = null;
function flashPcbLed(type) {
    const el = document.getElementById(type === 'tx' ? 'led-tx' : 'led-rx');
    if (!el) return;
    el.classList.add('active');
    if (type === 'tx') {
        if (txLedTimer) clearTimeout(txLedTimer);
        txLedTimer = setTimeout(() => el.classList.remove('active'), 260);
    } else {
        if (rxLedTimer) clearTimeout(rxLedTimer);
        rxLedTimer = setTimeout(() => el.classList.remove('active'), 260);
    }
}
function simulatePCB() {
    // LED TX/RX sekarang menyala AKTUAL saat menerima data (RX) atau mengirim perintah kontrol (TX)
}

function startBootSequence() {
    const bScr = document.getElementById('boot-screen');
    if (bScr) { bScr.style.visibility = 'visible'; bScr.style.opacity = '1'; }
    const bootLog = document.getElementById('boot-log');
    const messages = [
        `> OTORISASI BERHASIL: ${userName.toUpperCase()} [${userRole.toUpperCase()}]`,
        "> MENGHUBUNGKAN KE /aegis_node, /lora_gateway & /sensor/logs...",
        "> MENGAKTIFKAN DUAL CAMERA (CLOUD + LOKAL) & ASISTEN PINTAR (SUARA AKTIF)...",
        "> SINKRONISASI HMI KINCO, DUAL INA219 (0x41 & 0x40) & SMART ATS (<7V)...",
        "> SISTEM A.E.G.I.S SMART CLOUD SIAP."
    ];
    let i = 0;
    let bootInterval = setInterval(() => {
        if (i < messages.length) {
            if (bootLog) bootLog.innerHTML += messages[i] + "<br>";
            playBeep(450 + (i * 100), 'sine', 0.05, 0.02);
            i++;
        } else {
            clearInterval(bootInterval);
            setTimeout(() => {
                playBeep(1400, 'sine', 0.25, 0.08);
                if (bScr) bScr.style.opacity = '0';
                setTimeout(() => {
                    if (bScr) bScr.style.visibility = 'hidden';
                    const dCore = document.getElementById('dashboard-core');
                    if (dCore) dCore.style.display = 'block';
                    setTimeout(() => {
                        if (dCore) dCore.style.opacity = '1';
                        systemBooted = true;
                        setText('cam-ip-label', 'FIREBASE CLOUD CAM');
                        initMapsAndCharts();
                        startFirebaseListeners();
                        renderFluid();
                        simulatePCB();
                        bootCompletedAtMs = Date.now();
                        applySiteConfigToUI(false);
                        startOfflineWatchdog();
                        updateAssistantUI();
                        bicaraAI(`Selamat datang ${userName}. Dashboard pemantauan pintar siap beroperasi.`);
                    }, 100);
                }, 500);
            }, 250);
        }
    }, 250);
}

let isDarkMode      = false;
let isSatelliteMode = true;
var mapTilesSatellite = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
var mapTilesStreet    = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
var currentTileLayer;

let KALIDERES_LAT = Number(SITE_CONFIG.lat);
let KALIDERES_LNG = Number(SITE_CONFIG.lng);
let POSKO_LAT     = Number(SITE_CONFIG.poskoLat);
let POSKO_LNG     = Number(SITE_CONFIG.poskoLng);
let HULU_LAT      = Number((KALIDERES_LAT - 0.0106).toFixed(5));
let HULU_LNG      = Number((KALIDERES_LNG - 0.0072).toFixed(5));
let HILIR_LAT     = Number((KALIDERES_LAT + 0.0094).toFixed(5));
let HILIR_LNG     = Number((KALIDERES_LNG + 0.0128).toFixed(5));

window.toggleMapLayer = function() {
    if (!map) return;
    isSatelliteMode = !isSatelliteMode;
    map.removeLayer(currentTileLayer);
    const btnMap = document.getElementById('btn-map-mode');
    if (isSatelliteMode) {
        currentTileLayer = L.tileLayer(mapTilesSatellite, { maxZoom: 19, attribution: 'Esri Satellite | A.E.G.I.S' }).addTo(map);
        if (btnMap) btnMap.innerHTML = `${svgIcon('map', 'ico ico-sm')} MODE JALAN`;
        addLog('MAP', 'Beralih ke Citra Satelit Real-View.');
    } else {
        currentTileLayer = L.tileLayer(mapTilesStreet, { maxZoom: 19, attribution: 'OpenStreetMap | A.E.G.I.S' }).addTo(map);
        if (btnMap) btnMap.innerHTML = `${svgIcon('globe', 'ico ico-sm')} MODE SATELIT`;
        addLog('MAP', 'Beralih ke Peta Jalan OpenStreetMap.');
    }
};

window.centerMap = function() {
    if (map) {
        map.setView([KALIDERES_LAT, KALIDERES_LNG], 16);
        addLog('MAP', 'Fokus kamera peta dikembalikan ke Node Utama Kp. Sawah Mede.');
    }
};

window.focusPosko = function(e) {
    if (e) e.preventDefault();
    window.switchSubMenu('overview');
    if (map && markerPosko) {
        setTimeout(() => {
            map.setView([POSKO_LAT, POSKO_LNG], 16);
            markerPosko.openPopup();
        }, 220);
        addLog('MAP', '🏥 Fokus peta diarahkan ke Posko Evakuasi Kel. Kamal.');
    }
};

window.toggleTheme = function() {
    isDarkMode = !isDarkMode;
    document.body.classList.toggle('dark-mode', isDarkMode);
    let btn = document.getElementById('btn-theme');
    if (isDarkMode) {
        if (btn) btn.innerHTML = `${svgIcon('sun')} TERANG`;
        Chart.defaults.color = '#94a3b8';
        Chart.defaults.borderColor = 'rgba(56,189,248,0.12)';
    } else {
        if (btn) btn.innerHTML = `${svgIcon('moon')} GELAP`;
        Chart.defaults.color = '#334155';
        Chart.defaults.borderColor = 'rgba(15,23,42,0.08)';
    }
    if (waterChart) waterChart.update();
    if (powerVoltageChart) powerVoltageChart.update();
    if (powerCurrentChart) powerCurrentChart.update();
};

const canvas = document.getElementById('weather-canvas');
const ctxCanvas = canvas ? canvas.getContext('2d') : null;
if (canvas) { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
let particles = [];
let isRaining = false;
window.addEventListener('resize', () => {
    if (canvas) { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
});

function createRain() {
    if (!canvas) return;
    particles = [];
    for (let i = 0; i < 100; i++) {
        particles.push({
            x: Math.random() * canvas.width,
            y: Math.random() * canvas.height,
            speedY: Math.random() * 10 + 10,
            speedX: Math.random() * 2 - 1,
            len: Math.random() * 15 + 10
        });
    }
}
function drawRain() {
    if (!ctxCanvas || !canvas) return;
    ctxCanvas.clearRect(0, 0, canvas.width, canvas.height);
    ctxCanvas.strokeStyle = 'rgba(2, 132, 199, 0.35)';
    ctxCanvas.lineWidth = 1.5;
    ctxCanvas.beginPath();
    for (let i = 0; i < particles.length; i++) {
        let p = particles[i];
        ctxCanvas.moveTo(p.x, p.y);
        ctxCanvas.lineTo(p.x + p.speedX, p.y + p.len);
        p.y += p.speedY; p.x += p.speedX;
        if (p.y > canvas.height) { p.y = -10; p.x = Math.random() * canvas.width; }
    }
    ctxCanvas.stroke();
    if (isRaining) requestAnimationFrame(drawRain);
}

// ================= NOTIFIKASI SUARA OTOMATIS SEMUA SITUASI =================
function playVoiceAlarm(status) {
    if (status === 'BAHAYA' && !alarmPlaying) {
        playBeep(2000, 'square', 0.5, 0.12);
        bicaraAI(`Peringatan kritis! Tinggi air mencapai ${formatAngkaSuara(currentWaterHeightCm)} sentimeter dan melewati batas bahaya. Menjalankan protokol pompa penguras dan rute evakuasi sekarang!`);
        alarmPlaying = true;
        waspadaPlaying = false;
        addLog('AI', '🔊 ALARM SUARA: Status BAHAYA diumumkan.');
    } else if (status === 'WASPADA' && !waspadaPlaying) {
        playBeep(1200, 'triangle', 0.35, 0.1);
        setTimeout(() => playBeep(1500, 'triangle', 0.35, 0.1), 400);
        bicaraAI(`Perhatian! Status lingkungan memasuki mode siaga waspada pada ketinggian air ${formatAngkaSuara(currentWaterHeightCm)} sentimeter. Lampu peringatan oranye telah diaktifkan.`);
        waspadaPlaying = true;
        alarmPlaying = false;
        addLog('AI', '🔊 MODE SUARA SIAGA: Status WASPADA diumumkan.');
    } else if (status === 'AMAN') {
        alarmPlaying = false;
        waspadaPlaying = false;
    }
}

setInterval(() => {
    const now = new Date();
    setText('teks-jam', now.toLocaleTimeString('id-ID', { hour12: false }));
    setText('teks-tanggal', now.toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' }).toUpperCase());
}, 1000);

const cmdInputEl = document.getElementById('cmd-input');
if (cmdInputEl) {
    cmdInputEl.addEventListener('keypress', function(e) {
        if (e.key === 'Enter' && userRole === 'developer') {
            let cmd = this.value.toLowerCase().trim();
            this.value = '';
            addLog('CMD', `> ${cmd}`);
            playBeep(900, 'square', 0.05);
            if (cmd === 'clear') {
                setHTML('terminalLog', '');
            } else if (cmd === 'help') {
                addLog('SYS', 'Perintah: sys auto | sys manual | ats auto | ats manual | pump on/off | alarm on/off | lamp on/off | mode solar/adaptor | patroli on/off | cam local/cloud | flash on/off | test telegram | clear');
            } else if (cmd === 'sys auto') {
                window.toggleSystemMode(true);
            } else if (cmd === 'sys manual') {
                window.toggleSystemMode(false);
            } else if (cmd === 'cam local' || cmd === 'cam lokal') {
                window.toggleCamMode(true);
            } else if (cmd === 'cam cloud') {
                window.toggleCamMode(false);
            } else if (cmd === 'patroli on' || cmd === 'sweep on') {
                window.toggleAutoSweep(true);
            } else if (cmd === 'patroli off' || cmd === 'sweep off') {
                window.toggleAutoSweep(false);
            } else if (cmd === 'pump on') {
                window.setRelayChannel(1, true);
            } else if (cmd === 'pump off') {
                window.setRelayChannel(1, false);
            } else if (cmd === 'alarm on') {
                window.setRelayChannel(2, true);
            } else if (cmd === 'alarm off') {
                window.setRelayChannel(2, false);
            } else if (cmd === 'lamp on') {
                window.setRelayChannel(3, true);
            } else if (cmd === 'lamp off') {
                window.setRelayChannel(3, false);
            } else if (cmd === 'mode solar') {
                window.toggleChargeMode('SOLAR');
            } else if (cmd === 'mode adaptor') {
                window.toggleChargeMode('ADAPTOR');
            } else if (cmd === 'ats auto') {
                window.setATSMode(true);
            } else if (cmd === 'ats manual') {
                window.setATSMode(false);
            } else if (cmd === 'test telegram') {
                window.sendTelegramNotification(`📡 [TEST TERMINAL A.E.G.I.S]\nKoneksi Bot Telegram aktif!\nStatus: ${currentStatus} | Tinggi Air: ${currentWaterHeightCm.toFixed(1)} cm (${currentWaterPct.toFixed(1)}%)`);
            } else if (cmd === 'flash on') {
                window.toggleFlashLED('flash_on');
            } else if (cmd === 'flash off') {
                window.toggleFlashLED('flash_off');
            } else {
                addLog('ERR', `Perintah '${cmd}' tidak dikenali. Ketik 'help' untuk daftar perintah.`);
            }
        }
    });
}

function initMapsAndCharts() {
    map = L.map('map', { zoomControl: true }).setView([KALIDERES_LAT, KALIDERES_LNG], 15);
    currentTileLayer = L.tileLayer(mapTilesSatellite, { maxZoom: 19, attribution: 'Esri Satellite | A.E.G.I.S Smart Mapping' }).addTo(map);
    const btnMap = document.getElementById('btn-map-mode');
    if (btnMap) btnMap.innerHTML = `${svgIcon('map', 'ico ico-sm')} MODE JALAN`;

    iconAman    = L.divIcon({ className: 'sonar-marker', iconSize: [18, 18] });
    iconWaspada = L.divIcon({ className: 'sonar-marker sonar-warning', iconSize: [18, 18] });
    iconBahaya  = L.divIcon({ className: 'sonar-marker sonar-danger', iconSize: [18, 18] });

    markerHulu  = L.marker([HULU_LAT, HULU_LNG], { icon: iconWaspada }).addTo(map).bindPopup('<b>NODE HULU</b><br>Pemantauan Aliran Masuk');
    markerHilir = L.marker([HILIR_LAT, HILIR_LNG], { icon: iconAman }).addTo(map).bindPopup('<b>NODE HILIR</b><br>Pemantauan Aliran Keluar');
    markerUtama = L.marker([KALIDERES_LAT, KALIDERES_LNG], { icon: iconAman }).addTo(map).bindTooltip(`<div style="font-family:monospace; font-weight:bold; letter-spacing:1px; color:#38bdf8;">[ ${SITE_CONFIG.nodeLabel} ]</div>`, { permanent: true, direction: 'top', className: 'custom-tooltip', offset: [0, -10] });

    var shelterIcon = L.divIcon({ className: 'shelter-pin-wrap', html: `<div class="shelter-pin">${svgIcon('hospital', 'ico ico-sm')}</div>`, iconSize: [32, 32], iconAnchor: [16, 16] });
    markerPosko = L.marker([POSKO_LAT, POSKO_LNG], { icon: shelterIcon }).addTo(map);
    markerPosko.bindPopup(`<div style="text-align:center; font-family:monospace;"><b style="font-size:13px; color:white; display:block; margin-bottom:4px;">TITIK EVAKUASI AMAN</b>${SITE_CONFIG.poskoName}</div>`, { className: 'evakuasi-popup', closeButton: false, autoClose: false, closeOnClick: false });

    routingControl = L.Routing.control({
        waypoints: [ L.latLng(KALIDERES_LAT, KALIDERES_LNG), L.latLng(POSKO_LAT, POSKO_LNG) ],
        routeWhileDragging: false, addWaypoints: false, fitSelectedRoutes: true, show: false,
        createMarker: function() { return null; },
        lineOptions: { styles: [{ color: '#10b981', opacity: 1, weight: 5, className: 'animate-route' }] }
    });

    setTimeout(() => { map.invalidateSize(); }, 300);

    Chart.defaults.color = isDarkMode ? '#94a3b8' : '#334155';
    Chart.defaults.borderColor = isDarkMode ? 'rgba(56,189,248,0.12)' : 'rgba(15,23,42,0.08)';
    Chart.defaults.font.family = "'JetBrains Mono', monospace";

    ctx = document.getElementById('waterChart').getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, 0, 250);
    grad.addColorStop(0, 'rgba(2, 132, 199, 0.32)');
    grad.addColorStop(1, 'rgba(2, 132, 199, 0.0)');
    waterChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: [],
            datasets: [
                { label: 'TINGGI AIR (CM)', data: [], borderColor: '#0284c7', backgroundColor: grad, borderWidth: 2.5, fill: true, tension: 0.25, pointRadius: 2.5, pointBackgroundColor: '#0284c7' },
                { label: 'AI PREDICTION (CM)', data: [], borderColor: '#7c3aed', borderDash: [5, 5], backgroundColor: 'transparent', borderWidth: 2, fill: false, tension: 0.25, pointRadius: 0 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: { beginAtZero: true, suggestedMax: TINGGI_DASAR_CM, title: { display: true, text: 'TINGGI AIR (CM)' } },
                x: { grid: { display: false } }
            }
        }
    });

    const ctxVolt = document.getElementById('powerVoltageChart').getContext('2d');
    powerVoltageChart = new Chart(ctxVolt, {
        type: 'line',
        data: {
            labels: [],
            datasets: [
                { label: 'SOLAR PANEL (V)', data: [], borderColor: '#d97706', backgroundColor: 'rgba(217, 119, 6, 0.12)', borderWidth: 2.5, fill: true, tension: 0.25, pointRadius: 3 },
                { label: 'BATERAI / AKI (V)', data: [], borderColor: '#059669', backgroundColor: 'rgba(5, 150, 105, 0.14)', borderWidth: 2.5, fill: true, tension: 0.25, pointRadius: 3 },
                { label: `BATAS CUTOVER ADAPTOR (${ATS_CUTOVER_V.toFixed(1)}V)`, data: [], borderColor: '#dc2626', borderDash: [6, 4], borderWidth: 1.8, fill: false, pointRadius: 0 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: true, position: 'top' } },
            scales: {
                y: { beginAtZero: true, suggestedMax: 18, title: { display: true, text: 'TEGANGAN (VOLT)' } },
                x: { grid: { display: false } }
            }
        }
    });

    const ctxCurr = document.getElementById('powerCurrentChart').getContext('2d');
    powerCurrentChart = new Chart(ctxCurr, {
        type: 'line',
        data: {
            labels: [],
            datasets: [
                { label: 'ARUS SOLAR (mA)', data: [], borderColor: '#ea580c', backgroundColor: 'rgba(234, 88, 12, 0.1)', borderWidth: 2, fill: true, tension: 0.25, pointRadius: 2 },
                { label: 'ARUS BATERAI / AKI (mA)', data: [], borderColor: '#0284c7', backgroundColor: 'rgba(2, 132, 199, 0.1)', borderWidth: 2, fill: true, tension: 0.25, pointRadius: 2 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: true, position: 'top' } },
            scales: {
                y: { beginAtZero: true, suggestedMax: 600, title: { display: true, text: 'ARUS (mA)' } },
                x: { grid: { display: false } }
            }
        }
    });

    fetchWeather();
    setInterval(fetchWeather, 180000);
}

async function fetchWeather() {
    if (!systemBooted) return;
    try {
        let res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${KALIDERES_LAT}&longitude=${KALIDERES_LNG}&current_weather=true`);
        let d = (await res.json()).current_weather.weathercode;
        let n = "CERAH", i = svgIcon("sun", "ico ico-xs");
        if (isRaining) { isRaining = false; if (canvas) canvas.style.opacity = 0; particles = []; }
        if (d >= 1 && d <= 3) { n = "BERAWAN"; i = svgIcon("cloud", "ico ico-xs"); }
        else if (d >= 51) { n = d >= 80 ? "BADAI HUJAN" : "HUJAN LOKAL"; i = d >= 80 ? svgIcon("cloud-lightning", "ico ico-xs") : svgIcon("cloud-rain", "ico ico-xs"); isRaining = true; createRain(); if (canvas) canvas.style.opacity = 1; drawRain(); }
        setText('teks-cuaca', n);
        setHTML('ikon-cuaca', i);
    } catch (e) {}
}

// ================= RENDER TELEMETRI LIVE (/aegis_node) =================
function applyLiveNodeTelemetry(data) {
    if (!data) return;
    latestNodeData = data;
    registerDeviceHeartbeat(data);
    flashPcbLed('rx');
    if (data.device_id) setText("hdr-node-id", data.device_id);

    if (data.node_ip) {
        ESPMAIN_IP = bersihkanIP(data.node_ip);
        localStorage.setItem('aegis_main_ip', ESPMAIN_IP);
    }

    currentWaterHeightCm = getWaterHeightCm(data);
    currentWaterPct      = getWaterPct(data, currentWaterHeightCm);
    currentStatus        = data.status ?? "AMAN";

    const jarakCm = data.distance_cm !== undefined && data.distance_cm !== null && data.distance_cm !== ""
        ? toNum(data.distance_cm, Math.max(0, TINGGI_DASAR_CM - currentWaterHeightCm))
        : Math.max(0, TINGGI_DASAR_CM - currentWaterHeightCm);

    setText('teks-air', currentWaterHeightCm.toFixed(1));
    setText('top-jarak', jarakCm.toFixed(1));
    if (data.temperature !== undefined && data.temperature !== null && data.temperature !== "") {
        setText('teks-suhu', toNum(data.temperature, 0).toFixed(1));
    }

    const sliderEl = document.getElementById('sim-slider');
    if (sliderEl && !document.getElementById('control-deck')?.classList.contains('open')) {
        sliderEl.value = currentWaterHeightCm;
        setText('sim-val', currentWaterHeightCm.toFixed(1));
    }

    if (data.flow_rate_lpm !== undefined && data.flow_rate_lpm !== null && data.flow_rate_lpm !== "") {
        let flowLPM = toNum(data.flow_rate_lpm, 0).toFixed(2);
        let massKGS = toNum(data.mass_flow_kgs, (Number(flowLPM) / 60) * 0.998).toFixed(2);
        setText('teks-flow', flowLPM);
        setText('top-mass', massKGS);
        setText('yf-flowrate', flowLPM);
        setText('coriolis-mass', massKGS);
        if (Number(flowLPM) > 0) document.getElementById('flow-bar')?.classList.add('active');
    }

    let sV = toNum(data.solar_v, 0).toFixed(2);
    let sI = toNum(data.solar_i, 0).toFixed(0);
    let sP = toNum(data.solar_p, Number(sV) * Number(sI)).toFixed(0);
    setText('top-solar-v', sV);
    setText('top-solar-i', sI);
    setText('top-solar-p', sP);
    setText('txt-solar', `${sV} V | ${sI} mA`);
    if (document.getElementById('bar-solar')) {
        document.getElementById('bar-solar').style.width = `${Math.min(Math.round((Number(sV) / 18) * 100), 100)}%`;
    }
    setText('det-solar-v', `${sV} V`);
    setText('det-solar-i', `${sI} mA`);
    setText('det-solar-p', `${sP} mW`);

    let numBattV = toNum(data.batt_v, 0);
    let bV       = numBattV.toFixed(2);
    let bI       = toNum(data.batt_i, 0).toFixed(0);
    let bPct     = toNum(data.batt_pct, 0);

    setText('top-batt-v', bV);
    setText('top-batt-i', bI);
    setText('top-batt-pct', `${bPct}%`);
    setText('txt-batt', `${bV} V | ${bI} mA (${bPct}%)`);
    if (document.getElementById('bar-batt')) {
        document.getElementById('bar-batt').style.width = `${Math.min(100, Math.max(0, bPct))}%`;
    }
    const elAtsBatt = document.getElementById('ats-curr-batt');
    if (elAtsBatt) {
        elAtsBatt.innerText   = `${bV} V`;
        elAtsBatt.style.color = (numBattV >= 2.5 && numBattV < ATS_CUTOVER_V) ? 'var(--bahaya)' : 'var(--aman)';
    }
    setText('det-batt-v', `${bV} V`);
    setText('det-batt-i', `${bI} mA`);
    setText('det-batt-pct', `${bPct}%`);

    const cardBatt = document.getElementById('card-batt');
    if (cardBatt) {
        cardBatt.style.borderColor = (numBattV >= 2.5 && numBattV < ATS_CUTOVER_V)
            ? 'var(--bahaya)'
            : '';
    }

    if (data.pump_active !== undefined)  actualPumpActive  = (data.pump_active === "ON" || data.pump_active === "MENYALA");
    if (data.alarm_active !== undefined) actualAlarmActive = (data.alarm_active === "ON" || data.alarm_active === "MENYALA");
    if (data.lamp_orange !== undefined)  actualLampActive  = (data.lamp_orange === "ON" || data.lamp_orange === "MENYALA");

    const amanDariEchoLokal = (Date.now() - lastLocalCtrlMs) > 2000;
    if (amanDariEchoLokal) {
        if (data.charge_mode !== undefined)  relayCH4_Charge = (data.charge_mode === "ADAPTOR") ? "ADAPTOR" : "SOLAR";
        if (data.ats_mode !== undefined)     { isAutoATS = (data.ats_mode === "AUTO"); updateATSButtonsUI(); }
        if (data.system_mode !== undefined)  { isAutoSensorMode = (data.system_mode !== "MANUAL"); updateSystemModeUI(); }
        if (data.auto_sweep !== undefined)   isAutoSweep = (data.auto_sweep === "ON" || data.auto_sweep === true);
        if (data.pan !== undefined)          cloudPanAngle  = toNum(data.pan, cloudPanAngle);
        if (data.tilt !== undefined)         cloudTiltAngle = toNum(data.tilt, cloudTiltAngle);
    }

    updateAutoSweepUI();
    updateRelayButtonsUI();

    const nodeRssi = data.lora_rssi !== undefined ? data.lora_rssi : data.rssi;
    const nodeSnr  = data.lora_snr  !== undefined ? data.lora_snr  : data.snr;
    const nodePkts = data.valid_packets !== undefined ? data.valid_packets : (data.lora_packets !== undefined ? data.lora_packets : latestLoRaPackets);
    if (isValidLoRaRssi(nodeRssi)) {
        updateLoRaWidgetUI(
            toNum(nodeRssi, 0),
            nodeSnr !== undefined && nodeSnr !== null && nodeSnr !== "" ? toNum(nodeSnr, 0) : (latestLoRaSNR ?? 0),
            data.timestamp || "LIVE",
            nodePkts,
            data.freq_mhz ?? data.lora_freq,
            data.sf ?? data.lora_sf
        );
    } else if (data.timestamp && latestLoRaRSSI === null) {
        setText('top-last-sync', 'NO LORA RF');
    }

    if (map && routingControl && markerPosko) {
        if (currentStatus === 'BAHAYA' && !isEvacActive) {
            isEvacActive = true;
            if (!isRouteAddedToMap) {
                try { routingControl.addTo(map); isRouteAddedToMap = true; } catch (e) {}
            }
            markerPosko.openPopup();
            map.setView([KALIDERES_LAT, KALIDERES_LNG], 15);
            addLog('SYS', '🚨 PROTOKOL EVAKUASI AKTIF: Rute Posko Kel. Kamal ditampilkan.');
        } else if (currentStatus === 'AMAN' && isEvacActive) {
            isEvacActive = false;
            if (isRouteAddedToMap) {
                try { map.removeControl(routingControl); } catch (e) {}
                isRouteAddedToMap = false;
            }
            markerPosko.closePopup();
            addLog('SYS', '✅ KONDISI AMAN: Rute evakuasi ditutup.');
        }
    }

    if (systemBooted && (previousStatus === 'BAHAYA' || previousStatus === 'WASPADA') && currentStatus === 'AMAN') {
        playBeep(1000, 'sine', 0.4, 0.1);
        bicaraAI(`Perhatian. Genangan air telah surut ke ${formatAngkaSuara(currentWaterHeightCm)} sentimeter. Situasi lingkungan kembali aman.`);
        addLog('SYS', '🔈 NOTIFIKASI SUARA: KONDISI KEMBALI AMAN.');
    }
    if (systemBooted) previousStatus = currentStatus;

    let pctRound = Math.round(currentWaterPct);
    setText('txt-risiko', `${pctRound}%`);
    if (document.getElementById('bar-risiko')) document.getElementById('bar-risiko').style.width = `${pctRound}%`;
    setText('top-risiko', `${pctRound}%`);

    let statusHtml = '';
    let cAir  = document.getElementById('card-air');
    let cStat = document.getElementById('card-status');

    if (currentStatus === 'AMAN') {
        if (!relayCH2_Alarm) document.body.classList.remove('danger-mode');
        statusHtml = `<span class="badge bg-aman">AMAN / NORMAL</span>`;
        if (cAir)  cAir.style.borderColor  = '';
        if (cStat) cStat.style.borderColor = '';
        if (document.getElementById('bar-risiko')) document.getElementById('bar-risiko').style.background = 'var(--aman)';
        if (markerUtama) { markerUtama.setIcon(iconAman); markerHulu.setIcon(iconWaspada); markerHilir.setIcon(iconAman); }
        fluidColor = 'rgba(255, 255, 255, 0.28)';
    } else if (currentStatus === 'WASPADA') {
        if (!relayCH2_Alarm) document.body.classList.remove('danger-mode');
        statusHtml = `<span class="badge bg-waspada">SIAGA / WASPADA</span>`;
        if (cAir)  cAir.style.borderColor  = 'var(--waspada)';
        if (cStat) cStat.style.borderColor = 'var(--waspada)';
        if (document.getElementById('bar-risiko')) document.getElementById('bar-risiko').style.background = 'var(--waspada)';
        if (markerUtama) { markerUtama.setIcon(iconWaspada); markerHulu.setIcon(iconBahaya); markerHilir.setIcon(iconWaspada); }
        fluidColor = 'rgba(253, 224, 71, 0.42)';
    } else if (currentStatus === 'BAHAYA') {
        document.body.classList.add('danger-mode');
        statusHtml = `<span class="badge bg-bahaya">BAHAYA / EVAKUASI</span>`;
        if (cAir)  cAir.style.borderColor  = 'var(--bahaya)';
        if (cStat) cStat.style.borderColor = 'var(--bahaya)';
        if (document.getElementById('bar-risiko')) document.getElementById('bar-risiko').style.background = 'var(--bahaya)';
        if (markerUtama) { markerUtama.setIcon(iconBahaya); markerHulu.setIcon(iconBahaya); markerHilir.setIcon(iconBahaya); }
        fluidColor = 'rgba(248, 113, 113, 0.48)';
    }

    setHTML('teks-status', statusHtml);
    playVoiceAlarm(currentStatus);

    if (data.timestamp && window.lastTimestamp !== data.timestamp) {
        addLog(currentStatus === 'BAHAYA' ? 'ERR' : 'DAT', `⬇️ LIVE: Air=${currentWaterHeightCm.toFixed(1)}cm (${pctRound}%) | Solar=${sV}V | Aki=${bV}V | ${currentStatus}`);
        window.lastTimestamp = data.timestamp;
    }
}

// Validasi nilai RSSI aktual SX1278 / Ra-02 (rentang fisik valid: -148 dBm s/d -5 dBm)
function isValidLoRaRssi(val) {
    if (val === undefined || val === null || val === "") return false;
    const n = Number(val);
    return Number.isFinite(n) && n <= -5 && n >= -148;
}

function classifyLoRaQuality(rssi, snr) {
    if (rssi >= -75 && snr >= 5)   return { label: 'EXCELLENT', color: '#4ade80', bar: '#10b981' };
    if (rssi >= -95 && snr >= 0)   return { label: 'GOOD',      color: '#bae6fd', bar: '#0284c7' };
    if (rssi >= -110 && snr >= -5) return { label: 'FAIR',      color: '#fde047', bar: '#f59e0b' };
    return                                { label: 'WEAK',      color: '#fecaca', bar: '#ef4444' };
}

function renderLoRaLinkState(ageSec = 0) {
    const card   = document.getElementById('card-lora');
    const dot    = document.getElementById('dot-lora-live');
    const txtTag = document.getElementById('txt-lora-live');
    const qEl    = document.getElementById('top-lora-qual');

    if (loraConnState === 'LIVE') {
        if (card) card.classList.remove('lora-lost');
        if (dot)  dot.className = 'live-pulse-dot sky';
        if (txtTag) txtTag.innerText = ageSec <= 5 ? 'RF LIVE' : `RF ${ageSec}d`;
    } else if (loraConnState === 'LOST') {
        if (card) card.classList.add('lora-lost');
        if (dot)  dot.className = 'live-pulse-dot red';
        if (txtTag) txtTag.innerText = 'RF LOST';
        if (qEl)  { qEl.innerText = 'RF LOST'; qEl.style.color = '#fecaca'; }
        const barEl = document.getElementById('bar-lora');
        if (barEl) barEl.style.background = '#ef4444';
    } else {
        if (card) card.classList.remove('lora-lost');
        if (dot)  dot.className = 'live-pulse-dot amber';
        if (txtTag) txtTag.innerText = 'WAIT RF';
        if (qEl)  { qEl.innerText = 'NO RF'; qEl.style.color = '#fde68a'; }
    }
}

function updateLoRaWidgetUI(rssi, snr, ts, validPkts, freqMhz = null, sf = null) {
    if (!isValidLoRaRssi(rssi)) return;

    const numRssi = Math.round(toNum(rssi, -120));
    const numSnr  = Number(toNum(snr, 0).toFixed(1));
    const numPkts = Math.max(0, Math.round(toNum(validPkts, latestLoRaPackets)));
    const sigKey  = `${ts || ''}|${numPkts}|${numRssi}|${numSnr}`;
    const isFresh = (lastLoRaRxMs === 0) || (sigKey !== lastLoRaSig);

    latestLoRaRSSI    = numRssi;
    latestLoRaSNR     = numSnr;
    latestLoRaPackets = numPkts;
    if (freqMhz) latestLoRaFreqMhz = toNum(freqMhz, 433.0);
    if (sf)      latestLoRaSF      = sf;

    if (isFresh) {
        lastLoRaSig  = sigKey;
        lastLoRaRxMs = Date.now();
        flashPcbLed('rx');
        if (loraConnState === 'LOST') {
            addLog('NET', `LORA RF PULIH: RSSI ${numRssi} dBm | SNR ${numSnr} dB (${numPkts} pkt)`);
        }
        loraConnState = 'LIVE';
    }

    const q = classifyLoRaQuality(numRssi, numSnr);
    latestLoRaQuality = q.label;

    setText('top-lora-rssi', numRssi);
    setText('top-lora-snr', numSnr.toFixed(1));
    setText('top-last-sync', ts || 'RF LIVE');

    const qEl = document.getElementById('top-lora-qual');
    if (qEl) { qEl.innerText = q.label; qEl.style.color = q.color; }

    const rfMeta = latestLoRaSF ? ` • ${latestLoRaFreqMhz}MHz SF${latestLoRaSF}` : '';
    setText('txt-lora', `${numRssi} dBm (${q.label}) | SNR ${numSnr.toFixed(1)} dB | ${numPkts} pkt${rfMeta}`);

    // Skala persentase aktual SX1278: -130 dBm (0%) s/d -45 dBm (100%)
    const pctSig = Math.max(4, Math.min(100, Math.round(((numRssi + 130) / 85) * 100)));
    const barEl  = document.getElementById('bar-lora');
    if (barEl) {
        barEl.style.width      = `${pctSig}%`;
        barEl.style.background = q.bar;
    }
    renderLoRaLinkState(0);
}

// ================= LISTENER REALTIME FIREBASE (KAMERA, KONTROL, NODE LIVE, LORA & LOGS) =================
function startFirebaseListeners() {
    database.ref('config/site').on('value', (snap) => {
        const remoteCfg = snap.val();
        if (remoteCfg && typeof remoteCfg === 'object') {
            SITE_CONFIG = { ...DEFAULT_SITE_CONFIG, ...remoteCfg };
            localStorage.setItem('aegis_site_config', JSON.stringify(SITE_CONFIG));
            applySiteConfigToUI(true);
        }
    });

    database.ref('kamera').on('value', (snap) => {
        let camData = snap.val();
        if (!camData) return;

        if (camData.ip) {
            camAutoIP = bersihkanIP(camData.ip);
        }
        if (camData.frame) {
            lastCloudFrame = camData.frame;
            flashPcbLed('rx');
            if (!isLocalCamMode) {
                const camEl = document.getElementById('espcam-stream');
                if (camEl) camEl.src = camData.frame;
                setText('cam-ip-label', camAutoIP ? `CLOUD LIVE (IP: ${camAutoIP})` : 'CLOUD CAM LIVE');
            }
        }
    });

    database.ref('kontrol').on('value', (snapshot) => {
        let ctrl = snapshot.val() || {};
        relayCH1_Pump   = (ctrl.pompa === "ON" || ctrl.pompa === "MENYALA");
        relayCH2_Alarm  = (ctrl.alarm === "ON" || ctrl.alarm === "MENYALA");
        relayCH3_Lamp   = (ctrl.lampu === "ON" || ctrl.lampu === "MENYALA");
        relayCH4_Charge = (ctrl.charge_mode === "ADAPTOR") ? "ADAPTOR" : "SOLAR";

        if (ctrl.ats_mode !== undefined) {
            isAutoATS = (ctrl.ats_mode === "AUTO");
            updateATSButtonsUI();
        }
        if (ctrl.system_mode !== undefined) {
            isAutoSensorMode = (ctrl.system_mode !== "MANUAL");
            updateSystemModeUI();
        }
        if (ctrl.auto_sweep !== undefined) {
            isAutoSweep = (ctrl.auto_sweep === "ON" || ctrl.auto_sweep === true);
        }
        if (ctrl.pan !== undefined && !isAutoSweep) cloudPanAngle = toNum(ctrl.pan, cloudPanAngle);
        if (ctrl.tilt !== undefined) cloudTiltAngle = toNum(ctrl.tilt, cloudTiltAngle);
        updateAutoSweepUI();
        if (ctrl.cam_flash !== undefined) {
            localFlashStep = Math.max(0, Math.min(3, toNum(ctrl.cam_flash, 0)));
            updateFlashUI();
        }

        syncTestAlarmSound();
        updateRelayButtonsUI();
    });

    database.ref('aegis_node').on('value', (snapshot) => {
        const nodeData = snapshot.val();
        if (nodeData) applyLiveNodeTelemetry(nodeData);
    });

    const handleLoRaPayload = (gw) => {
        if (!gw || typeof gw !== 'object') return;
        const rssiRaw = gw.lora_rssi !== undefined ? gw.lora_rssi : gw.rssi;
        const snrRaw  = gw.lora_snr  !== undefined ? gw.lora_snr  : gw.snr;
        const pktRaw  = gw.valid_packets !== undefined ? gw.valid_packets : (gw.packet_count !== undefined ? gw.packet_count : gw.packets);
        if (isValidLoRaRssi(rssiRaw)) {
            updateLoRaWidgetUI(
                toNum(rssiRaw, 0),
                toNum(snrRaw, 0),
                gw.timestamp || new Date().toLocaleTimeString('id-ID', { hour12: false }),
                pktRaw,
                gw.freq_mhz ?? gw.frequency,
                gw.sf ?? gw.spreading_factor
            );
        }
    };
    database.ref('lora_gateway').on('value', (snapshot) => handleLoRaPayload(snapshot.val()));
    database.ref('lora').on('value', (snapshot) => handleLoRaPayload(snapshot.val()));

    database.ref('sensor/logs').limitToLast(25).on('value', (snapshot) => {
        globalHistory = [];
        snapshot.forEach(child => {
            const v = child.val();
            if (v) globalHistory.push(v);
        });
        if (globalHistory.length === 0) return;

        let latestLog = globalHistory[globalHistory.length - 1];
        if (!latestNodeData || !latestNodeData.timestamp) {
            applyLiveNodeTelemetry(latestLog);
        }

        let currH = getWaterHeightCm(latestLog);
        let prevH = globalHistory.length >= 2 ? getWaterHeightCm(globalHistory[globalHistory.length - 2]) : currH;
        currentDeltaWater = Number((currH - prevH).toFixed(1));
        currentNextPred   = Math.max(0, Math.min(TINGGI_DASAR_CM, Number((currH + currentDeltaWater).toFixed(1))));
        setText('top-ai-pred', currentNextPred.toFixed(1));

        const trEl = document.getElementById('top-ai-trend');
        if (trEl) {
            if (currentDeltaWater > 0)      { trEl.innerText = `▲ NAIK (+${currentDeltaWater} cm)`; trEl.style.color = "#fecaca"; }
            else if (currentDeltaWater < 0) { trEl.innerText = `▼ SURUT (${currentDeltaWater} cm)`; trEl.style.color = "#a7f3d0"; }
            else                            { trEl.innerText = `STABIL (0.0 cm)`; trEl.style.color = "#e0f2fe"; }
        }

        if (systemBooted && currentDeltaWater >= 4.0 && currentStatus === 'AMAN') {
            bicaraAI(`Perhatian, terdeteksi kenaikan air cukup cepat sebesar ${formatAngkaSuara(currentDeltaWater)} sentimeter.`);
        }

        let timeLabels  = globalHistory.map(item => item.timestamp || "--:--");
        let actualData  = globalHistory.map(item => getWaterHeightCm(item));
        let waterLabels = [...timeLabels, "T+1", "T+2"];
        let predData    = new Array(globalHistory.length - 1).fill(null);

        if (globalHistory.length >= 2) {
            let p1 = actualData[actualData.length - 2];
            let p2 = actualData[actualData.length - 1];
            let momentum = p2 - p1;
            let f1 = Math.max(0, Math.min(TINGGI_DASAR_CM, Number((p2 + momentum).toFixed(1))));
            let f2 = Math.max(0, Math.min(TINGGI_DASAR_CM, Number((p2 + momentum * 2).toFixed(1))));
            predData.push(p2, f1, f2);
        } else {
            predData.push(currH, currH, currH);
        }

        let dotColor = currentStatus === 'BAHAYA' ? '#dc2626' : (currentStatus === 'WASPADA' ? '#d97706' : '#059669');
        if (waterChart && ctx) {
            waterChart.data.labels = waterLabels;
            waterChart.data.datasets[0].data = actualData;
            waterChart.data.datasets[0].borderColor = dotColor;
            waterChart.data.datasets[0].pointBackgroundColor = dotColor;
            waterChart.data.datasets[1].data = predData;

            let newGrad = ctx.createLinearGradient(0, 0, 0, 250);
            if (currentStatus === 'BAHAYA')       { newGrad.addColorStop(0, 'rgba(220, 38, 38, 0.35)'); newGrad.addColorStop(1, 'rgba(220, 38, 38, 0.0)'); }
            else if (currentStatus === 'WASPADA') { newGrad.addColorStop(0, 'rgba(217, 119, 6, 0.35)'); newGrad.addColorStop(1, 'rgba(217, 119, 6, 0.0)'); }
            else                                  { newGrad.addColorStop(0, 'rgba(2, 132, 199, 0.25)'); newGrad.addColorStop(1, 'rgba(2, 132, 199, 0.0)'); }
            waterChart.data.datasets[0].backgroundColor = newGrad;
            waterChart.update();
        }

        if (powerVoltageChart && powerCurrentChart) {
            powerVoltageChart.data.labels = timeLabels;
            powerVoltageChart.data.datasets[0].data = globalHistory.map(item => toNum(item.solar_v, 0));
            powerVoltageChart.data.datasets[1].data = globalHistory.map(item => toNum(item.batt_v, 0));
            powerVoltageChart.data.datasets[2].data = new Array(timeLabels.length).fill(ATS_CUTOVER_V);
            powerVoltageChart.update();

            powerCurrentChart.data.labels = timeLabels;
            powerCurrentChart.data.datasets[0].data = globalHistory.map(item => toNum(item.solar_i, 0));
            powerCurrentChart.data.datasets[1].data = globalHistory.map(item => toNum(item.batt_i, 0));
            powerCurrentChart.update();
        }

        let tableHTML     = '';
        let fullTableHTML = '';
        [...globalHistory].reverse().slice(0, 25).forEach(item => {
            let ws       = item.status === 'BAHAYA' ? '#f87171' : (item.status === 'WASPADA' ? '#fbbf24' : '#34d399');
            let itemH    = getWaterHeightCm(item);
            let itemPct  = getWaterPct(item, itemH);
            let itemDist = item.distance_cm !== undefined && item.distance_cm !== null && item.distance_cm !== ""
                ? toNum(item.distance_cm, Math.max(0, TINGGI_DASAR_CM - itemH))
                : Math.max(0, TINGGI_DASAR_CM - itemH);
            let itemFlow  = `${toNum(item.flow_rate_lpm, 0).toFixed(1)} L/m`;
            let itemSolar = `${toNum(item.solar_v, 0).toFixed(2)}V (${toNum(item.solar_i, 0).toFixed(0)}mA)`;
            let itemBatt  = `${toNum(item.batt_v, 0).toFixed(2)}V (${toNum(item.batt_pct, 0)}%)`;
            let itemChg   = item.charge_mode ?? relayCH4_Charge;

            tableHTML += `<tr>
                <td>${item.timestamp || '--:--'}</td>
                <td><b>${itemH.toFixed(1)} cm</b></td>
                <td>${itemPct.toFixed(0)}%</td>
                <td>${itemFlow}</td>
                <td>${toNum(item.temperature, 0).toFixed(1)} °C</td>
                <td style="color:#fde047; font-weight:600;">${itemSolar}</td>
                <td style="color:#34d399; font-weight:600;">${itemBatt}</td>
                <td style="color:${ws}; font-weight:bold;">${item.status || 'AMAN'}</td>
            </tr>`;

            fullTableHTML += `<tr>
                <td>${item.timestamp || '--:--'}</td>
                <td style="color:#38bdf8; font-weight:600;">${item.device_id || 'NODE-01'}</td>
                <td><b>${itemH.toFixed(1)} cm</b></td>
                <td>${itemPct.toFixed(1)}%</td>
                <td>${itemDist.toFixed(1)} cm</td>
                <td>${itemFlow}</td>
                <td>${toNum(item.temperature, 0).toFixed(1)} °C</td>
                <td style="color:#fde047; font-weight:600;">${itemSolar}</td>
                <td style="color:#34d399; font-weight:600;">${itemBatt}</td>
                <td style="color:${itemChg === 'ADAPTOR' ? '#d8b4fe' : '#34d399'}; font-weight:bold;">${itemChg}</td>
                <td style="color:${ws}; font-weight:bold;">${item.status || 'AMAN'}</td>
            </tr>`;
        });
        setHTML('tableBody', tableHTML);
        setHTML('fullTableBody', fullTableHTML);
    });
}

window.downloadCSV = function() {
    if (!globalHistory.length) return;
    let csv = "Waktu,Node ID,Tinggi Air (cm),Level Air (%),Jarak Pantul (cm),Flow Rate (L/min),Temperature (C),Solar (V),Solar (mA),Battery (V),Battery (mA),Battery (%),Charge Mode (CH4),System Mode,Status\n";
    globalHistory.forEach(r => {
        let h   = getWaterHeightCm(r);
        let pct = getWaterPct(r, h);
        let d   = r.distance_cm !== undefined && r.distance_cm !== null && r.distance_cm !== ""
            ? toNum(r.distance_cm, Math.max(0, TINGGI_DASAR_CM - h))
            : Math.max(0, TINGGI_DASAR_CM - h);
        csv += `${r.timestamp ?? ''},${r.device_id ?? ''},${h.toFixed(1)},${pct.toFixed(1)},${d.toFixed(1)},${r.flow_rate_lpm ?? 0},${r.temperature ?? 0},${r.solar_v ?? 0},${r.solar_i ?? 0},${r.batt_v ?? 0},${r.batt_i ?? 0},${r.batt_pct ?? 0},${r.charge_mode ?? 'SOLAR'},${r.system_mode ?? 'AUTO'},${r.status ?? 'AMAN'}\n`;
    });
    let blob = new Blob([csv], { type: 'text/csv' });
    let url  = URL.createObjectURL(blob);
    let a    = document.createElement('a');
    a.href = url;
    a.download = 'aegis_smart_telemetry_full.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

window.generatePDF = function() {
    const element = document.getElementById('dashboard-core');
    if (!element) return;
    html2pdf().set({
        margin: 6,
        filename: 'AEGIS_Smart_Report.pdf',
        image: { type: 'jpeg', quality: 0.95 },
        html2canvas: { scale: 1.5, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }
    }).from(element).save();
};


// ================= 6. DROPDOWN ONLINE, WATCHDOG OFFLINE & KALIBRASI MULTI-SITE =================
window.toggleOnlineDropdown = function(e) {
    if (e) e.stopPropagation();
    const box = document.getElementById('online-widget-btn');
    if (box) box.classList.toggle('open');
};

document.addEventListener('click', function(e) {
    const box = document.getElementById('online-widget-btn');
    if (box && !box.contains(e.target)) {
        box.classList.remove('open');
    }
});

// Helper simulasi cepat sesuai kalibrasi aktif
window.pushSimWaspada = function() {
    const targetH = Math.max(1, Number((TINGGI_DASAR_CM - BATAS_WASPADA_CM + 2.0).toFixed(1)));
    window.pushSimData(Math.min(TINGGI_DASAR_CM, targetH));
};
window.pushSimBahaya = function() {
    const targetH = Math.max(2, Number((TINGGI_DASAR_CM - BATAS_BAHAYA_CM + 3.0).toFixed(1)));
    window.pushSimData(Math.min(TINGGI_DASAR_CM, targetH));
};

// --- WATCHDOG STATUS ONLINE / OFFLINE PERANGKAT ---
let watchdogTimer = null;

function registerDeviceHeartbeat(data) {
    if (!data) return;
    const sig = `${data.timestamp || ''}|${data.water_height_cm ?? data.water_level ?? ''}|${data.batt_v ?? ''}|${data.solar_v ?? ''}`;
    const isInitialOrFresh = (lastDeviceSeenMs === 0) || (sig !== lastSeenDataSig);
    if (isInitialOrFresh) {
        lastSeenDataSig  = sig;
        lastDeviceSeenMs = Date.now();
        if (deviceConnState === 'OFFLINE') {
            addLog('NET', 'PERANGKAT KEMBALI ONLINE: Aliran data sensor aktif kembali.');
            bicaraAI('Koneksi perangkat sensor telah kembali online.');
        }
        deviceConnState = 'ONLINE';
        renderDeviceConnectionUI(0);
    }
}

function renderDeviceConnectionUI(ageSec) {
    const pill    = document.getElementById('live-status-pill');
    const dot     = document.getElementById('live-status-dot');
    const txt     = document.getElementById('live-status-text');
    const cardSt  = document.getElementById('card-status');
    const dotTag  = document.getElementById('dot-device-live');
    const txtTag  = document.getElementById('txt-device-live');
    const connBdg = document.getElementById('top-conn-badge');

    if (deviceConnState === 'ONLINE') {
        if (pill) { pill.classList.remove('offline', 'connecting'); }
        if (dot)  { dot.className = 'live-pulse-dot'; }
        if (txt)  { txt.innerText = ageSec <= 5 ? 'NODE ONLINE • LIVE' : `NODE ONLINE (${ageSec}d lalu)`; }
        if (cardSt) cardSt.classList.remove('node-offline');
        if (dotTag) dotTag.className = 'live-pulse-dot';
        if (txtTag) txtTag.innerText = 'ONLINE';
        if (connBdg) { connBdg.innerText = 'ONLINE'; connBdg.style.color = '#a7f3d0'; }
    } else if (deviceConnState === 'OFFLINE') {
        const menit = Math.floor(ageSec / 60);
        const sisaD = ageSec % 60;
        const durasiStr = lastDeviceSeenMs === 0
            ? 'TIDAK ADA DATA'
            : (menit > 0 ? `${menit}m ${sisaD}d` : `${ageSec}d`);
        if (pill) { pill.classList.remove('connecting'); pill.classList.add('offline'); }
        if (dot)  { dot.className = 'live-pulse-dot red'; }
        if (txt)  { txt.innerText = `NODE OFFLINE (${durasiStr})`; }
        if (cardSt) cardSt.classList.add('node-offline');
        if (dotTag) dotTag.className = 'live-pulse-dot red';
        if (txtTag) txtTag.innerText = 'OFFLINE';
        if (connBdg) { connBdg.innerText = 'OFFLINE'; connBdg.style.color = '#fecaca'; }
    } else {
        if (pill) { pill.classList.remove('offline'); pill.classList.add('connecting'); }
        if (dot)  { dot.className = 'live-pulse-dot amber'; }
        if (txt)  { txt.innerText = 'MENGHUBUNGKAN NODE...'; }
        if (cardSt) cardSt.classList.remove('node-offline');
        if (dotTag) dotTag.className = 'live-pulse-dot amber';
        if (txtTag) txtTag.innerText = 'SYNC';
        if (connBdg) { connBdg.innerText = 'SYNC'; connBdg.style.color = '#fde68a'; }
    }
}

function checkDeviceOnlineStatus() {
    if (!systemBooted) return;
    const now = Date.now();
    if (lastDeviceSeenMs === 0) {
        const bootAgeSec = Math.floor((now - bootCompletedAtMs) / 1000);
        if (bootAgeSec >= Math.min(20, OFFLINE_TIMEOUT_S)) {
            if (deviceConnState !== 'OFFLINE') {
                deviceConnState = 'OFFLINE';
                addLog('ERR', `PERANGKAT OFFLINE: Belum ada data masuk dari node sensor (${bootAgeSec} detik).`);
            }
            renderDeviceConnectionUI(bootAgeSec);
        } else {
            deviceConnState = 'CONNECTING';
            renderDeviceConnectionUI(bootAgeSec);
        }
        return;
    }

    const ageSec = Math.max(0, Math.floor((now - lastDeviceSeenMs) / 1000));
    if (ageSec > OFFLINE_TIMEOUT_S) {
        if (deviceConnState !== 'OFFLINE') {
            deviceConnState = 'OFFLINE';
            addLog('ERR', `PERANGKAT OFFLINE: Tidak ada pembaruan telemetri selama > ${OFFLINE_TIMEOUT_S} detik.`);
            bicaraAI(`Perhatian. Koneksi perangkat sensor terdeteksi offline melebihi ${OFFLINE_TIMEOUT_S} detik.`);
        }
        renderDeviceConnectionUI(ageSec);
    } else {
        deviceConnState = 'ONLINE';
        renderDeviceConnectionUI(ageSec);
    }

    // Watchdog Sinyal LoRa RF Aktual
    if (lastLoRaRxMs > 0) {
        const loraAge = Math.max(0, Math.floor((now - lastLoRaRxMs) / 1000));
        if (loraAge > OFFLINE_TIMEOUT_S) {
            if (loraConnState !== 'LOST') {
                loraConnState = 'LOST';
                addLog('ERR', `LORA RF LOST: Tidak ada paket masuk dari Ra-02 selama > ${OFFLINE_TIMEOUT_S} detik.`);
            }
            renderLoRaLinkState(loraAge);
        } else {
            loraConnState = 'LIVE';
            renderLoRaLinkState(loraAge);
        }
    } else {
        loraConnState = 'WAIT';
        renderLoRaLinkState(0);
    }
}

function startOfflineWatchdog() {
    if (watchdogTimer) clearInterval(watchdogTimer);
    checkDeviceOnlineStatus();
    watchdogTimer = setInterval(checkDeviceOnlineStatus, 1000);
}

// --- PENGATURAN LOKASI & KALIBRASI MULTI-SITE ---
function syncConfigVariables() {
    TINGGI_DASAR_CM   = Math.max(5, toNum(SITE_CONFIG.tinggiDasarCm, 30.0));
    BATAS_WASPADA_CM  = Math.max(1, Math.min(TINGGI_DASAR_CM - 1, toNum(SITE_CONFIG.batasWaspadaCm, 22.0)));
    BATAS_BAHAYA_CM   = Math.max(0.5, Math.min(BATAS_WASPADA_CM - 0.5, toNum(SITE_CONFIG.batasBahayaCm, 14.0)));
    ATS_CUTOVER_V     = Math.max(3, toNum(SITE_CONFIG.atsCutoverV, 7.0));
    ATS_RECOVER_V     = Math.max(ATS_CUTOVER_V + 0.2, toNum(SITE_CONFIG.atsRecoverV, 8.0));
    OFFLINE_TIMEOUT_S = Math.max(15, Math.round(toNum(SITE_CONFIG.offlineTimeoutSec, 60)));
    YOLO_API_URL      = String(SITE_CONFIG.yoloApiUrl || DEFAULT_SITE_CONFIG.yoloApiUrl).trim();
    YOLO_CONF_MIN     = Math.min(0.9, Math.max(0.15, toNum(SITE_CONFIG.yoloConf, 0.35)));

    KALIDERES_LAT = toNum(SITE_CONFIG.lat, -6.1044);
    KALIDERES_LNG = toNum(SITE_CONFIG.lng, 106.7022);
    POSKO_LAT     = toNum(SITE_CONFIG.poskoLat, -6.1015);
    POSKO_LNG     = toNum(SITE_CONFIG.poskoLng, 106.7085);
    HULU_LAT      = Number((KALIDERES_LAT - 0.0106).toFixed(5));
    HULU_LNG      = Number((KALIDERES_LNG - 0.0072).toFixed(5));
    HILIR_LAT     = Number((KALIDERES_LAT + 0.0094).toFixed(5));
    HILIR_LNG     = Number((KALIDERES_LNG + 0.0128).toFixed(5));
}

function applySiteConfigToUI(recenterMap = true) {
    syncConfigVariables();

    setText('header-site-name', SITE_CONFIG.siteName);
    setText('hdr-watchdog-sec', `${OFFLINE_TIMEOUT_S}s`);
    setText('top-dasar-lbl', `Dasar ${TINGGI_DASAR_CM.toFixed(0)}`);
    setText('lbl-sim-dasar', `Dasar ${TINGGI_DASAR_CM.toFixed(1)} cm`);
    setText('lbl-chart-range', `0–${TINGGI_DASAR_CM.toFixed(0)} CM`);
    setText('btn-posko-label', SITE_CONFIG.poskoName.toUpperCase());

    setText('nav-ats-lbl', `< ${ATS_CUTOVER_V.toFixed(1)}V`);
    setText('lbl-chart-cutover', ATS_CUTOVER_V.toFixed(1));
    setText('lbl-ats-threshold', ATS_CUTOVER_V.toFixed(1));
    setText('lbl-ats-recover', ATS_RECOVER_V.toFixed(1));
    setText('ats-range-val', `<${ATS_CUTOVER_V.toFixed(1)}V / >=${ATS_RECOVER_V.toFixed(1)}V`);
    setText('btn-ats-auto-v', `< ${ATS_CUTOVER_V.toFixed(1)}V`);
    updateATSButtonsUI();

    const slider = document.getElementById('sim-slider');
    if (slider) slider.max = TINGGI_DASAR_CM;

    // Update grafik air & grafik tegangan ATS
    if (waterChart) {
        waterChart.options.scales.y.suggestedMax = TINGGI_DASAR_CM;
        waterChart.update();
    }
    if (powerVoltageChart) {
        powerVoltageChart.data.datasets[2].label = `BATAS CUTOVER ADAPTOR (${ATS_CUTOVER_V.toFixed(1)}V)`;
        const len = powerVoltageChart.data.labels.length;
        if (len > 0) powerVoltageChart.data.datasets[2].data = new Array(len).fill(ATS_CUTOVER_V);
        powerVoltageChart.update();
    }

    // Update marker peta & rute evakuasi
    if (map && markerUtama && markerPosko && markerHulu && markerHilir) {
        markerUtama.setLatLng([KALIDERES_LAT, KALIDERES_LNG]);
        markerUtama.setTooltipContent(`<div style="font-family:monospace; font-weight:bold; letter-spacing:1px; color:#38bdf8;">[ ${SITE_CONFIG.nodeLabel} ]</div>`);
        markerPosko.setLatLng([POSKO_LAT, POSKO_LNG]);
        markerPosko.setPopupContent(`<div style="text-align:center; font-family:monospace;"><b style="font-size:13px; color:white; display:block; margin-bottom:4px;">TITIK EVAKUASI AMAN</b>${SITE_CONFIG.poskoName}</div>`);
        markerHulu.setLatLng([HULU_LAT, HULU_LNG]);
        markerHilir.setLatLng([HILIR_LAT, HILIR_LNG]);
        if (routingControl && typeof routingControl.setWaypoints === 'function') {
            routingControl.setWaypoints([L.latLng(KALIDERES_LAT, KALIDERES_LNG), L.latLng(POSKO_LAT, POSKO_LNG)]);
        }
        if (recenterMap) {
            map.setView([KALIDERES_LAT, KALIDERES_LNG], 15);
            fetchWeather();
        }
    }
}

function populateSiteSettingsForm() {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('cfg-site-name', SITE_CONFIG.siteName);
    setVal('cfg-node-label', SITE_CONFIG.nodeLabel);
    setVal('cfg-posko-name', SITE_CONFIG.poskoName);
    setVal('cfg-lat', SITE_CONFIG.lat);
    setVal('cfg-lng', SITE_CONFIG.lng);
    setVal('cfg-posko-lat', SITE_CONFIG.poskoLat);
    setVal('cfg-posko-lng', SITE_CONFIG.poskoLng);
    setVal('cfg-tinggi-dasar', SITE_CONFIG.tinggiDasarCm);
    setVal('cfg-batas-waspada', SITE_CONFIG.batasWaspadaCm);
    setVal('cfg-batas-bahaya', SITE_CONFIG.batasBahayaCm);
    setVal('cfg-ats-cutover', SITE_CONFIG.atsCutoverV);
    setVal('cfg-ats-recover', SITE_CONFIG.atsRecoverV);
    setVal('cfg-offline-sec', SITE_CONFIG.offlineTimeoutSec);
    setVal('cfg-yolo-url', SITE_CONFIG.yoloApiUrl || DEFAULT_SITE_CONFIG.yoloApiUrl);
    setVal('cfg-yolo-conf', SITE_CONFIG.yoloConf || DEFAULT_SITE_CONFIG.yoloConf);
    window.updateCalibrationPreview();
}

window.updateCalibrationPreview = function() {
    const dasar   = toNum(document.getElementById('cfg-tinggi-dasar')?.value, TINGGI_DASAR_CM);
    const waspada = toNum(document.getElementById('cfg-batas-waspada')?.value, BATAS_WASPADA_CM);
    const bahaya  = toNum(document.getElementById('cfg-batas-bahaya')?.value, BATAS_BAHAYA_CM);
    const hWasp   = Math.max(0, dasar - waspada).toFixed(1);
    const hBahaya = Math.max(0, dasar - bahaya).toFixed(1);
    const box     = document.getElementById('cfg-calib-preview');
    if (!box) return;
    if (bahaya >= waspada || waspada >= dasar) {
        box.style.borderColor = '#f87171';
        box.style.color       = '#fecaca';
        box.innerText = 'Periksa nilai: Jarak Pantul BAHAYA harus lebih kecil dari WASPADA, dan keduanya lebih kecil dari Tinggi Dasar.';
    } else {
        box.style.borderColor = 'rgba(52, 211, 153, 0.4)';
        box.style.color       = '#a7f3d0';
        box.innerText = `Kalibrasi aktif: Tinggi air >= ${hWasp} cm = WASPADA | Tinggi air >= ${hBahaya} cm = BAHAYA (Dasar ${dasar.toFixed(1)} cm)`;
    }
};

window.toggleSiteSettings = function(forceOpen = null) {
    if (userRole !== 'developer' && forceOpen !== false) return;
    const modal = document.getElementById('site-settings-modal');
    if (!modal) return;
    const shouldOpen = (forceOpen !== null) ? Boolean(forceOpen) : !modal.classList.contains('open');
    if (shouldOpen) {
        populateSiteSettingsForm();
        playVoiceCommandBeep();
    }
    modal.classList.toggle('open', shouldOpen);
    modal.setAttribute('aria-hidden', String(!shouldOpen));
};

window.fillCoordsFromMapCenter = function() {
    if (!map) return;
    const c = map.getCenter();
    const elLat = document.getElementById('cfg-lat');
    const elLng = document.getElementById('cfg-lng');
    if (elLat) elLat.value = c.lat.toFixed(5);
    if (elLng) elLng.value = c.lng.toFixed(5);
    playBeep(950, 'sine', 0.08, 0.04);
};

window.saveSiteSettings = function() {
    if (userRole !== 'developer') return;
    const dasar   = toNum(document.getElementById('cfg-tinggi-dasar')?.value, 30.0);
    const waspada = toNum(document.getElementById('cfg-batas-waspada')?.value, 22.0);
    const bahaya  = toNum(document.getElementById('cfg-batas-bahaya')?.value, 14.0);
    const cutV    = toNum(document.getElementById('cfg-ats-cutover')?.value, 7.0);
    const recV    = toNum(document.getElementById('cfg-ats-recover')?.value, 8.0);

    if (bahaya >= waspada || waspada >= dasar) {
        alert('Nilai kalibrasi sensor air tidak valid. Pastikan: Jarak BAHAYA < Jarak WASPADA < Tinggi Dasar.');
        return;
    }
    if (recV <= cutV) {
        alert('Tegangan pulih Solar harus lebih besar dari tegangan cutover Adaptor.');
        return;
    }

    SITE_CONFIG = {
        siteName: (document.getElementById('cfg-site-name')?.value || '').trim() || DEFAULT_SITE_CONFIG.siteName,
        nodeLabel: (document.getElementById('cfg-node-label')?.value || '').trim() || DEFAULT_SITE_CONFIG.nodeLabel,
        poskoName: (document.getElementById('cfg-posko-name')?.value || '').trim() || DEFAULT_SITE_CONFIG.poskoName,
        lat: toNum(document.getElementById('cfg-lat')?.value, DEFAULT_SITE_CONFIG.lat),
        lng: toNum(document.getElementById('cfg-lng')?.value, DEFAULT_SITE_CONFIG.lng),
        poskoLat: toNum(document.getElementById('cfg-posko-lat')?.value, DEFAULT_SITE_CONFIG.poskoLat),
        poskoLng: toNum(document.getElementById('cfg-posko-lng')?.value, DEFAULT_SITE_CONFIG.poskoLng),
        tinggiDasarCm: dasar,
        batasWaspadaCm: waspada,
        batasBahayaCm: bahaya,
        atsCutoverV: cutV,
        atsRecoverV: recV,
        offlineTimeoutSec: Math.max(15, Math.round(toNum(document.getElementById('cfg-offline-sec')?.value, 60))),
        yoloApiUrl: (document.getElementById('cfg-yolo-url')?.value || '').trim() || DEFAULT_SITE_CONFIG.yoloApiUrl,
        yoloConf: Math.min(0.9, Math.max(0.15, toNum(document.getElementById('cfg-yolo-conf')?.value, 0.35)))
    };

    localStorage.setItem('aegis_site_config', JSON.stringify(SITE_CONFIG));
    database.ref('config/site').set(SITE_CONFIG);
    applySiteConfigToUI(true);
    window.toggleSiteSettings(false);
    playBeep(1250, 'sine', 0.14, 0.06);
    addLog('SYS', `KALIBRASI & LOKASI DISIMPAN: ${SITE_CONFIG.siteName} | Dasar ${dasar}cm | ATS <${cutV}V | Timeout ${SITE_CONFIG.offlineTimeoutSec}s`);
};

window.resetSiteSettingsDefault = function() {
    if (userRole !== 'developer') return;
    SITE_CONFIG = { ...DEFAULT_SITE_CONFIG };
    populateSiteSettingsForm();
    localStorage.setItem('aegis_site_config', JSON.stringify(SITE_CONFIG));
    database.ref('config/site').set(SITE_CONFIG);
    applySiteConfigToUI(true);
    addLog('SYS', 'Pengaturan lokasi dan kalibrasi dikembalikan ke default Kalideres.');
};
