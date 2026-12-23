//! Optional local Discord RPC. Never send paths, profile names or log lines.
use std::{io::{self, Read, Write}, sync::{Mutex, mpsc}, time::{Duration, SystemTime, UNIX_EPOCH}};
use serde_json::{Value, json};

static WORKER: Mutex<Option<mpsc::Sender<()>>> = Mutex::new(None);

fn send(out: &mut impl Write, opcode: u32, data: &[u8]) -> io::Result<()> {
    let mut packet = Vec::with_capacity(data.len() + 8);
    packet.extend_from_slice(&opcode.to_le_bytes());
    packet.extend_from_slice(&(data.len() as u32).to_le_bytes());
    packet.extend_from_slice(data);
    out.write_all(&packet)
}

fn activity(start: u64, shaders: bool) -> Value {
    json!({"cmd":"SET_ACTIVITY","nonce":format!("flow-{start}"),
        "args":{"pid":std::process::id(), "activity":{
            "details":if shaders { "Preparing shaders" } else { "In game" },
            "state":concat!("FLOW ",env!("CARGO_PKG_VERSION")," BETA"),
            "assets":{"large_image":"https://raw.githubusercontent.com/xenone-beta/FLOW/main/launcher/src-tauri/icons/icon.png","large_text":"FLOW"},
            "buttons":[{"label":"FLOW on GitHub","url":"https://github.com/xenone-beta/FLOW"}],
             "timestamps":{"start":start}
        }}})
}

#[cfg(windows)]
fn connection(id: &str, start: u64, shaders: bool, stop: &mpsc::Receiver<()>) -> io::Result<bool> {
    use std::{fs::OpenOptions, os::windows::io::AsRawHandle, ptr::null_mut, time::Instant};
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn PeekNamedPipe(pipe: *mut std::ffi::c_void, buffer: *mut u8, size: u32, read: *mut u32,
            available: *mut u32, left: *mut u32) -> i32;
    }
    let mut pipe = (0..10).find_map(|i| OpenOptions::new().read(true).write(true)
        .open(format!(r"\\.\pipe\discord-ipc-{i}")).ok()).ok_or(io::ErrorKind::NotFound)?;
    send(&mut pipe, 0, &serde_json::to_vec(&json!({"v":1,"client_id":id}))?)?;
    let since = Instant::now();
    let mut ready = false;
    let mut pending = Vec::new();
    let mut buf = [0u8;4096];
    loop {
        if !matches!(stop.recv_timeout(Duration::from_millis(if ready { 1000 } else { 150 })), Err(mpsc::RecvTimeoutError::Timeout)) {
            if ready {
                let clear = json!({"cmd":"SET_ACTIVITY","nonce":"flow-clear",
                    "args":{"pid":std::process::id(),"activity":null}});
                let _ = send(&mut pipe, 1, &serde_json::to_vec(&clear)?);
            }
            return Ok(true);
        }
        if !ready && since.elapsed().as_secs() > 8 { return Ok(false); }
        let mut available = 0u32;
        // The owned pipe remains open here and the only output is a valid DWORD.
        if unsafe { PeekNamedPipe(pipe.as_raw_handle(), null_mut(), 0, null_mut(), &mut available, null_mut()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        if available == 0 { continue; }
        let n = pipe.read(&mut buf[..4096.min(available as usize)])?;
        if n == 0 { return Ok(false); }
        pending.extend_from_slice(&buf[..n]);
        while pending.len() >= 8 {
            let op = u32::from_le_bytes(pending[..4].try_into().unwrap());
            let len = u32::from_le_bytes(pending[4..8].try_into().unwrap()) as usize;
            if len > 65536 { return Ok(false); }
            if pending.len() < len + 8 { break; }
            let body = &pending[8..8+len];
            match op {
                1 => {
                    let msg: Value = serde_json::from_slice(body)?;
                    if msg["evt"] == "ERROR" { return Ok(false); }
                    if !ready && msg["evt"] == "READY" {
                        send(&mut pipe, 1, &serde_json::to_vec(&activity(start, shaders))?)?;
                        ready = true;
                    }
                }
                2 => return Ok(false),
                3 => send(&mut pipe, 4, body)?,
                _ => {}
            }
            pending.drain(..8+len);
        }
    }
}

fn valid(id: &str) -> bool {
    (17..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit()) && id.parse::<u64>().is_ok()
}

pub fn set(id: Option<String>, shaders: bool) -> Result<(), String> {
    let mut guard = WORKER.lock().map_err(|_| "Discord RPC unavailable")?;
    if let Some(tx) = guard.take() { let _ = tx.send(()); }
    let Some(id) = id else { return Ok(()) };
    if !valid(&id) { return Err("Invalid Discord Application ID".into()); }
    #[cfg(windows)]
    {
        let start = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new().name("flow-presence".into()).spawn(move || {
            loop {
                // Do not let a previous shader session clear a newer game status.
                static IPC: Mutex<()> = Mutex::new(());
                {
                    let _ipc = IPC.lock().unwrap_or_else(|e| e.into_inner());
                    if !matches!(rx.try_recv(), Err(mpsc::TryRecvError::Empty)) { break; }
                    if matches!(connection(&id, start, shaders, &rx), Ok(true)) { break; }
                }
                if !matches!(rx.recv_timeout(Duration::from_secs(20)), Err(mpsc::RecvTimeoutError::Timeout)) { break; }
            }
        }).map_err(|e| e.to_string())?;
        *guard = Some(tx);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn presence_packets_have_little_endian_headers_and_no_private_fields() {
        assert!(valid("123456789012345678"));
        assert!(!valid("12345678901234567a"));
        let mut bytes = vec![];
        let payload = serde_json::to_vec(&activity(123,false)).unwrap();
        send(&mut bytes, 1, &payload).unwrap();
        assert_eq!(&bytes[..4], &[1,0,0,0]);
        assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize, payload.len());
        let a = &activity(123,false)["args"]["activity"];
        assert_eq!(a["timestamps"]["start"],123);
        assert_eq!(a["buttons"][0]["url"],"https://github.com/xenone-beta/FLOW");
        assert_eq!(a["details"],"In game");
        assert_eq!(activity(123,true)["args"]["activity"]["details"],"Preparing shaders");
        assert_eq!(a.as_object().unwrap().len(),5);
    }
}
