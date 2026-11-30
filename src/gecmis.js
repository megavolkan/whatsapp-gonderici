const fs = require('fs');
const { sonucDosyaYolu } = require('./liste');

/**
 * Listenin verilen senaryodaki gönderim geçmişini özetler. Dosya var ama
 * okunamıyorsa başarılı kayıt sayısı null döner (0 ile karışmasın).
 */
function gecmisDurumu(listeYolu, senaryo) {
    const yol = sonucDosyaYolu(listeYolu, senaryo);

    if (!fs.existsSync(yol)) {
        return { var: false, yol, basarili: 0 };
    }

    try {
        const kayitlar = Object.values(JSON.parse(fs.readFileSync(yol, 'utf8')));
        return { var: true, yol, basarili: kayitlar.filter((k) => k?.durum === 'basarili').length };
    } catch {
        return { var: true, yol, basarili: null };
    }
}

/**
 * Yalnızca verilen liste + senaryonun sonuç dosyasını, onay alındıktan sonra
 * Çöp Kutusu'na taşır. Taşıma başarısız olursa kalıcı silmeye DÜŞÜLMEZ:
 * yanlışlıkla temizlenen geçmiş herkese yeniden gönderim demektir, dosya
 * geri alınabilir kalmalıdır.
 *
 * @param {object} islemler
 * @param {() => boolean} islemler.gonderimSuruyorMu Süren gönderim, bellekteki
 *   eski geçmişi dosyaya geri yazacağından onaydan önce ve sonra denetlenir.
 * @param {(durum: object) => Promise<boolean>} islemler.onayla
 * @param {(yol: string) => Promise<void>} islemler.copeTasi
 * @returns {Promise<'temizlendi'|'vazgecildi'|'yok'>}
 */
async function gecmisiTemizle(listeYolu, senaryo, { gonderimSuruyorMu, onayla, copeTasi }) {
    const gonderimiDenetle = () => {
        if (gonderimSuruyorMu()) {
            throw new Error('Gönderim sürerken geçmiş temizlenemez.');
        }
    };

    gonderimiDenetle();

    const durum = gecmisDurumu(listeYolu, senaryo);
    if (!durum.var) {
        return 'yok';
    }

    if (!await onayla(durum)) {
        return 'vazgecildi';
    }

    gonderimiDenetle();

    try {
        await copeTasi(durum.yol);
    } catch (error) {
        throw new Error(`Sonuç dosyası Çöp Kutusu'na taşınamadı, geçmiş korunuyor. Ayrıntı: ${error.message}`);
    }

    if (fs.existsSync(durum.yol)) {
        throw new Error('Sonuç dosyası Çöp Kutusu\'na taşınamadı, geçmiş korunuyor.');
    }

    return 'temizlendi';
}

module.exports = { gecmisDurumu, gecmisiTemizle };
