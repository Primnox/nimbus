// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

// Puts Nimbus Setup together: the page with Sage's painting and the logo in it
// as data URLs and the version from version.mjs, the icon, the version details
// and manifest, and the installer it carries (NIMBUS_PAYLOAD, the
// *.installer.exe `mach package` makes; without it, an empty one for trying
// the window out).
use std::path::{Path, PathBuf};

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

fn main() {
    let here = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let repo = here.parent().unwrap();
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let art = repo.join("firefox/browser/nimbus/art");
    let version_mjs = repo.join("firefox/browser/nimbus/content/version.mjs");

    let version = std::fs::read_to_string(&version_mjs)
        .ok()
        .and_then(|t| t.split("VERSION = \"").nth(1).and_then(|r| r.split('"').next()).map(str::to_owned))
        .unwrap_or_else(|| "dev".into());
    let cover = std::fs::read(art.join("cover-sage.jpg")).expect("cover-sage.jpg");
    let logo = std::fs::read(art.join("nimbus.svg")).expect("nimbus.svg");
    let page = std::fs::read_to_string(here.join("ui/index.html"))
        .unwrap()
        .replace("{{COVER}}", &format!("data:image/jpeg;base64,{}", base64(&cover)))
        .replace("{{LOGO}}", &format!("data:image/svg+xml;base64,{}", base64(&logo)))
        .replace("{{VERSION}}", &version);
    std::fs::write(out.join("index.html"), page).unwrap();

    let payload = match std::env::var_os("NIMBUS_PAYLOAD") {
        Some(p) => PathBuf::from(p),
        None => {
            let empty = out.join("empty-payload.bin");
            std::fs::write(&empty, b"").unwrap();
            empty
        }
    };
    assert!(payload.exists(), "NIMBUS_PAYLOAD {} doesn't exist", payload.display());
    println!("cargo:rustc-env=NIMBUS_PAYLOAD_FILE={}", payload.display());

    // The version for Windows, a.b.c.0.
    let mut parts: Vec<u16> = version.split('.').filter_map(|p| p.parse().ok()).collect();
    parts.resize(4, 0);
    let rc = std::fs::read_to_string(here.join("setup.rc.in"))
        .unwrap()
        .replace("@ICON@", &rc_path(&repo.join("brand/nimbus.ico")))
        .replace("@MANIFEST@", &rc_path(&here.join("setup.manifest")))
        .replace("@VERSION@", &version)
        .replace("@VERSION_COMMAS@", &parts.iter().map(u16::to_string).collect::<Vec<_>>().join(","));
    let rc_file = out.join("setup.rc");
    std::fs::write(&rc_file, rc).unwrap();
    embed_resource::compile(&rc_file, embed_resource::NONE).manifest_required().unwrap();

    for f in ["ui/index.html", "setup.rc.in", "setup.manifest"] {
        println!("cargo:rerun-if-changed={}", here.join(f).display());
    }
    println!("cargo:rerun-if-changed={}", version_mjs.display());
    println!("cargo:rerun-if-changed={}", art.display());
    println!("cargo:rerun-if-env-changed=NIMBUS_PAYLOAD");
}

fn rc_path(p: &Path) -> String {
    p.display().to_string().replace('\\', "\\\\")
}
