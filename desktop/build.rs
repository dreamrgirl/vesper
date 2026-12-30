//! Embeds every file of the web build, plus the icon and manifest, into the EXE.
use std::{env, fmt::Write, fs, path::Path};

fn main() {
    let out = env::var("OUT_DIR").unwrap();
    let dist = env::var("VESPER_DIST").unwrap_or_else(|_| "../dist".into());
    println!("cargo:rerun-if-env-changed=VESPER_DIST");
    println!("cargo:rerun-if-changed={dist}");
    println!("cargo:rerun-if-changed=vesper.ico");
    println!("cargo:rerun-if-changed=vesper.manifest");
    println!("cargo:rerun-if-changed=build.rs");

    let dist = fs::canonicalize(&dist).unwrap_or_else(|e| panic!("web build folder {dist}: {e}"));
    assert!(dist.join("index.html").is_file(), "{} has no index.html", dist.display());
    let mut code = String::from("static ASSETS: &[(&str, &[u8])] = &[\n");
    embed(&dist, "", &mut code);
    code.push_str("];\n");
    fs::write(format!("{out}/assets.rs"), code).unwrap();

    fs::write(format!("{out}/vesper.res"), resources()).unwrap();
    if env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu") {
        let status = std::process::Command::new("windres.exe")
            .args(["-J", "res", "-O", "coff", "-i", &format!("{out}/vesper.res"),
                   "-o", &format!("{out}/vesper.o")])
            .status().expect("windres is required for the GNU toolchain");
        assert!(status.success(), "could not convert the icon and manifest");
        println!("cargo:rustc-link-arg-bins={out}/vesper.o");
    } else {
        println!("cargo:rustc-link-arg-bins={out}/vesper.res");
    }
}

fn embed(dir: &Path, prefix: &str, code: &mut String) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = format!("{prefix}{}", path.file_name().unwrap().to_str().unwrap());
        if path.is_dir() {
            embed(&path, &format!("{name}/"), code);
            continue;
        }
        // Paths are matched against raw URLs, so names that need percent-encoding would never load.
        assert!(
            name.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b)),
            "rename {name}: use only letters, digits, '-', '_' and '.'"
        );
        writeln!(code, "    ({name:?}, include_bytes!({:?})),", path.to_str().unwrap()).unwrap();
    }
}

/// Writes a .res file directly, since rc.exe is not part of the local toolchain.
fn resources() -> Vec<u8> {
    const ICON: u16 = 3;
    const GROUP_ICON: u16 = 14;
    const MANIFEST: u16 = 24;
    let mut res = Vec::new();
    add(&mut res, 0, 0, &[]);
    add(&mut res, MANIFEST, 1, &fs::read("vesper.manifest").unwrap());

    let ico = fs::read("vesper.ico").unwrap();
    let u32_at = |at: usize| u32::from_le_bytes(ico[at..at + 4].try_into().unwrap()) as usize;
    let count = u16::from_le_bytes([ico[4], ico[5]]);
    let mut group = ico[..6].to_vec();
    for i in 0..count {
        let entry = 6 + 16 * i as usize;
        let (size, offset) = (u32_at(entry + 8), u32_at(entry + 12));
        add(&mut res, ICON, i + 1, &ico[offset..offset + size]);
        group.extend(&ico[entry..entry + 12]);
        group.extend((i + 1).to_le_bytes());
    }
    add(&mut res, GROUP_ICON, 1, &group);
    res
}

fn add(res: &mut Vec<u8>, kind: u16, id: u16, data: &[u8]) {
    res.extend((data.len() as u32).to_le_bytes());
    res.extend(32u32.to_le_bytes()); // header size
    for value in [0xFFFF, kind, 0xFFFF, id, 0, 0, 0, 0x0409, 0, 0, 0, 0] {
        res.extend(value.to_le_bytes());
    }
    res.extend(data);
    res.resize(res.len().next_multiple_of(4), 0);
}
