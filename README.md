# Fikstür Kontrol Raporu

Lamine, bükümlü otobüs camlarının fikstür kontrolünde kullanılan kağıt ölçüm formunun dijital hali.
Telefonda çalışır, internet olmadan da kullanılabilir (PWA) ve sunucu gerektirmez.

## İş akışı
0. **Kayıt** sekmesi (cam başına): genel görünüm, refakat kartı, üstten/yandan/önden/alttan fotoğraflar; Cam ID, refakat no.
1. **Girdi**: camın birkaç açıdan fotoğrafı ve teknik resim ya da ölçülü açınım → `parts/<parçaNo>/photos/`
2. **Nokta önerisi (Claude)**: görseller incelenir. Kritik noktalar (büküm başlangıç ve bitişleri, köşe radyüsleri,
   kenar ortaları, serigrafi sınırı, fikstür temas yerleri) numaralanıp `part.json`'a yazılır.
   Çizim `drawing.svg` ya da `drawing.png` olarak kaydedilir. Bu adımda ölçüm yapılmaz, sadece noktaların yeri belirlenir.
3. **Onay**: `editor.html` → noktaları sürükle, ad/tip/nominal/tolerans gir, "Tümünü onayla", "JSON indir".
   İndirilen dosya `parts/<parçaNo>/part.json` yerine konur (ya da "Yerel kaydet" ile sadece o cihazda kalır).
4. **Ölçüm**: telefonda "Yeni rapor" → sıradaki nokta çizimde yanıp söner → değer gir → Enter ile sonraki nokta.
   Değerler kabul aralığındaysa yeşil, şartlı bantta sarı, red ise kırmızı gösterilir. Kağıt formdaki gibi 10 cam vardır, her cam için seri no ve fotoğraf eklenebilir.
5. **Onay ve çıktı**: Karar ile Üretim Onay ve Kalite Onay (ad + zaman damgası) girilir. "PDF" sekmesinde A4 yatay çıktı alınır,
   isteğe bağlı olarak Google Sheets'e gönderilir.

## Tolerans
Fikstür ile cam arasındaki açıklık için:
- **Kabul:** -3 / +5 mm
- **Şartlı kabul:** -4 / +6 mm (sarı)
- **Red:** bunun dışı (kırmızı)

Her nokta için `tolMinus/tolPlus` (kabul) ve `condMinus/condPlus` (şartlı) ayrı ayrı girilir.
Onay ekranı en kötü sonuca göre karar önerir.

## Yapı
```
index.html, js/app.js     Ölçüm uygulaması (ölçüm / tablo / onay / PDF)
editor.html, js/editor.js Nokta editörü
js/drawing.js             Çizim + numaralı nokta katmanı (SVG, koordinatlar 0..1)
js/tol.js                 Tolerans kontrolü
js/db.js                  IndexedDB (raporlar, fotoğraflar telefonda)
js/sheets.js              Google Sheets gönderimi
parts/index.json          Parça listesi
parts/<no>/part.json      Parça tanımı (noktalar, nominal, tolerans, onay)
apps-script/Code.gs       Sheets tarafı
```

### part.json noktası
```json
{ "id": 1, "label": "Üst kenar sol köşe radyüs", "type": "kose_radyus",
  "x": 0.08, "y": 0.12, "nominal": 0, "tolMinus": -1, "tolPlus": 1, "unit": "mm",
  "method": "Fikstür boşluğu (sentil)", "status": "taslak|onayli" }
```
Tipler: `bukum_baslangic, bukum_bitis, kose_radyus, kenar_orta, serigrafi_siniri, fikstur_temas, diger`

## Çalıştırma
ES modülleri ve service worker yüzünden `file://` ile açılmaz; bir HTTP sunucusu gerekir:
```
python3 -m http.server 8000   # → http://localhost:8000
```
Telefonda kullanmak için GitHub Pages ya da benzeri bir statik barındırmaya koyun (HTTPS gerekir).
Ana ekrana eklenince uygulama gibi açılır.

## Google Sheets
1. Yeni bir Google E-Tablo açın → Uzantılar → Apps Script → `apps-script/Code.gs` içeriğini yapıştırın.
2. Dağıt → Yeni dağıtım → Web uygulaması; "Şu kullanıcı olarak çalıştır: Ben", "Erişim: Herkes".
3. Verilen `/exec` URL'sini uygulamada Ayarlar'a girin.
Not: Tarayıcı kısıtı nedeniyle uygulama yanıtı okuyamaz. Kaydın gelip gelmediğini tabloda kontrol edin.
URL'yi bilen herkes tabloya yazabilir; URL'yi paylaşmayın.

## Gizlilik
Depoda parça veya müşteri verisi tutulmaz. Parçalar, noktalar, raporlar ve fotoğraflar sadece telefonun tarayıcısında (IndexedDB) saklanır.
Yedeklemek veya başka cihaza taşımak için editördeki "JSON indir" seçeneğini kullanın.
Raporlar istenirse Google Sheets'e gönderilir.
