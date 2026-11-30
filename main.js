const path = require('path');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { SessionManager } = require('./src/whatsapp');
const { Gonderici } = require('./src/gonderici');
const { SENARYOLAR, listeYukle, dosyaDenetle, mesajiOlustur, sablonUyarilari } = require('./src/liste');
const { gecmisDurumu, gecmisiTemizle } = require('./src/gecmis');

const SENARYO_ADLARI = {
    [SENARYOLAR.mesaj]: 'Sadece yazılı mesaj',
    [SENARYOLAR.ayniDosya]: 'Aynı dosya',
    [SENARYOLAR.kisiselDosya]: 'Kişiselleştirilmiş ayrı dosyalar',
};

let pencere = null;
let session = null;
let gonderici = null;
let aktifListe = { listeYolu: null, ogeler: [], senaryo: SENARYOLAR.kisiselDosya, esleme: null };
let aktifDosya = null;
let gecmisTemizleniyor = false;
// Electron 43+, klasör verilmezse dosya pencerelerini hep İndirilenler'de
// açar; uygulama açık kaldıkça son kullanılan klasörü biz hatırlarız.
let sonKlasor;

/**
 * Portable (kurulumsuz) Windows sürümünde electron-builder bu ortam
 * değişkenini exe'nin bulunduğu klasöre ayarlar. Oturum verilerini
 * AppData yerine exe'nin yanına yazarız ki eşleştirme, uygulama başka
 * bir bilgisayara/USB belleğe taşındığında da geçerli kalsın.
 */
if (process.env.PORTABLE_EXECUTABLE_DIR) {
    app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'WhatsAppGondericiVerileri'));
}

function rendereraGonder(kanal, veri) {
    if (pencere && !pencere.isDestroyed()) {
        pencere.webContents.send(kanal, veri);
    }
}

function createWindow() {
    pencere = new BrowserWindow({
        width: 1000,
        height: 760,
        minWidth: 820,
        minHeight: 600,
        title: 'WhatsApp Gönderici',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
        },
    });

    pencere.loadFile(path.join(__dirname, 'renderer', 'index.html'));

    if (process.env.SMOKE_TEST) {
        pencere.webContents.once('did-finish-load', () => {
            console.log('SMOKE_OK');
            app.quit();
        });
    }
}

app.whenReady().then(() => {
    session = new SessionManager(app.getPath('userData'), (olay) => {
        rendereraGonder('wa-olay', olay);
    });

    gonderici = new Gonderici(session, (ilerleme) => {
        rendereraGonder('gonderim-ilerleme', ilerleme);
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    app.quit();
});

app.on('before-quit', async () => {
    if (gonderici) {
        gonderici.iptal();
    }
    if (session) {
        await session.stop();
    }
});

ipcMain.handle('oturum-baslat', async (_e, oturumAdi) => {
    const ad = String(oturumAdi || 'varsayilan').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    session.start(ad);
});

ipcMain.handle('oturum-kapat', async () => {
    await session.logout();
});

function senaryoNormalize(deger) {
    return Object.values(SENARYOLAR).includes(deger) ? deger : SENARYOLAR.kisiselDosya;
}

/**
 * Listeyi okuyup aktif liste yapar; arayüze gönderilecek sonucu döndürür.
 * Eşleme verilmezse sütunlar otomatik tespit edilir.
 */
async function aktifListeyiYukle(listeYolu, senaryo, eslemeIstegi) {
    const { ogeler, hatalar, alanAdlari, esleme } = await listeYukle(listeYolu, senaryo, eslemeIstegi);
    aktifListe = { listeYolu, ogeler, senaryo, esleme };

    return {
        listeYolu, ogeler, hatalar, alanAdlari, esleme,
        gecmisVar: gecmisDurumu(listeYolu, senaryo).var,
    };
}

ipcMain.handle('liste-sec', async (_e, senaryoHam) => {
    const secim = await dialog.showOpenDialog(pencere, {
        title: 'Gönderim listesi seçin (JSON veya Excel)',
        defaultPath: sonKlasor,
        filters: [
            { name: 'Liste dosyaları', extensions: ['json', 'xlsx'] },
            { name: 'JSON', extensions: ['json'] },
            { name: 'Excel', extensions: ['xlsx'] },
        ],
        properties: ['openFile'],
    });

    if (secim.canceled || secim.filePaths.length === 0) {
        return null;
    }

    const senaryo = senaryoNormalize(senaryoHam);
    const listeYolu = secim.filePaths[0];
    sonKlasor = path.dirname(listeYolu);
    // Yeni dosya seçildiğinde eşleme sıfırlanır (otomatik tespit).
    return aktifListeyiYukle(listeYolu, senaryo);
});

ipcMain.handle('liste-yeniden-dogrula', async (_e, senaryoHam, eslemeIstegi) => {
    if (!aktifListe.listeYolu) {
        return null;
    }

    const senaryo = senaryoNormalize(senaryoHam);
    const istek = eslemeIstegi ?? aktifListe.esleme;
    return aktifListeyiYukle(aktifListe.listeYolu, senaryo, istek);
});

function gecmisTemizlemeOnayi(listeYolu, senaryo) {
    return async ({ basarili }) => {
        let uyari;
        if (basarili === null) {
            uyari = 'Sonuç dosyası okunamadı; kaç başarılı kayıt olduğu bilinmiyor. '
                + 'Geçmişi temizlerseniz daha önce gönderim yapılan kişilere yeniden mesaj gönderilebilir.';
        } else if (basarili === 0) {
            uyari = 'Bu geçmişte başarılı kayıt yok.';
        } else {
            uyari = `Bu listede ${basarili} başarılı kayıt var. Geçmişi temizlerseniz bu kişilere yeniden mesaj gönderilebilir.`;
        }

        const { response } = await dialog.showMessageBox(pencere, {
            type: 'warning',
            title: 'Gönderim Geçmişini Temizle',
            message: 'Gönderim geçmişi temizlensin mi?',
            detail: `Liste: ${path.basename(listeYolu)}\nSenaryo: ${SENARYO_ADLARI[senaryo]}\n\n${uyari}\n\n`
                + 'Sonuç dosyası Çöp Kutusu\'na (Windows\'ta Geri Dönüşüm Kutusu\'na) taşınır. '
                + 'Liste, gönderilecek dosyalar, WhatsApp oturumu ve diğer senaryoların geçmişi değişmez.',
            buttons: ['Vazgeç', 'Geçmişi Temizle'],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
        });

        return response === 1;
    };
}

/**
 * Dönen nesne: { durum: 'temizlendi'|'vazgecildi'|'yok'|'hata', hata?, liste? }.
 * Temizleme başarılı olup liste yeniden yüklenemezse durum 'temizlendi' kalır,
 * liste null döner ve eski öğelerle gönderim yapılamasın diye aktif liste boşaltılır.
 */
ipcMain.handle('gecmisi-temizle', async (_e, senaryoHam) => {
    const { listeYolu, senaryo, esleme } = aktifListe;

    if (!listeYolu) {
        return { durum: 'hata', hata: 'Önce bir liste dosyası seçin.' };
    }
    if (gecmisTemizleniyor) {
        return { durum: 'hata', hata: 'Geçmiş temizleme işlemi zaten sürüyor.' };
    }
    // Senaryo az önce değiştiyse liste henüz yeniden doğrulanıyor olabilir.
    if (senaryoHam !== senaryo) {
        return { durum: 'hata', hata: 'Liste yeniden doğrulanıyor; lütfen tekrar deneyin.' };
    }

    gecmisTemizleniyor = true;
    try {
        const durum = await gecmisiTemizle(listeYolu, senaryo, {
            gonderimSuruyorMu: () => gonderici.calisiyor,
            onayla: gecmisTemizlemeOnayi(listeYolu, senaryo),
            copeTasi: (yol) => shell.trashItem(yol),
        });

        if (durum === 'vazgecildi') {
            return { durum };
        }

        try {
            return { durum, liste: await aktifListeyiYukle(listeYolu, senaryo, esleme) };
        } catch (error) {
            aktifListe = { listeYolu: null, ogeler: [], senaryo, esleme: null };
            return { durum, liste: null, hata: error.message };
        }
    } catch (error) {
        return { durum: 'hata', hata: error.message };
    } finally {
        gecmisTemizleniyor = false;
    }
});

ipcMain.handle('dosya-sec', async () => {
    const secim = await dialog.showOpenDialog(pencere, {
        title: 'Herkese gönderilecek dosyayı seçin',
        defaultPath: sonKlasor,
        properties: ['openFile'],
    });

    if (secim.canceled || secim.filePaths.length === 0) {
        return null;
    }

    const yolu = secim.filePaths[0];
    sonKlasor = path.dirname(yolu);
    const denetim = dosyaDenetle(yolu);

    if (!denetim.gecerli) {
        aktifDosya = null;
        return { hata: denetim.hata };
    }

    aktifDosya = { yolu, ad: path.basename(yolu), belgeMi: denetim.belgeMi };
    return { ad: aktifDosya.ad, belgeMi: denetim.belgeMi, buyuk: denetim.buyuk };
});

ipcMain.handle('mesaj-onizle', (_e, sablon) => {
    if (aktifListe.ogeler.length === 0) {
        return null;
    }

    const oge = aktifListe.ogeler.find((o) => o.durum !== 'onceden-gonderildi')
        ?? aktifListe.ogeler[0];

    return {
        kime: oge.ad ?? oge.numara,
        onizleme: mesajiOlustur(String(sablon ?? ''), oge).trim(),
        uyarilar: sablonUyarilari(String(sablon ?? ''), aktifListe.ogeler),
    };
});

ipcMain.handle('gonderim-baslat', async (_e, ayarlar) => {
    if (!aktifListe.listeYolu) {
        throw new Error('Önce bir liste dosyası seçin.');
    }
    if (gecmisTemizleniyor) {
        throw new Error('Gönderim geçmişi temizlenirken gönderim başlatılamaz.');
    }

    const senaryo = aktifListe.senaryo;
    const minGecikme = Math.max(3, Number(ayarlar?.minGecikme) || 20);
    const maxGecikme = Math.max(minGecikme, Number(ayarlar?.maxGecikme) || 45);
    const mesaj = typeof ayarlar?.mesaj === 'string' ? ayarlar.mesaj : '';

    if (senaryo === SENARYOLAR.mesaj && mesaj.trim() === '') {
        throw new Error('Sadece mesaj senaryosunda mesaj metni boş olamaz.');
    }

    const gonderimAyarlari = { senaryo, minGecikme, maxGecikme, mesaj };

    if (senaryo === SENARYOLAR.ayniDosya) {
        if (!aktifDosya) {
            throw new Error('Aynı dosya senaryosunda önce gönderilecek dosyayı seçin.');
        }
        gonderimAyarlari.dosyaYolu = aktifDosya.yolu;
        gonderimAyarlari.dosyaAdi = aktifDosya.ad;
        gonderimAyarlari.belgeMi = aktifDosya.belgeMi;
    }

    return gonderici.calistir(aktifListe.listeYolu, aktifListe.ogeler, gonderimAyarlari);
});

ipcMain.handle('gonderim-iptal', () => {
    gonderici.iptal();
});
