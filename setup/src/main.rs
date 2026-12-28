// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

//! Nimbus Setup: the window people install Nimbus from. It carries Nimbus's
//! own installer (the NSIS one `mach package` makes) inside it, shows one
//! painted page (ui/index.html) and runs that installer quietly behind it,
//! asking Windows for permission once. Run with /S, as Nimbus's updater does,
//! it shows nothing and hands its arguments to the installer, so updates work
//! as before.

#![windows_subsystem = "windows"]

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Icon, WindowBuilder};
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_CANCELLED, WAIT_OBJECT_0};
use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
    KEY_READ, KEY_WOW64_64KEY, RRF_RT_REG_SZ,
};
use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
use windows_sys::Win32::UI::Shell::{
    ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{SW_HIDE, SW_SHOWNORMAL};
use wry::WebViewBuilder;

/// Nimbus's NSIS installer, put in by build.rs from NIMBUS_PAYLOAD.
static PAYLOAD: &[u8] = include_bytes!(env!("NIMBUS_PAYLOAD_FILE"));
const PAGE: &str = include_str!(concat!(env!("OUT_DIR"), "/index.html"));
const EXE: &str = "nimbus.exe";

#[derive(Debug)]
enum UserEvent {
    Drag,
    Minimize,
    Close,
    Install(Options),
    Open,
    Progress(f64),
    Done(bool),
    Failed(String),
}

#[derive(Debug, Clone)]
struct Options {
    dir: PathBuf,
    desktop: bool,
    taskbar: bool,
}

fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(Some(0)).collect()
}

fn default_dir() -> PathBuf {
    let base = std::env::var_os("ProgramW6432")
        .or_else(|| std::env::var_os("ProgramFiles"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
    base.join("Primnox").join("Nimbus")
}

fn has_nimbus(dir: &Path) -> bool {
    // Up to 1.0.11 it ran as firefox.exe.
    dir.join(EXE).exists() || dir.join("firefox.exe").exists()
}

/// Where Nimbus goes: the folder it is in already, else the usual one. A
/// profile belongs to the folder its Nimbus runs from, so a second folder would
/// open an empty Nimbus and look as if everything was lost.
fn nimbus_dir() -> PathBuf {
    let usual = default_dir();
    if has_nimbus(&usual) {
        return usual;
    }
    [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER].into_iter().find_map(installed_in).unwrap_or(usual)
}

/// The folder in Windows' list of installed apps, if Nimbus is still there.
fn installed_in(root: HKEY) -> Option<PathBuf> {
    let list = wide(r"Software\Microsoft\Windows\CurrentVersion\Uninstall");
    let mut key: HKEY = std::ptr::null_mut();
    if unsafe { RegOpenKeyExW(root, list.as_ptr(), 0, KEY_READ | KEY_WOW64_64KEY, &mut key) } != 0 {
        return None;
    }
    let mut found = None;
    for index in 0.. {
        let mut name = [0u16; 256];
        let mut len = name.len() as u32;
        let next = unsafe {
            RegEnumKeyExW(key, index, name.as_mut_ptr(), &mut len, std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut())
        };
        if next != 0 {
            break;
        }
        // Such as "Primnox Nimbus 164.0a1 (x64 en-US)".
        if !String::from_utf16_lossy(&name[..len as usize]).starts_with("Primnox Nimbus") {
            continue;
        }
        let value = wide("InstallLocation");
        let mut text = [0u16; 1024];
        let mut size = std::mem::size_of_val(&text) as u32;
        let read = unsafe {
            RegGetValueW(key, name.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), text.as_mut_ptr().cast(), &mut size)
        };
        if read == 0 {
            let end = text.iter().position(|&c| c == 0).unwrap_or(text.len());
            let dir = PathBuf::from(String::from_utf16_lossy(&text[..end]));
            if has_nimbus(&dir) {
                found = Some(dir);
                break;
            }
        }
    }
    unsafe { RegCloseKey(key) };
    found
}

/// Writes the installer next to its settings in a fresh temp folder.
fn unpack(ini: Option<&Options>) -> std::io::Result<(PathBuf, PathBuf, Option<PathBuf>)> {
    let dir = std::env::temp_dir().join(format!("nimbus-setup-{}", std::process::id()));
    std::fs::create_dir_all(&dir)?;
    let exe = dir.join("Nimbus-Installer.exe");
    std::fs::write(&exe, PAYLOAD)?;
    let ini_path = match ini {
        Some(o) => {
            let path = dir.join("install.ini");
            let yes = |b: bool| if b { "true" } else { "false" };
            // UTF-16 with a BOM, which NSIS reads for paths outside ASCII.
            let text = format!(
                "[Install]\r\nInstallDirectoryPath={}\r\nDesktopShortcut={}\r\nStartMenuShortcuts=true\r\nTaskbarShortcut={}\r\nMaintenanceService=false\r\nRegisterDefaultAgent=false\r\n",
                o.dir.display(),
                yes(o.desktop),
                yes(o.taskbar)
            );
            let mut bytes = vec![0xFF, 0xFE];
            for u in text.encode_utf16() {
                bytes.extend_from_slice(&u.to_le_bytes());
            }
            std::fs::write(&path, bytes)?;
            Some(path)
        }
        None => None,
    };
    Ok((dir, exe, ini_path))
}

/// Starts a program through the shell, as an administrator when `admin`, and
/// returns its process handle. Err(true) means the user said no to Windows.
fn start(file: &Path, params: &str, admin: bool, show: bool) -> Result<isize, bool> {
    let verb = wide(if admin { "runas" } else { "open" });
    let file_w = wide(file);
    let params_w = wide(params);
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    info.lpVerb = verb.as_ptr();
    info.lpFile = file_w.as_ptr();
    info.lpParameters = params_w.as_ptr();
    info.nShow = if show { SW_SHOWNORMAL } else { SW_HIDE };
    let ok = unsafe { ShellExecuteExW(&mut info) };
    if ok == 0 || info.hProcess.is_null() {
        return Err(unsafe { GetLastError() } == ERROR_CANCELLED);
    }
    Ok(info.hProcess as isize)
}

fn exit_code(process: isize) -> u32 {
    let mut code = 1u32;
    unsafe {
        GetExitCodeProcess(process as _, &mut code);
        CloseHandle(process as _);
    }
    code
}

/// /S and friends: no window, the installer's own arguments, its exit code.
fn run_quietly(args: &[String]) -> ! {
    let code = match unpack(None) {
        Ok((dir, exe, _)) => {
            let params = args
                .iter()
                // NSIS wants /D= last and unquoted, spaces and all.
                .map(|a| if a.contains(' ') && !a.starts_with("/D=") { format!("\"{a}\"") } else { a.clone() })
                .collect::<Vec<_>>()
                .join(" ");
            let code = match start(&exe, &params, false, false) {
                Ok(p) => {
                    unsafe { WaitForSingleObject(p as _, INFINITE) };
                    exit_code(p)
                }
                Err(_) => 1,
            };
            let _ = std::fs::remove_dir_all(dir);
            code
        }
        Err(_) => 1,
    };
    std::process::exit(code as i32)
}

/// The install itself, on its own thread, reporting to the window.
fn install(options: Options, proxy: EventLoopProxy<UserEvent>) {
    let updated = has_nimbus(&options.dir);
    let (dir, exe, ini) = match unpack(Some(&options)) {
        Ok(v) => v,
        Err(e) => {
            let _ = proxy.send_event(UserEvent::Failed(format!("Setup couldn't unpack Nimbus: {e}.")));
            return;
        }
    };
    let ini = ini.unwrap();
    let process = match start(&exe, &format!("/S \"/INI={}\"", ini.display()), true, false) {
        Ok(p) => p,
        Err(true) => {
            let _ = proxy.send_event(UserEvent::Failed(
                "Windows needs your permission to install Nimbus. Try again and choose Yes.".into(),
            ));
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }
        Err(false) => {
            let _ = proxy.send_event(UserEvent::Failed("The installer didn't start.".into()));
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }
    };
    // The installer says nothing while it works, so the line follows the
    // time an install takes, easing in, and fills once it's done.
    let started = Instant::now();
    loop {
        if unsafe { WaitForSingleObject(process as _, 120) } == WAIT_OBJECT_0 {
            break;
        }
        let t = started.elapsed().as_secs_f64();
        let p = 0.94 * (1.0 - (-t / 7.0).exp());
        let _ = proxy.send_event(UserEvent::Progress(p));
    }
    let code = exit_code(process);
    let _ = std::fs::remove_dir_all(&dir);
    if code == 0 && options.dir.join(EXE).exists() {
        let _ = proxy.send_event(UserEvent::Done(updated));
    } else if code == 0 {
        let _ = proxy.send_event(UserEvent::Failed(format!(
            "The installer finished, but Nimbus isn't in {}.",
            options.dir.display()
        )));
    } else {
        let _ = proxy.send_event(UserEvent::Failed(format!(
            "The installer stopped with code {code}. Close Nimbus if it's open, then try again."
        )));
    }
}

fn main() -> wry::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a.eq_ignore_ascii_case("/S") || a.eq_ignore_ascii_case("-ms")) {
        run_quietly(&args);
    }

    let dir = nimbus_dir();
    let page = PAGE.replace("{{DEFAULT_DIR}}", &dir.display().to_string().replace('&', "&amp;"));

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let mut builder = WindowBuilder::new()
        .with_title("Nimbus Setup")
        .with_inner_size(LogicalSize::new(880.0, 560.0))
        .with_resizable(false)
        .with_maximizable(false)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_visible(false);
    if let Ok(icon) = Icon::from_resource(1, None) {
        builder = builder.with_window_icon(Some(icon)).with_taskbar_icon(Icon::from_resource(1, None).ok());
    }
    let window = builder.build(&event_loop).expect("window");
    if let Some(monitor) = window.current_monitor() {
        let size = monitor.size();
        let outer = window.outer_size();
        let pos = monitor.position();
        window.set_outer_position(tao::dpi::PhysicalPosition::new(
            pos.x + (size.width as i32 - outer.width as i32) / 2,
            pos.y + (size.height as i32 - outer.height as i32) / 2,
        ));
    }
    unsafe {
        let round: u32 = 2; // DWMWCP_ROUND
        DwmSetWindowAttribute(
            window.hwnd() as _,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            &round as *const u32 as _,
            4,
        );
    }

    let ipc_proxy = proxy.clone();
    let webview = WebViewBuilder::new()
        .with_html(page)
        .with_background_color((239, 236, 228, 255))
        .with_devtools(false)
        .with_ipc_handler(move |req| {
            let Ok(msg) = serde_json::from_str::<serde_json::Value>(req.body()) else { return };
            let event = match msg["type"].as_str() {
                Some("drag") => UserEvent::Drag,
                Some("minimize") => UserEvent::Minimize,
                Some("close") => UserEvent::Close,
                Some("open") => UserEvent::Open,
                Some("install") => {
                    let dir = msg["dir"].as_str().map(str::trim).filter(|d| !d.is_empty()).map(PathBuf::from);
                    UserEvent::Install(Options {
                        dir: dir.unwrap_or_else(nimbus_dir),
                        desktop: msg["desktop"].as_bool().unwrap_or(true),
                        taskbar: msg["taskbar"].as_bool().unwrap_or(true),
                    })
                }
                _ => return,
            };
            let _ = ipc_proxy.send_event(event);
        })
        .build(&window);

    // Without WebView2 there's no painted page: show the installer's own.
    let webview = match webview {
        Ok(w) => w,
        Err(_) => {
            if let Ok((tmp, exe, _)) = unpack(None) {
                if let Ok(p) = start(&exe, "", false, true) {
                    unsafe { WaitForSingleObject(p as _, INFINITE) };
                    exit_code(p);
                }
                let _ = std::fs::remove_dir_all(tmp);
            }
            std::process::exit(0);
        }
    };
    window.set_visible(true);

    let mut installing = false;
    let mut installed_to: Option<PathBuf> = None;
    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                if !installing {
                    *control_flow = ControlFlow::Exit;
                }
            }
            Event::UserEvent(e) => match e {
                UserEvent::Drag => {
                    let _ = window.drag_window();
                }
                UserEvent::Minimize => window.set_minimized(true),
                UserEvent::Close => {
                    if !installing {
                        *control_flow = ControlFlow::Exit;
                    }
                }
                UserEvent::Install(options) => {
                    if !installing {
                        installing = true;
                        installed_to = Some(options.dir.clone());
                        let p = proxy.clone();
                        std::thread::spawn(move || install(options, p));
                    }
                }
                UserEvent::Progress(p) => {
                    let _ = webview.evaluate_script(&format!("window.setup.progress({p:.4})"));
                }
                UserEvent::Done(updated) => {
                    installing = false;
                    let _ = webview.evaluate_script(&format!("window.setup.done(true, {updated})"));
                }
                UserEvent::Failed(message) => {
                    installing = false;
                    let json = serde_json::to_string(&message).unwrap_or_else(|_| "\"\"".into());
                    let _ = webview.evaluate_script(&format!("window.setup.failed({json})"));
                }
                UserEvent::Open => {
                    if let Some(dir) = &installed_to {
                        // This window runs as the user, not as an administrator,
                        // so Nimbus does too.
                        if let Ok(p) = start(&dir.join(EXE), "", false, true) {
                            unsafe { CloseHandle(p as _) };
                        }
                    }
                    std::thread::sleep(Duration::from_millis(250));
                    *control_flow = ControlFlow::Exit;
                }
            },
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::System::Registry::{RegDeleteTreeW, RegSetKeyValueW, REG_SZ};

    // Someone who chose a folder of their own the first time.
    #[test]
    fn finds_the_nimbus_that_is_here() {
        let dir = std::env::temp_dir().join("Tom & Jerry's Nimbus");
        std::fs::create_dir_all(&dir).unwrap();
        let key = wide(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Primnox Nimbus 0.0 (test)");
        let (value, text) = (wide("InstallLocation"), wide(&dir));
        unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr(), REG_SZ, text.as_ptr().cast(), (text.len() * 2) as u32) };
        let gone = installed_in(HKEY_CURRENT_USER);
        std::fs::write(dir.join(EXE), b"").unwrap();
        let here = installed_in(HKEY_CURRENT_USER);
        unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, key.as_ptr()) };
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(gone, None, "a folder without Nimbus in it doesn't count");
        assert_eq!(here, Some(dir));
    }
}
