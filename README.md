# CS_App · 18:30 Kartı

Bu klasör, CS. 18:30 özet kartı ön yüzünü ve Google Apps Script arka ucunu içerir.

## Dosya Yapısı

- `index.html` — 18:30 özet kartı arayüzü
- `cs-1830-card.js` — `GET` / `POST` istemci modülü ve durum rozeti
- `cs-logo.svg` — CS. simgesi
- `apps-script/Code.gs` — Google Sheets (`Kural_Defteri`, `18:30_Ozet`) ve Web App kodu
- `.nojekyll`, `.gitignore`, `.github/workflows/pages.yml` — GitHub Pages yayını için yapılandırma

## 1. Google Apps Script Kurulumu

1. Google Sheets içinde yeni bir tablo oluşturun ve `Uzantılar > Apps Script` menüsünü açın.
2. `apps-script/Code.gs` dosyasının içeriğini editöre yapıştırıp kaydedin.
3. Gerekirse Apps Script **Proje Ayarları > Komut dosyası özellikleri** altına `SPREADSHEET_ID` ekleyebilirsiniz (tabloya bağlı script ise otomatik olarak aktif tabloyu kullanır).
4. Fonksiyon açılır listesinden sırasıyla çalıştırın:
   - `setupCsSheets` — `Kural_Defteri` (8 sütun) ve `18:30_Ozet` (4 sütun) sayfalarını oluşturur.
   - `testAndCleanupUndo` — `undo_test:R-001:YYYY-MM-DD` notuyla `doPost` geri alma akışını doğrular, test satırını siler ve kuralı `auto` (`2/2`) durumuna döndürür.
   - `setupDaily1830Trigger` — Her gün 18:30 (`Europe/Istanbul`) tetikleyicisini kurar.
5. **Dağıt > Yeni dağıtım > Web uygulaması** seçeneğiyle yayınlayın ve çıkan `/exec` adresini (`<WEB_APP_URL>`) kopyalayın.

## 2. Web App Adresini Bağlama

`index.html` dosyasındaki aşağıdaki satırı `<WEB_APP_URL>` değerinizle değiştirin:

```js
const WEB_APP_URL = 'YOUR_APPS_SCRIPT_EXEC_URL';
```

Örnek:

```js
const WEB_APP_URL = '<WEB_APP_URL>';
```

## 3. Git ve GitHub Pages

Git kurulduktan sonra proje klasöründe şu komutları çalıştırın:

```powershell
cd "G:\Drive'ım\Antigravity Projeleri\CS_App"
git init -b main
git add .
git commit -m "Initial commit: CS_App 18:30 card and Apps Script backend"
git remote add origin https://github.com/<KULLANICI_ADI>/CS_App.git
git push -u origin main
```

GitHub deposunda **Settings > Pages > Build and deployment > Source** ayarını **GitHub Actions** olarak seçin. Yayın tamamlandığında adresiniz:

`https://<KULLANICI_ADI>.github.io/CS_App/`
