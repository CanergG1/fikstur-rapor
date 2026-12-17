# Fikstür Kontrol

Bükümlü lamine otobüs camlarının fikstür kontrol raporu. Kağıt formun yerine geçer.
Telefonda çalışır, internet olmadan da kullanılabilir. Raporlar istenirse Google Sheets'e, fotoğraflar Google Drive'a gider.

Uygulama: https://canergg1.github.io/fikstur-rapor/ (Safari → Paylaş → Ana Ekrana Ekle)

## Akış
1. **Kart:** rapor bilgileri (operatör, vardiya ve fikstür son girilenden otomatik gelir), iş emri kartı, cam ID ve fotoğraflar (birden fazla seçilebilir).
2. **Ölçüm:** çizimde sıradaki nokta yanıp söner. Değer büyük tuş takımıyla girilir (eksi için ± tuşu), **İleri** ile sonraki noktaya geçilir.
   Ölçek çubuğu değerin kabul, şartlı ve red bölgelerinden hangisinde olduğunu gösterir.
3. **Tablo:** tüm ölçümler. Hücreye dokununca o noktaya gidilir.
4. **Bitir:** özet, tolerans dışı noktaların listesi, karar (önerilen karar işaretli), üretim ve kalite onayı, **Raporu tamamla ve gönder**, PDF.

İnternet yoksa rapor kuyruğa alınır, bağlantı gelince kendiliğinden gönderilir.

## Tolerans
Fikstür ile cam arasındaki açıklık için:
- **Kabul:** -3 / +5 mm
- **Şartlı kabul:** -4 / +6 mm
- **Red:** bunun dışı

Tolerans her nokta için Nokta editöründen değiştirilebilir.

## Google bağlantısı (bir kez, yaklaşık 5 dakika)
1. Google Drive'da yeni bir **E-Tablo** açın.
2. **Uzantılar → Apps Script** → mevcut kodu silip [`apps-script/Code.gs`](apps-script/Code.gs) içeriğini yapıştırın → Kaydet.
3. Fonksiyon listesinden **setup** → **Çalıştır** → izin verin. ("Google bu uygulamayı doğrulamadı" uyarısında: Gelişmiş → Git.)
4. **Dağıt → Yeni dağıtım → Web uygulaması**: "Şu kullanıcı olarak çalıştır: **Ben**", "Erişimi olan: **Herkes**" → Dağıt.
5. Verilen `…/exec` adresini uygulamada **Ayarlar → Google bağlantısı**'na yapıştırın → **Bağlantıyı test et**.

E-Tabloda oluşan sayfalar:

| Sayfa / klasör | İçerik |
|---|---|
| **Olcumler** | Her ölçüm bir satır. Sonuç sütunu renkli. |
| **Raporlar** | Her rapor bir satır: kabul/şartlı/red sayıları, karar, onaylar, fotoğraf klasörü bağlantısı. |
| **Nokta Analizi** | Nokta başına ölçüm sayısı, ortalama, en düşük/en yüksek değer ve kabul/şartlı/red dağılımı. Hangi noktanın sorunlu olduğunu gösterir. |
| Drive → **Fikstür Kontrol/Raporlar** | Rapor başına fotoğraf klasörü |
| Drive → **Fikstür Kontrol/Parcalar** | Onaylı parça tanımları. Diğer telefonlar "Parçaları buluttan al" ile çeker. |

Aynı rapor tekrar gönderilirse eski satırları silinip yenileri yazılır, kayıt çiftlenmez.
Kodu güncellerseniz: Dağıt → Dağıtımları yönet → düzenle → Sürüm: **Yeni sürüm** (adres değişmez).
Ek güvenlik için `Code.gs` içindeki `API_KEY` alanına bir şifre yazıp aynısını Ayarlar'daki "Erişim anahtarı" alanına girebilirsiniz.

## Yeni ölçüm ve çizim (Nokta editörü)

**+ Yeni ölçüm oluştur** → teknik resim no ve mamul adı girilir. Ardından üç yoldan biri seçilir: teknik resimden çizim, fotoğrafı olduğu gibi arka plan yapmak ya da boş şablon.

**Teknik resimden çizim:** Teknik resmin fotoğrafı seçilir ve kağıt otomatik düzleştirilir. Ardından camın **dış** köşelerine sırayla dokunulur.
- **Büyüteç:** parmağın üstünde çıkar, dokunulan yeri gösterir.
- **🧲 Yapışma:** nokta en yakın çizgi köşesine oturur.
- **Yakınlaştırma:** iki parmakla ya da ＋/－ düğmeleriyle yakınlaştırılır, iki parmakla kaydırılır.
- **Düzeltme:** köşe sürüklenir, basılı tutulursa silinir.
- **Ölçek:** cam eni ve boyu girilirse çizim bu ölçülere göre ölçeklenir.

Fotoğraf hiçbir sunucuya gönderilmez. OpenCV (yaklaşık 10 MB) ilk kullanımda bir kez iner.

Çizim oluşunca noktalar elle eklenir; eklerken ve taşırken de büyüteç çıkar. Nokta silmek için noktaya basılı tutulur ya da listedeki kırmızı **−** kullanılır. Onaydan sonra **Ölçüme başla** düğmesi bu parça için yeni bir rapor açar.

## Kullanıcılar ve giriş

Uygulama giriş yapmadan açılmaz. Kontrol Google tarafında (Apps Script) yapılır; giriş yapmayan kimse veri okuyamaz ya da gönderemez.

- **İlk yönetici:** E-tabloda **Fikstür → İlk yöneticiyi oluştur** menüsünü kullanın. Bu menüyü yalnızca e-tablo sahibi çalıştırabilir.
- **Diğer kullanıcılar:** Yönetici uygulamada **Ayarlar → Kullanıcı yönetimi**'nden yeni kullanıcı açar, şifre verir ya da sıfırlar. Kullanıcıyı yönetici yapabilir veya hesabını kapatabilir.
- **Şifreler:** Düz metin olarak saklanmaz; "Kullanicilar" sayfasında tuzlu SHA-256 özeti tutulur. Art arda 5 hatalı denemede giriş 10 dakika kilitlenir.
- **Oturum:** 30 gün geçerlidir ve çevrimdışıyken de çalışır. Şifre değişince ya da hesap kapanınca o kişinin oturumları kapanır.
- **Kayıt bilgisi:** Raporlarda operatör adı ve "Gönderen" bilgisi giriş yapan kullanıcıdan alınır. Nokta setini onaylayan da giriş yapan kullanıcıdır.
- **Yeni telefon:** Google bağlantı adresi `js/config.js` içinde tanımlı; uygulama otomatik bağlanır. Kişiye yalnızca site adresi gönderilir, kişi kendi kullanıcı adı ve şifresiyle girer. Telefonda Paylaş → "Ana Ekrana Ekle" ile uygulama gibi kullanılır.

## Gizlilik
Bu depo herkese açıktır ve sadece uygulama kodunu içerir. Parça çizimleri, iş emirleri, ölçümler ve fotoğraflar telefonda (IndexedDB) ve sizin Google hesabınızda tutulur.
Parça paketleri `editor.html#ice-aktar=…` bağlantısıyla yüklenir. `#` sonrası kısım sunucuya gönderilmez.

## Yapı
```
index.html, js/app.js     Uygulama (Kart / Ölçüm / Tablo / Bitir / PDF / Ayarlar)
editor.html, js/editor.js Parça ve nokta editörü, paket içe aktarma
js/sync.js                Apps Script bağlantısı, gönderim kuyruğu, parça paylaşımı
js/tol.js                 Tolerans ve sonuç hesapları
js/drawing.js             Çizim ve numaralı nokta katmanı (SVG)
js/db.js, js/parts.js     Telefondaki veri (IndexedDB)
apps-script/Code.gs       Google tarafı (Sheets + Drive)
```
