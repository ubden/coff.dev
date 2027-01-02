# CoffLink for a Raspberry Pi

One file that shows the pins of your Raspberry Pi live in the drawing of [Coff.dev](https://coff.dev). It only looks and never changes a pin.

> **Not tried with a real Raspberry Pi yet.** The tests run it with a program that plays `pinctrl`. If you try it, please tell us what happened.

1. Copy `coff_link.py` to the Raspberry Pi.
2. Start it there: `python3 coff_link.py`. It asks for a password that you choose, and writes its address.
3. In the installed Coff.dev open **Network**, then **My device**, choose **Raspberry Pi**, and type the address and the password.

It needs Python 3.8 or newer and the program `pinctrl` (on older systems `raspi-gpio`). Both come with Raspberry Pi OS. When the pins cannot be read, your user is not in the group `gpio`: start it with `sudo`.

What goes over the line is written in [PROTOCOL.md](../coff-link/PROTOCOL.md#over-wifi). It is not encrypted, and the password is never sent. Only computers in your own network get an answer.

## Türkçe

Raspberry Pi'nin pinlerini [Coff.dev](https://coff.dev)'deki çizimde canlı gösteren tek bir dosya. Pinlere yalnız bakar, onları değiştirmez.

> **Henüz gerçek bir Raspberry Pi'de denenmedi.** Denersen ne olduğunu bize yaz.

1. `coff_link.py` dosyasını Raspberry Pi'ye kopyala.
2. Orada çalıştır: `python3 coff_link.py`. Bir parola seçmeni ister ve adresini yazar.
3. Bilgisayarına kurduğun Coff.dev'de **Ağ** penceresini aç, **Ağdaki cihazım** bölümünde **Raspberry Pi**'yi seç, adresi ve parolayı yaz.

## License

MIT or Apache-2.0, whichever you like better.
