# The network

Boards with WiFi, a Raspberry Pi and the phone on the desk share a network inside of the lab. Nothing of it leaves your computer until you open a way yourself. The button **Network** in the head of the desk shows who is in it, what goes through the air, and the ways to the real world.

| | In a browser | Installed program |
|---|---|---|
| Routers, scans, packets, `.pcap` files | Yes | Yes |
| The page of a board on the phone of the desk | Yes | Yes |
| Requests to the real internet over `https` | If the site allows it (CORS) | Yes |
| Requests to the real internet over `http` | Only from a page that was opened over `http` | Yes |
| The time of the real day, public MQTT brokers | Yes | Yes |
| The page of a board in the real browser | No | Yes |
| Devices that you have at home | No | Yes |

The last two rows and the way to the internet are tested with servers and devices that we play ourselves. **They have not been tried with real devices yet.** If you try one, [tell us](https://github.com/ubden/coff.dev/issues) what happened.

## A router on the desk

Without a router every board finds a ready network called `Coff-WiFi` with the password `coffcoff`, and this network leads to the internet of the lab.

Put the part **WiFi router (access point)** on the desk, and its network takes the place of the ready one. You can put several of them there. Each one has these settings:

| Setting | What it does |
|---|---|
| Name, password | What the program writes in `WiFi.begin`. An empty password means open to everybody. Do not write the password of your home: it travels with the project |
| Band, channel | The ESP32, ESP8266, Pico W and the boards of Arduino hear 2.4 GHz only, the ESP32-C5 and most Raspberry Pi computers hear both. A router that sends at 5 GHz alone stays unseen, as at home |
| 10 cm on the desk count as | How many metres they are. The signal gets weaker with the distance to the board |
| Internet | Without it, boards reach each other but nothing outside |
| Welcome page | As in a café: who joins gets to the internet only after saying yes on a page |
| In lists of networks | A hidden name does not show up in a scan, but who knows it can join |
| Only these MAC addresses may join | Everybody else is sent away |

While the circuit runs you can pull its plug or put walls in between. The signal is worked out with the formula of ITU-R P.1238 for homes. Below -90 dBm a board cannot join, and below -92 dBm it loses the network after about six seconds. When two routers share a name, a board that lost one goes on with the other, as the real one does. It does not change over while the first one still reaches it. An ESP32 joins the first one that it finds, unless the program asks for the strongest (`WiFi.setScanMethod`, `WiFi.setSortMethod`).

`WiFi.status()`, `WiFi.RSSI()`, the scan, the events and the reasons for a lost network have the numbers of the real libraries, in Arduino C++ (`WiFi.h`, `ESP8266WiFi.h`, `WiFiS3.h`, `WiFiNINA.h`) and in MicroPython (`network.WLAN`). A hint beside the program says in words what went wrong: wrong password, name not found, not on the list, too far away.

A program may choose its own address with `WiFi.config` or `ifconfig`. The order of the addresses is the one of each board. The first router on the desk is `192.168.1.1`, the next one `192.168.2.1`, and the boards get the numbers from 100 on. As on real boards, a wrong gateway keeps a board away from the internet, and without a DNS address it finds no names.

## Packets

The list shows every packet with its time, who sent it, who gets it, its kind and what it says in simple words. Click one to see its envelopes (WiFi, LLC, IP, TCP or UDP, and the content) and all its bytes. Filter by kind, by name, by address or by words that stand inside.

These kinds exist: WiFi (join, leave, scan), ARP, DHCP, DNS, mDNS, NTP, TCP, UDP, HTTP, HTTPS, WebSocket, MQTT and ESP-NOW. The last 3000 packets are kept, or 4 MB of them.

**Save (.pcap)** writes the packets of the list into a file that [Wireshark](https://www.wireshark.org) opens: 802.11 frames with IP, TCP and UDP headers and correct checksums. Three things differ from what an antenna would catch:

- The frames are not encrypted, although the network has a password. You see them as the router sees them. The handshake of WPA2 is not in the file.
- Beacons, acknowledgements of the radio and repeated frames are left out, because they would fill the list.
- Of HTTPS only the beginning is real: the name of the server can be read. Behind it stand zeros in the right length.

## Out to the internet

Nothing goes out at first. A program that asks for a page gets the answer that a board without internet gets, and a hint says so. Open **Network > Internet** and press **Open the internet** to let the programs of this project out.

**What that means:** the sites see the internet address of your home and get everything that the program sends. If the project comes from somebody else, read its program first. The switch is never saved. It is off again as soon as another project comes to the desk, and when the program starts. When an assistant changes a program of the project, the way is shut too, so that you can read the program before you open it again.

What passes:

| What | How |
|---|---|
| HTTP and HTTPS | `HTTPClient`, `ESP8266HTTPClient`, `WiFiClient` and `WiFiClientSecure` with a request written by hand, `WiFiSSLClient`, `requests` and `urequests` in MicroPython, `requests` and `urllib` on a Raspberry Pi |
| NTP | No packet goes out. The answer is the clock of your computer |
| MQTT | To `broker.hivemq.com`, `broker.emqx.io` and `test.mosquitto.org`, through the WebSocket that each of them offers. Everybody can read along there. Every other name leads to the broker that the lab plays |

Everything else is refused with a hint: other protocols, plain UDP, and every port below 1024 but 80 and 443, because mail, printers and shared files are there.

**Limits:** 64 KB for a request, 1 MB for an answer, 4 requests at once, 60 in a minute, 20 seconds for each. MQTT: 5 messages in a second.

**Your home stays shut.** Addresses in your network, this computer and special ranges are refused, also when a name on the internet leads there. A redirect is looked at again. If a program should reach a device of your own, press **Allow** beside its address in the list. That counts for this one address and port, until another project is opened. In a browser nobody can see where a name leads before it is asked; there the browser protects your network with rules of its own.

**CORS.** A browser shows a page the answer of another site only if that site agrees. Many services for makers do, many others do not. The installed program has lines of its own and no such limit. Only where a school or an office lets nothing but browsers out does it ask like one, and then the limit is there too. A real board has none of this, and the hint says so.

**Certificates.** `setInsecure()` connects and a hint reminds you that nobody was checked. `setCACert(...)` needs a complete certificate. Your computer checks the server with the list that it has, not with your text, so a wrong but complete certificate is not noticed here. A server that your computer does not trust is not reached, not even with `setInsecure()`. A `WiFiClientSecure` that was told nothing does not connect, as on the real board.

**The list of addresses** shows what the programs asked for and what became of it, also while the way is shut. So you can read what a foreign project wants before you let it out.

## The page of a board in your browser

In the installed program choose **Network > In the browser**, pick a board that serves a page and press **Open the door**. Coff.dev opens a port on `127.0.0.1`, shows the address and copies it for you. No other computer can reach it. It closes when the circuit stops.

**My phone in the same network may open it too** is a second switch. It is off, and the system asks you once more before it opens. Then everybody in your network can open the page while the circuit runs.

HTML pages, pictures, forms, WebSockets and server-sent events come through. A page that names the address of its board is led to the door.

## Devices that you have at home

**Network > My device** talks to one device that you choose. Coff.dev searches for nothing: you type the address, the system asks you, and only that address is used. The password is not kept. The device is asked only as long as you look at it, and it switches only when you click. Programs on the desk cannot use this permission.

| Device | What you see | What it needs |
|---|---|---|
| My board, over WiFi | Its pins on the drawing, as with the USB cable | The library [CoffLink](../firmware/coff-link/README.md#without-a-cable) on an ESP32, ESP8266 or Pico W, and a password |
| Raspberry Pi | Its pins on the drawing. It only looks | [One Python file](../firmware/coff-link-pi/README.md), started on the Raspberry Pi, and a password |
| WLED | The strip and its parts: on, brightness, colour | Nothing |
| Tasmota | Switches, light and measured values | Its web password, if it has one |
| ESPHome | Lights, switches, fans and values, as they change | `web_server:` in its configuration, and its name and password, if it has them |

Covers, locks and heaters of ESPHome are shown but cannot be switched from here. Devices that speak only `https` do not work yet. What CoffLink sends through the air is written in [PROTOCOL.md](../firmware/coff-link/PROTOCOL.md#over-wifi). It is not encrypted, so use it in your own network only.

## Assistants, tests and the command line

An assistant that tries a circuit, `coff run` and the server for other programs have the network of the lab and nothing else. They cannot open the way to the internet and cannot reach your devices. A test can ask for a page (`visit`, `page`) and for packets that went through the air (`packets`), see [lesson-format.md](lesson-format.md) and [command-line.md](command-line.md).

## What is not there yet

- IPv6, WPA3 and networks of companies with a user name.
- FTP, mail, CoAP and other protocols to the real internet. Inside of the lab any TCP and UDP works between boards.
- HTTPS pages that a board serves itself.
- Ethernet shields and mobile networks.
