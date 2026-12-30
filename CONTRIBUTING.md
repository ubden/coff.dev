# Contributing

[Türkçe aşağıda](#katkı)

Bug reports, part data, drawings, lessons and code are welcome. You may write in English or Turkish.

## Before you start

- For anything larger than a small fix, open an issue first so we agree on the approach.
- Accepted work is merged under your own name.
- By contributing you license your work under the license of that part of the repository (see the table in the [README](README.md#license)).

## Rules for data and drawings

- Every value needs its source: address, page and date. If you could not confirm a value, leave it out; the program shows it as "unknown".
- Do not copy drawings, code or text whose license does not allow it. In particular, nothing may come from AGPL or GPL projects, or from Fritzing graphics.
- Write brand and model names as plain text. Do not draw logos.

## Rules for commits

Turn the checks on once per clone:

```sh
git config core.hooksPath tools/hooks
```

They stop a commit that

- contains `.claude/` or `CLAUDE.md`,
- credits an AI assistant as author or co-author,
- contains a private key or an access token.

CI runs the same checks. You are the author of what you send: read it, understand it and test it, whichever tools you used.

---

# Katkı

Hata bildirimi, parça verisi, çizim, ders ve kod katkısı bekliyoruz. Türkçe ya da İngilizce yazabilirsin.

## Başlamadan önce

- Küçük bir düzeltmeden büyük işler için önce issue aç, yolu birlikte belirleyelim.
- Kabul edilen katkı kendi adınla birleşir.
- Katkın, deponun o bölümünün lisansıyla yayımlanır ([README](README.tr.md#lisans) içindeki tablo).

## Veri ve çizim kuralları

- Her değerin kaynağı yazılır: adres, sayfa, tarih. Doğrulayamadığın değeri ekleme; program onu "bilinmiyor" gösterir.
- Lisansı izin vermeyen çizim, kod ya da metin kopyalanmaz. AGPL ve GPL projelerinden ve Fritzing çizimlerinden hiçbir şey alınmaz.
- Marka ve model adı düz yazıyla durur, logo çizilmez.

## Commit kuralları

Denetimleri her kopyada bir kez aç:

```sh
git config core.hooksPath tools/hooks
```

Şunları içeren commit durdurulur:

- `.claude/` ya da `CLAUDE.md`,
- bir yapay zekâ yardımcısını yazar ya da ortak yazar gösteren satır,
- özel anahtar ya da erişim belirteci.

CI aynı denetimi yapar. Gönderdiğin işin yazarı sensin: hangi aracı kullanmış olursan ol, oku, anla ve dene.
