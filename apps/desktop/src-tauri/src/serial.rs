//! Boards on USB. One line at a time.

use std::io::{ErrorKind, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use serialport::{SerialPort, SerialPortType};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

/// How long one read waits. Closing the line takes at most this long.
const PATIENCE: Duration = Duration::from_millis(40);
/// Windows lets a write wait until the read is over, so there nobody reads before something has come. This long is the break between two looks.
const BLINK: Duration = Duration::from_millis(2);
/// A board takes no bytes for this long: it will not take any more.
const STUCK: Duration = Duration::from_secs(5);
/// On Windows one time counts for both ways, and it must not cut the piece of a program in two that is just going over.
const LIMIT: Duration = if cfg!(windows) { STUCK } else { PATIENCE };

#[derive(Default)]
pub struct Line(Mutex<Option<Open>>);

struct Open {
    port: Box<dyn SerialPort>,
    over: Arc<AtomicBool>,
    ear: Option<thread::JoinHandle<()>>,
}

impl Drop for Open {
    fn drop(&mut self) {
        self.over.store(true, Ordering::Relaxed);
        if let Some(ear) = self.ear.take() {
            let _ = ear.join();
        }
    }
}

#[derive(Serialize)]
pub struct Port {
    /// `COM5` or `/dev/ttyACM0`.
    path: String,
    /// As the board calls itself. Empty when it says nothing.
    name: String,
    usb: bool,
    vid: u16,
    pid: u16,
}

/// Boards first, then the ports without USB.
#[tauri::command(async)]
pub fn serial_list() -> Result<Vec<Port>, String> {
    let mut ports: Vec<Port> = serialport::available_ports()
        .map_err(|e| e.to_string())?
        .into_iter()
        // A Mac lists each board twice. The other one waits for a signal that boards do not send.
        .filter(|p| !p.port_name.starts_with("/dev/tty."))
        .map(|p| match p.port_type {
            SerialPortType::UsbPort(usb) => Port { path: p.port_name, name: usb.product.unwrap_or_default(), usb: true, vid: usb.vid, pid: usb.pid },
            _ => Port { path: p.port_name, name: String::new(), usb: false, vid: 0, pid: 0 },
        })
        .collect();
    ports.sort_by(|a, b| b.usb.cmp(&a.usb).then_with(|| a.path.cmp(&b.path)));
    Ok(ports)
}

/// `heard` gets the bytes of the board. An empty message says that the board is gone.
/// The error is `rights` when the system does not let this person use the port, and `busy` otherwise.
#[tauri::command(async)]
pub fn serial_open(path: String, speed: u32, heard: Channel<InvokeResponseBody>, line: State<'_, Line>) -> Result<(), &'static str> {
    let mut open = line.0.lock().map_err(|_| "busy")?;
    // The old line has to let go of the port first.
    *open = None;

    let mut port = serialport::new(path, speed).timeout(LIMIT).open().map_err(|e| match e.kind() {
        // Windows says the same about a port that another program uses.
        serialport::ErrorKind::Io(ErrorKind::PermissionDenied) if cfg!(unix) => "rights",
        _ => "busy",
    })?;
    // An ESP32 stays off when only one of the two is on. Boards with USB of their own send only when the first one is on.
    let _ = port.write_data_terminal_ready(true);
    let _ = port.write_request_to_send(true);

    let mut from = port.try_clone().map_err(|_| "busy")?;
    let over = Arc::new(AtomicBool::new(false));
    let end = over.clone();
    let ear = thread::spawn(move || {
        let mut bytes = [0u8; 4096];
        // A board that was pulled out can look like a line that ends again and again.
        let mut ends = 0;
        while !end.load(Ordering::Relaxed) {
            if cfg!(windows) && matches!(from.bytes_to_read(), Ok(0)) {
                thread::sleep(BLINK);
                continue;
            }
            match from.read(&mut bytes) {
                Ok(0) if ends < 10 => {
                    ends += 1;
                    thread::sleep(PATIENCE);
                }
                Ok(n) if n > 0 => {
                    ends = 0;
                    if heard.send(InvokeResponseBody::Raw(bytes[..n].to_vec())).is_err() {
                        return;
                    }
                }
                Err(e) if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::Interrupted | ErrorKind::WouldBlock) => {}
                _ => {
                    let _ = heard.send(InvokeResponseBody::Raw(Vec::new()));
                    return;
                }
            }
        }
    });
    *open = Some(Open { port, over, ear: Some(ear) });
    Ok(())
}

#[tauri::command(async)]
pub fn serial_send(words: String, line: State<'_, Line>) -> Result<(), String> {
    let mut open = line.0.lock().map_err(|e| e.to_string())?;
    match open.as_mut() {
        Some(line) => line.port.write_all(words.as_bytes()).map_err(|e| e.to_string()),
        None => Err("no line".into()),
    }
}

/// Programs and questions to the loader of a board are bytes, not words.
#[tauri::command(async)]
pub fn serial_write(bytes: Vec<u8>, line: State<'_, Line>) -> Result<(), String> {
    let mut open = line.0.lock().map_err(|e| e.to_string())?;
    let port = &mut open.as_mut().ok_or("no line")?.port;
    let (mut rest, mut last) = (&bytes[..], Instant::now());
    while !rest.is_empty() {
        match port.write(rest) {
            Ok(n) if n > 0 => {
                rest = &rest[n..];
                last = Instant::now();
            }
            Ok(_) => thread::sleep(Duration::from_millis(1)),
            Err(e) if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::Interrupted | ErrorKind::WouldBlock) => {}
            Err(e) => return Err(e.to_string()),
        }
        if last.elapsed() > STUCK {
            return Err("stuck".into());
        }
    }
    Ok(())
}

/// The two wires with which a board starts again. A wire that is not named stays as it is.
#[tauri::command(async)]
pub fn serial_signals(dtr: Option<bool>, rts: Option<bool>, line: State<'_, Line>) -> Result<(), String> {
    let mut open = line.0.lock().map_err(|e| e.to_string())?;
    let port = &mut open.as_mut().ok_or("no line")?.port;
    if let Some(on) = dtr {
        port.write_data_terminal_ready(on).map_err(|e| e.to_string())?;
    }
    if let Some(on) = rts {
        port.write_request_to_send(on).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Another speed on the open line. To open it again would start the board again.
#[tauri::command(async)]
pub fn serial_speed(speed: u32, line: State<'_, Line>) -> Result<(), String> {
    let mut open = line.0.lock().map_err(|e| e.to_string())?;
    open.as_mut().ok_or("no line")?.port.set_baud_rate(speed).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn serial_close(line: State<'_, Line>) {
    if let Ok(mut open) = line.0.lock() {
        *open = None;
    }
}
