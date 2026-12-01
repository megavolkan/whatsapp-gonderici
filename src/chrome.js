const fs = require('fs');
const path = require('path');

/**
 * whatsapp-web.js'in çalışması için Chromium tabanlı bir tarayıcı gerekir.
 * Kurulum boyutunu küçük tutmak için tarayıcıyı pakete gömmek yerine
 * sistemde kurulu Chrome / Edge / Brave / Chromium aranır.
 */
const MAC_PATHS = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

const WIN_RELATIVE_PATHS = [
    ['Google', 'Chrome', 'Application', 'chrome.exe'],
    ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
    ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
    ['Chromium', 'Application', 'chrome.exe'],
];

function windowsCandidates() {
    const roots = [
        process.env['PROGRAMFILES'],
        process.env['PROGRAMFILES(X86)'],
        process.env['LOCALAPPDATA'],
    ].filter(Boolean);

    const candidates = [];
    for (const root of roots) {
        for (const parts of WIN_RELATIVE_PATHS) {
            candidates.push(path.join(root, ...parts));
        }
    }
    return candidates;
}

function findChrome() {
    if (process.env.WA_CHROME_PATH && fs.existsSync(process.env.WA_CHROME_PATH)) {
        return process.env.WA_CHROME_PATH;
    }

    const candidates = process.platform === 'darwin' ? MAC_PATHS : windowsCandidates();

    for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
            return candidate;
        }
    }

    return null;
}

/**
 * Windows, bazı programlara (ör. kurulum sihirbazı sandığı portable
 * sarmalayıcıya) __COMPAT_LAYER ortam değişkenini ekleyebilir ve alt
 * süreçler bunu devralır. Edge bu değişkeni görünce kendini yeniden
 * başlatır; ilk süreç 0 koduyla kapandığından puppeteer, tarayıcı açıldığı
 * halde "Failed to launch the browser process: Code: 0" hatası verir.
 * Bu yüzden değişken tarayıcıya aktarılmaz ve Edge'e, yeniden başlatmayı
 * atlatan kendi bayrağı verilir.
 */
function tarayiciBaslatmaAyarlari(tarayiciYolu, platform = process.platform, ortam = process.env) {
    const args = ['--no-sandbox', '--disable-setuid-sandbox'];
    const env = { ...ortam };
    let uyumlulukKatmani = null;

    if (platform === 'win32') {
        // Windows'ta değişken adları büyük/küçük harfe duyarsızdır; kopyalanan
        // düz nesne duyarlı olduğundan bütün yazımlar ayrıca aranır.
        for (const ad of Object.keys(env)) {
            if (ad.toUpperCase() === '__COMPAT_LAYER') {
                uyumlulukKatmani = env[ad];
                delete env[ad];
            }
        }

        if (path.win32.basename(tarayiciYolu).toLowerCase() === 'msedge.exe') {
            args.push('--edge-skip-compat-layer-relaunch');
        }
    }

    return { args, env, uyumlulukKatmani };
}

module.exports = { findChrome, tarayiciBaslatmaAyarlari };
