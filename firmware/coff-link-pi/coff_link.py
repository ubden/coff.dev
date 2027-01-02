#!/usr/bin/env python3
"""Shows the pins of this Raspberry Pi live in the drawing of Coff.dev.

Raspberry Pi'nin pinlerini Coff.dev'deki çizimde canlı gösterir.

    python3 coff_link.py

It asks for a password of your choice and writes the address of this Raspberry Pi. In Coff.dev open "Network",
then "My device", and type both of them there. Ctrl+C ends it.

It only looks: it never changes a pin. It needs nothing but the Python and the program "pinctrl" that come with
Raspberry Pi OS (on older ones "raspi-gpio"). What it sends is written down in PROTOCOL.md of CoffLink.

SPDX-License-Identifier: MIT OR Apache-2.0
"""

import argparse
import getpass
import hashlib
import hmac
import ipaddress
import os
import re
import secrets
import socket
import subprocess
import sys
import time

VERSION = "0.1.0"
PORT = 2633
# The pins of the row with 40 pins. 0 and 1 belong to add-on boards.
PINS = range(2, 28)
# Seconds: between two looks, until each pin is told again, until the next hello, and for the greeting.
LOOK = 0.1
FULL = 2
HELLO = 10
PATIENCE = 5
# Seconds without a word of the computer until it counts as gone, and after a wrong password.
SILENCE = 5
REST = 1
# Signs that fit into one frame.
MOST = 51

# What the beginning of the name in /proc/device-tree/model means in the catalogue of Coff.dev. The longer ones first.
BOARDS = (
    ("Raspberry Pi Zero 2", "raspberry-pi/zero-2-w", "BCM2710A1"),
    ("Raspberry Pi Zero W", "raspberry-pi/zero-w", "BCM2835"),
    ("Raspberry Pi Zero", "raspberry-pi/zero", "BCM2835"),
    ("Raspberry Pi 5", "raspberry-pi/5", "BCM2712"),
    ("Raspberry Pi 4 Model B", "raspberry-pi/4-model-b", "BCM2711"),
    ("Raspberry Pi 3 Model B Plus", "raspberry-pi/3-model-b-plus", "BCM2837"),
    ("Raspberry Pi 3 Model A Plus", "raspberry-pi/3-model-a-plus", "BCM2837"),
    ("Raspberry Pi 3 Model B", "raspberry-pi/3-model-b", "BCM2837"),
    ("Raspberry Pi 2 Model B", "raspberry-pi/2-model-b", "BCM2836"),
    ("Raspberry Pi Model B Plus", "raspberry-pi/1-model-b-plus", "BCM2835"),
)


def board():
    """The name of the catalogue and the chip, as far as somebody knows them."""
    try:
        with open("/proc/device-tree/model", encoding="utf-8") as file:
            model = file.read()
    except OSError:
        return "", ""
    return next(((name, chip) for start, name, chip in BOARDS if model.startswith(start)), ("", ""))


# ---- The pins

# " 17: op dh pd | hi // GPIO17 = output"
PINCTRL = re.compile(r"^\s*(\d+):\s+(\w\w)\s+(?:(?:dh|dl|--)\s+)?(\w\w|--)\s+\|\s+(hi|lo|--)")
# "GPIO 17: level=1 func=OUTPUT pull=DOWN", and older ones with "fsel=1" or "alt=0" in between
RASPI_GPIO = re.compile(r"^GPIO (\d+): level=([01])(?: (?:fsel|alt)=\d+)* func=(\w+)(?: pull=(\w+))?")


def read_line(line):
    """The number of a pin and the letter for what it does. None: nothing to tell."""
    found = PINCTRL.match(line)
    if found:
        pin, what, pull, level = found.groups()
        if what == "no" or level == "--":
            return None
        letter = "O" if what == "op" else ("U" if pull == "pu" else "I") if what == "ip" else "X"
        return int(pin), letter if level == "hi" else letter.lower()
    found = RASPI_GPIO.match(line)
    if found:
        pin, level, what, pull = found.groups()
        letter = "O" if what == "OUTPUT" else ("U" if pull == "UP" else "I") if what == "INPUT" else "X"
        return int(pin), letter if level == "1" else letter.lower()
    return None


class Pins:
    """Asks the program of the system. Its command is fixed, and nothing of it changes a pin."""

    def __init__(self, tools=("pinctrl", "raspi-gpio")):
        self.tools = tools

    def read(self):
        for tool in self.tools:
            try:
                done = subprocess.run([tool, "get", f"{PINS[0]}-{PINS[-1]}"], capture_output=True, text=True, timeout=2, check=True)
            except (OSError, subprocess.SubprocessError):
                continue
            pins = dict(filter(None, map(read_line, done.stdout.splitlines())))
            if pins:
                # The next look does not try the other one first.
                self.tools = (tool,)
                return {n: letter for n, letter in pins.items() if n in PINS}
        return {}


# ---- Frames


def checksum(words):
    """CRC-16/CCITT-FALSE."""
    total = 0xFFFF
    for sign in words.encode("ascii"):
        total ^= sign << 8
        for _ in range(8):
            total = (total << 1 ^ 0x1021 if total & 0x8000 else total << 1) & 0xFFFF
    return f"{total:04X}"


class Talk:
    """One conversation with a computer that knows the password."""

    def __init__(self, line, pins):
        self.line = line
        self.pins = pins
        self.count = 0
        self.said = {}
        self.full = self.hello = 0

    def send(self, kind, payload):
        words = f"1{kind}{self.count:02X}{payload}"
        self.count = self.count + 1 & 255
        self.line.sendall(f"\x02{words}*{checksum(words)}\n".encode("ascii"))

    def greet(self):
        name, chip = board()
        self.send("h", f"l={VERSION};n=g;v=3300")
        self.send("h", f"b={name}")
        self.send("h", f"c={chip};p={PINS[0]}-{PINS[-1]};e")

    def tell(self, now):
        if now >= self.hello:
            self.greet()
            self.hello = now + HELLO
        if now >= self.full:
            self.said = {}
            self.full = now + FULL
        pins = self.pins.read()
        items = [f"{n}{letter}" for n, letter in sorted(pins.items()) if self.said.get(n) != letter]
        items += [f"{n}N" for n in self.said if n not in pins]
        self.said = pins
        payload = ""
        for item in items:
            if len(payload) + len(item) > MOST:
                self.send("s", payload)
                payload = ""
            payload += item
        if payload:
            self.send("s", payload)

    def run(self):
        heard = time.monotonic()
        self.line.settimeout(LOOK)
        while time.monotonic() - heard < SILENCE:
            try:
                words = self.line.recv(256)
                if not words:
                    return
                heard = time.monotonic()
                if b"\x02?" in words:
                    self.full = self.hello = 0
                else:
                    # A sign of life. The next look comes at its usual moment.
                    time.sleep(LOOK / 2)
            except TimeoutError:
                pass
            except socket.timeout:
                pass
            self.tell(time.monotonic())


# ---- The greeting


def proof(password, who, mine, theirs):
    return hmac.new(password, f"{who} {mine} {theirs}".encode("ascii"), hashlib.sha256).hexdigest()


def greeting(line, password):
    """True: the other side knows the password."""
    mine = secrets.token_hex(16)
    line.settimeout(PATIENCE)
    line.sendall(f"CoffLink 1 {mine}\n".encode("ascii"))
    got = b""
    end = time.monotonic() + PATIENCE
    while b"\n" not in got:
        more = line.recv(128)
        if not more or len(got) > 128 or time.monotonic() > end:
            return None
        got += more
    found = re.fullmatch(rb"([0-9a-f]{32}) ([0-9a-f]{64})", got.split(b"\n")[0].rstrip(b"\r"))
    if not found:
        line.sendall(b"no\n")
        return False
    theirs = found[1].decode("ascii")
    if not hmac.compare_digest(found[2].decode("ascii"), proof(password, "computer", mine, theirs)):
        line.sendall(b"no\n")
        return False
    line.sendall(f"ok {proof(password, 'board', mine, theirs)}\n".encode("ascii"))
    return True


def at_home(address):
    """Nobody from the open internet gets in, even where a router lets them through."""
    ip = ipaddress.ip_address(address.split("%")[0])
    return ip.is_private or ip.is_loopback or ip.is_link_local


def serve(door, password, pins):
    while True:
        line, (address, *_) = door.accept()
        with line:
            if not at_home(address):
                continue
            try:
                line.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                fine = greeting(line, password)
                if fine:
                    print(f"Bağlandı / connected: {address}", flush=True)
                    Talk(line, pins).run()
                    print("Bağlantı bitti / disconnected", flush=True)
            except OSError:
                fine = None
        if fine is False:
            print(f"Parola uymadı / wrong password: {address}", flush=True)
            time.sleep(REST)


def own_address():
    """The address in the home network. Nothing is sent for that: the system only says which way it would take."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as way:
        try:
            way.connect(("192.0.2.1", 9))
            return way.getsockname()[0]
        except OSError:
            return "?"


def main():
    options = argparse.ArgumentParser(description="Shows the pins of this Raspberry Pi live in Coff.dev. It only looks and never changes a pin.")
    options.add_argument("--port", type=int, default=PORT, help=f"the door, {PORT} unless you choose another one")
    options.add_argument("--host", default="0.0.0.0", help="the address of this Raspberry Pi that it listens on")
    options = options.parse_args()
    # From the environment for those who start it by a service. Not from the command line, where everybody on the Raspberry Pi could read it.
    password = os.environ.get("COFF_LINK_PASSWORD") or getpass.getpass("Parola seç, en az 8 işaret / choose a password, at least 8 signs: ")
    secret = password.encode("utf-8")
    if not 8 <= len(secret) <= 64:
        sys.exit("Parola 8 ile 64 işaret arasında olmalı. / The password needs 8 to 64 signs.")
    pins = Pins()
    if not pins.read():
        print("Pinler okunamıyor: pinctrl yok ya da izin yok. / The pins cannot be read: there is no pinctrl, or no right to use it. Try: sudo python3 coff_link.py", flush=True)
    with socket.create_server((options.host, options.port), backlog=1) as door:
        print(f"CoffLink: {own_address() if options.host == '0.0.0.0' else options.host}" + (f":{door.getsockname()[1]}" if options.port != PORT else ""), flush=True)
        try:
            serve(door, secret, pins)
        except KeyboardInterrupt:
            print()


if __name__ == "__main__":
    main()
