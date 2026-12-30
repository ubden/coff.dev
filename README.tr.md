# Coff.dev

Windows, macOS ve Linux için açık kaynak elektronik laboratuvarı. Gerçek kartları ve parçaları yerleştir, kablola, kodunu yaz, devreyi çalıştır ve masandaki gerçek kartı bağla.

[English](README.md)

> **Durum: geliştirmenin başındayız.** Henüz indirilecek bir şey yok. Aşağıdaki liste bugün çalışanı değil, yaptığımız işi anlatır.

## Ne yapıyoruz

- **Gerçek kart ve parçalar.** Gerçek ürünlerin çizimleri. Her pin ve entegre tıklanır; ne işe yaradığını, sınırlarını ve değerin kaynağını gösterir.
- **Gerçek devre.** Pinler, direnci olan birer gerilim kaynağıdır. Akım, kısa devre ve 5 V / 3,3 V hataları böylece görünür.
- **Kendi kartın, canlı.** Kartı USB'ye tak, pinleri çizimde yansın.
- **İnternetsiz çalışır.** Derleme ve simülasyon kendi bilgisayarında, hesap açmadan yapılır.
- **2D ve 3D.** Aynı proje masa üstü çizim ya da hareket eden bir robot olarak görünür.
- **Arıza bulma.** Kablo ya da kod hatasını gösteren kurallar, istersen yapay zekâ açıklaması.
- **Türkçe ve İngilizce** ilk günden.

## Nasıl yapılıyor

Simülasyon motoru Rust ile yazılıyor. Arayüz Tauri, React ve TypeScript kullanıyor. Birkaç açık kaynak mikrodenetleyici motoru tek bir arayüzün arkasında duruyor; her kart ailesi kendisine en uygun olanı kullanıyor.

## Depo

| Yol | İçinde |
|---|---|
| `data/` | Aday kart ve parçalar, henüz doğrulanmadı |
| `tools/` | Depo kuralları ve yardımcı betikler |

Diğer klasörler iş ilerledikçe eklenecek.

## Katkı

[CONTRIBUTING.md](CONTRIBUTING.md) dosyasına bak. Güvenlik sorunlarını [SECURITY.md](SECURITY.md) dosyasındaki yolla bildir. İkisinde de Türkçe bölüm var; Türkçe yazabilirsin.

## Lisans

| Ne | Lisans |
|---|---|
| Kod | [MIT](LICENSE-MIT) ya da [Apache-2.0](LICENSE-APACHE), seçim senin |
| Çizimler ve dersler | [CC BY-SA 4.0](LICENSES/CC-BY-SA-4.0.txt) |
| Pin ve parça verisi | [CC0 1.0](LICENSES/CC0-1.0.txt) |

Kart ve parça adları sahiplerine aittir. Yalnız bir çizimin ya da değerin hangi ürünü anlattığını belirtmek için kullanılır. Coff.dev'in bu şirketlerle bağı yoktur ve onların onayını taşımaz.

Yapan: Ubden®. İletişim: support@ubden.com
