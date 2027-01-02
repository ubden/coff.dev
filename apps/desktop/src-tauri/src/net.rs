//! TCP for the circuits: out to addresses on the internet and to devices that the person allowed by name,
//! and in from the browser of this computer. What is said over the lines is the matter of the page.

use std::collections::{HashMap, HashSet};
use std::io::{ErrorKind, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use rustls::crypto::ring;
use rustls::pki_types::ServerName;
use rustls::{ClientConfig, ClientConnection};
use rustls_platform_verifier::BuilderVerifierExt;
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

/// How long somebody has to answer at all.
const CALL: Duration = Duration::from_secs(8);
/// How long the other side may refuse to take bytes.
const STUCK: Duration = Duration::from_secs(10);
/// Time between two looks at a door.
const LOOK: Duration = Duration::from_millis(25);
/// Lines and doors that are open at the same time.
const MOST_LINES: usize = 64;
const MOST_DOORS: usize = 8;

#[derive(Default)]
pub struct Wires {
    /// Addresses in the home network that the person said yes to, since the program was started.
    allowed: Mutex<HashSet<(String, u16)>>,
    lines: Lines,
    doors: Mutex<HashMap<u32, Open>>,
    count: Arc<AtomicU32>,
}

type Lines = Arc<Mutex<HashMap<u32, Line>>>;

struct Line {
    to: TcpStream,
    /// For https: nobody on the way can read or change what goes over the line.
    lock: Option<Lock>,
}

type Lock = Arc<Mutex<ClientConnection>>;

struct Open {
    over: Arc<AtomicBool>,
    host: String,
}

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_unspecified() || ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_documentation())
        && a != 0
        // Groups, everything that is kept for later, and everybody at once.
        && a < 224
        // Networks of providers, tests of speed, and parts with a meaning of their own.
        && !(a == 100 && (64..128).contains(&b))
        && !(a == 198 && (b == 18 || b == 19))
        && !(a == 192 && b == 0 && c == 0)
        && !(a == 192 && b == 88 && c == 99)
}

fn public_v6(ip: Ipv6Addr) -> bool {
    if let Some(inner) = ip.to_ipv4_mapped() {
        return public_v4(inner);
    }
    let [a, b, c, d, e, f, g, h] = ip.segments();
    // 64:ff9b::/96 stands for an older address, in networks that have only new ones.
    if (a, b, c, d, e, f) == (0x64, 0xff9b, 0, 0, 0, 0) {
        let ([g1, g2], [h1, h2]) = (g.to_be_bytes(), h.to_be_bytes());
        return public_v4(Ipv4Addr::new(g1, g2, h1, h2));
    }
    // Inside of 2000::/3 some parts carry an older address or are only examples.
    (a & 0xe000) == 0x2000 && a != 0x2002 && !(a == 0x2001 && (b < 0x200 || b == 0xdb8)) && !(a == 0x3fff && b < 0x1000)
}

/// Belongs to the open internet, and to nobody's home.
fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => public_v4(ip),
        IpAddr::V6(ip) => public_v6(ip),
    }
}

fn bare(host: &str) -> &str {
    host.trim_start_matches('[').trim_end_matches(']')
}

/// Every address behind a name. `local`: one of them lies in a home, and nobody allowed that.
fn find(host: &str, port: u16, by_hand: bool) -> Result<Vec<SocketAddr>, &'static str> {
    let all: Vec<SocketAddr> = (bare(host), port).to_socket_addrs().map_err(|_| "name")?.collect();
    if all.is_empty() {
        return Err("name");
    }
    if !by_hand && !all.iter().all(|a| is_public(a.ip())) {
        return Err("local");
    }
    Ok(all)
}

/// A line on which everything has to be said before the end, however slowly the pieces come.
struct InTime<'a> {
    to: &'a TcpStream,
    end: Instant,
}

impl Read for InTime<'_> {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        let left = self.end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(ErrorKind::TimedOut.into());
        }
        self.to.set_read_timeout(Some(left))?;
        self.to.read(bytes)
    }
}

impl Write for InTime<'_> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.to.write(bytes)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// What the lock is made of. `ring` is called old because it has no keys that quantum computers cannot break. Servers still take those it has, and the program would have to carry a second library for the new ones.
#[allow(deprecated)]
fn keys() -> rustls::crypto::CryptoProvider {
    ring::default_provider()
}

/// Puts the lock of https on a line. Whom to trust is what the system says, as in its browsers. The error `lock`: it does not trust this server.
fn locked(host: &str, to: &TcpStream) -> Result<Lock, &'static str> {
    static TRUST: OnceLock<Option<Arc<ClientConfig>>> = OnceLock::new();
    let trust = TRUST.get_or_init(|| {
        let plan = ClientConfig::builder_with_provider(Arc::new(keys())).with_safe_default_protocol_versions().ok()?;
        Some(Arc::new(plan.with_platform_verifier().ok()?.with_no_client_auth()))
    });
    let name = ServerName::try_from(bare(host).to_string()).map_err(|_| "name")?;
    let mut lock = ClientConnection::new(trust.clone().ok_or("failed")?, name).map_err(|_| "failed")?;
    lock.complete_io(&mut InTime { to, end: Instant::now() + CALL }).map_err(|e| match e.get_ref().and_then(|e| e.downcast_ref::<rustls::Error>()) {
        Some(rustls::Error::InvalidCertificate(_)) => "lock",
        _ => "failed",
    })?;
    if lock.is_handshaking() || to.set_read_timeout(None).is_err() {
        return Err("failed");
    }
    Ok(Arc::new(Mutex::new(lock)))
}

/// Sends what lies ready behind a lock.
fn push(lock: &mut ClientConnection, mut to: &TcpStream) -> std::io::Result<()> {
    while lock.wants_write() {
        if lock.write_tls(&mut to)? == 0 {
            return Err(ErrorKind::WriteZero.into());
        }
    }
    Ok(())
}

/// What came over a line with a lock, in plain words, and whether the other side says that this was all. Nothing: somebody has changed it on the way.
fn opened(lock: &Lock, to: &TcpStream, mut bytes: &[u8]) -> Option<(Vec<u8>, bool)> {
    let mut lock = lock.lock().ok()?;
    let mut plain = Vec::new();
    let mut over = false;
    while !bytes.is_empty() && !over {
        over = lock.read_tls(&mut bytes).ok()? == 0;
        let state = lock.process_new_packets().ok()?;
        over = over || state.peer_has_closed();
        let before = plain.len();
        plain.resize(before + state.plaintext_bytes_to_read(), 0);
        lock.reader().read_exact(&mut plain[before..]).ok()?;
    }
    // Both sides change their keys from time to time.
    push(&mut lock, to).ok()?;
    Some((plain, over))
}

/// Hands on what comes over a line until it ends. `tell` gets nothing when it is over, and says whether somebody still listens.
fn listen(line: u32, mut from: TcpStream, lock: Option<Lock>, lines: Lines, tell: impl Fn(&[u8]) -> bool + Send + 'static) {
    thread::spawn(move || {
        let mut bytes = [0u8; 16 * 1024];
        loop {
            match from.read(&mut bytes) {
                Ok(n) if n > 0 => {
                    let more = match &lock {
                        Some(lock) => opened(lock, &from, &bytes[..n]).is_some_and(|(plain, over)| (plain.is_empty() || tell(&plain)) && !over),
                        None => tell(&bytes[..n]),
                    };
                    if !more {
                        break;
                    }
                    // Nobody fills the memory of the page faster than it can read.
                    thread::sleep(Duration::from_millis(1));
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                _ => break,
            }
        }
        tell(&[]);
        let _ = from.shutdown(Shutdown::Both);
        if let Ok(mut all) = lines.lock() {
            all.remove(&line);
        }
    });
}

/// Calls a server. `heard` gets its bytes, and an empty message when it has hung up. `home`: whoever asks may use what the person allowed.
/// `safe`: with the lock of https. The error is `name`, `local`, `door` for a port that is none for pages, `many`, `lock`, or `failed`.
#[tauri::command(async)]
pub fn net_open(host: String, port: u16, home: bool, safe: bool, heard: Channel<InvokeResponseBody>, wires: State<'_, Wires>) -> Result<u32, &'static str> {
    let by_hand = home && wires.allowed.lock().map_err(|_| "failed")?.contains(&(host.clone(), port));
    // Below are mail, printers and files of others.
    if !by_hand && !(port == 80 || port == 443 || port >= 1024) {
        return Err("door");
    }
    if wires.lines.lock().map_err(|_| "failed")?.len() >= MOST_LINES {
        return Err("many");
    }
    let all = find(&host, port, by_hand)?;
    // The very addresses that were looked at, so that the name cannot change in between.
    let to = all.iter().take(4).find_map(|a| TcpStream::connect_timeout(a, CALL).ok()).ok_or("failed")?;
    let _ = to.set_nodelay(true);
    let _ = to.set_write_timeout(Some(STUCK));
    let lock = if safe { Some(locked(&host, &to)?) } else { None };
    let from = to.try_clone().map_err(|_| "failed")?;
    let line = wires.count.fetch_add(1, Ordering::Relaxed) + 1;
    wires.lines.lock().map_err(|_| "failed")?.insert(line, Line { to, lock: lock.clone() });
    listen(line, from, lock, wires.lines.clone(), move |bytes| heard.send(InvokeResponseBody::Raw(bytes.to_vec())).is_ok());
    Ok(line)
}

#[tauri::command(async)]
pub fn net_send(line: u32, bytes: Vec<u8>, wires: State<'_, Wires>) -> Result<(), String> {
    // The others go on while this one waits.
    let (to, lock) = {
        let all = wires.lines.lock().map_err(|e| e.to_string())?;
        let line = all.get(&line).ok_or("no line")?;
        (line.to.try_clone(), line.lock.clone())
    };
    to.and_then(|to| say(&to, lock.as_ref(), &bytes)).map_err(|e| e.to_string())
}

fn say(mut to: &TcpStream, lock: Option<&Lock>, bytes: &[u8]) -> std::io::Result<()> {
    let Some(lock) = lock else { return to.write_all(bytes) };
    let mut lock = lock.lock().map_err(|_| ErrorKind::BrokenPipe)?;
    // The lock only holds so much at once.
    for piece in bytes.chunks(16 * 1024) {
        lock.writer().write_all(piece)?;
        push(&mut lock, to)?;
    }
    Ok(())
}

/// Ends a line. The other side still gets what was sent before.
#[tauri::command(async)]
pub fn net_hang(line: u32, wires: State<'_, Wires>) {
    if let Some(Line { to, lock }) = wires.lines.lock().ok().and_then(|mut all| all.remove(&line)) {
        if let Some(mut lock) = lock.as_ref().and_then(|lock| lock.lock().ok()) {
            lock.send_close_notify();
            let _ = push(&mut lock, &to);
        }
        let _ = to.shutdown(Shutdown::Write);
        thread::sleep(Duration::from_millis(100));
        let _ = to.shutdown(Shutdown::Both);
    }
}

/// A question of the system itself, because a page could be made to press its own buttons.
fn agrees(app: &AppHandle, words: String, yes: &str, no: &str) -> bool {
    app.dialog().message(words).title("Coff.dev").kind(MessageDialogKind::Warning).buttons(MessageDialogButtons::OkCancelCustom(yes.into(), no.into())).blocking_show()
}

/// Asks the person whether a device in the home network may be used.
#[tauri::command(async)]
pub fn net_allow(app: AppHandle, host: String, port: u16, turkish: bool, wires: State<'_, Wires>) -> Result<bool, &'static str> {
    if port == 0 || host.is_empty() || host.len() > 253 || !host.chars().all(|c| c.is_ascii_alphanumeric() || ".-:[]".contains(c)) {
        return Err("name");
    }
    let key = (host, port);
    if wires.allowed.lock().map_err(|_| "failed")?.contains(&key) {
        return Ok(true);
    }
    let (host, port) = &key;
    let yes = if turkish {
        agrees(&app, format!("Coff.dev {host} adresine, {port} numaralı kapıya bağlansın mı? Yalnız kendi cihazına izin ver. Program kapanınca izin de biter."), "İzin ver", "Vazgeç")
    } else {
        agrees(&app, format!("May Coff.dev connect to {host}, port {port}? Only allow a device of your own. This ends when the program closes."), "Allow", "Cancel")
    };
    if yes {
        wires.allowed.lock().map_err(|_| "failed")?.insert(key);
    }
    Ok(yes)
}

#[derive(Serialize)]
pub struct Door {
    id: u32,
    /// `127.0.0.1:53817`
    host: String,
}

/// The address of this computer in its network. Nothing is sent for that: the system only says which way it would take.
fn own_address() -> Option<Ipv4Addr> {
    let way = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    way.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match way.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if ip.is_private() => Some(ip),
        _ => None,
    }
}

/// Opens a door behind which the page of a board stands. Only this computer can reach it, unless `lan` is asked for and the person agrees.
/// `heard` gets the number of a line in four bytes and what came over it. Nothing: the person said no. The error `local`: there is no home network.
#[tauri::command(async)]
pub fn net_serve(app: AppHandle, lan: bool, turkish: bool, heard: Channel<InvokeResponseBody>, wires: State<'_, Wires>) -> Result<Option<Door>, &'static str> {
    let ip = if lan { own_address().ok_or("local")? } else { Ipv4Addr::LOCALHOST };
    let asked = if turkish {
        ("Aynı ağdaki telefonlar ve bilgisayarlar devredeki kartın sayfasını açabilsin mi? Devre durunca bu da biter.", "İzin ver", "Vazgeç")
    } else {
        ("May phones and computers in the same network open the page of the board in this circuit? It ends when the circuit stops.", "Allow", "Cancel")
    };
    if lan && !agrees(&app, asked.0.into(), asked.1, asked.2) {
        return Ok(None);
    }
    let door = TcpListener::bind((ip, 0)).map_err(|_| "failed")?;
    door.set_nonblocking(true).map_err(|_| "failed")?;
    let host = door.local_addr().map_err(|_| "failed")?.to_string();
    let over = Arc::new(AtomicBool::new(false));
    let id = wires.count.fetch_add(1, Ordering::Relaxed) + 1;
    {
        let mut doors = wires.doors.lock().map_err(|_| "failed")?;
        if doors.len() >= MOST_DOORS {
            return Err("many");
        }
        doors.insert(id, Open { over: over.clone(), host: host.clone() });
    }
    let (lines, count) = (wires.lines.clone(), wires.count.clone());
    thread::spawn(move || {
        while !over.load(Ordering::Relaxed) {
            let Ok((to, peer)) = door.accept() else {
                thread::sleep(LOOK);
                continue;
            };
            // Somebody from outside of the home, or too many at once.
            if is_public(peer.ip()) || lines.lock().map_or(true, |all| all.len() >= MOST_LINES) {
                continue;
            }
            // On some systems it takes this over from the door.
            let _ = to.set_nonblocking(false);
            let _ = to.set_nodelay(true);
            let _ = to.set_write_timeout(Some(STUCK));
            let Ok(from) = to.try_clone() else { continue };
            let line = count.fetch_add(1, Ordering::Relaxed) + 1;
            if let Ok(mut all) = lines.lock() {
                all.insert(line, Line { to, lock: None });
            }
            let heard = heard.clone();
            listen(line, from, None, lines.clone(), move |bytes| {
                let mut all = line.to_le_bytes().to_vec();
                all.extend_from_slice(bytes);
                heard.send(InvokeResponseBody::Raw(all)).is_ok()
            });
        }
    });
    Ok(Some(Door { id, host }))
}

#[tauri::command(async)]
pub fn net_unserve(id: u32, wires: State<'_, Wires>) {
    if let Some(door) = wires.doors.lock().ok().and_then(|mut all| all.remove(&id)) {
        door.over.store(true, Ordering::Relaxed);
    }
}

/// Shows the page behind an open door in the browser of the person. The page only names the door and no address.
#[tauri::command]
pub fn net_show(app: AppHandle, id: u32, wires: State<'_, Wires>) -> Result<(), String> {
    let url = wires.doors.lock().map_err(|e| e.to_string())?.get(&id).map(|door| format!("http://{}/", door.host)).ok_or("no door")?;
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Everything is shut. The page calls this when it starts: what an earlier one opened belongs to nobody any more.
#[tauri::command(async)]
pub fn net_rest(wires: State<'_, Wires>) {
    if let Ok(mut doors) = wires.doors.lock() {
        for (_, door) in doors.drain() {
            door.over.store(true, Ordering::Relaxed);
        }
    }
    if let Ok(mut lines) = wires.lines.lock() {
        for (_, line) in lines.drain() {
            let _ = line.to.shutdown(Shutdown::Both);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_open_internet() {
        for ip in "8.8.8.8 93.184.215.14 2606:4700::1111 ::ffff:8.8.8.8 64:ff9b::808:808".split(' ') {
            assert!(is_public(ip.parse().unwrap()), "{ip}");
        }
        let old = "127.0.0.1 0.0.0.0 10.1.2.3 172.16.0.1 192.168.1.50 169.254.169.254 100.64.0.1 198.18.0.1 224.0.0.251 255.255.255.255";
        let new = "::1 :: fe80::1 fd00::1 ::ffff:192.168.1.1 64:ff9b::c0a8:101 2002:c0a8:101::1 2001:db8::1";
        for ip in old.split(' ').chain(new.split(' ')) {
            assert!(!is_public(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn refuses_what_leads_home() {
        assert_eq!(find("127.0.0.1", 80, false), Err("local"));
        assert_eq!(find("[::1]", 80, false), Err("local"));
        assert!(find("127.0.0.1", 80, true).is_ok());
    }

    #[test]
    fn puts_no_lock_on_a_line_that_has_none() {
        let door = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let to = TcpStream::connect(door.local_addr().unwrap()).unwrap();
        let (mut other, _) = door.accept().unwrap();
        other.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n").unwrap();
        assert_eq!(locked("example.com", &to).err(), Some("failed"));
        assert_eq!(locked("not a name", &to).err(), Some("name"));
    }
}
