use std::path::PathBuf;

fn main() {
    println!("cargo:rustc-check-cfg=cfg(has_embedded_payload)");
    println!("cargo:rerun-if-env-changed=LEMONFTP_NSIS_PAYLOAD");

    let manifest_dir =
        PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"));
    let version = std::env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "0.2.0".to_string());

    let candidate = std::env::var("LEMONFTP_NSIS_PAYLOAD")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            manifest_dir
                .join("..")
                .join("..")
                .join("target")
                .join("release")
                .join("bundle")
                .join("nsis")
                .join(format!("LemonFTP_{version}_x64-setup.exe"))
        });

    println!("cargo:rerun-if-changed={}", candidate.display());
    if candidate.is_file() {
        let abs = std::fs::canonicalize(&candidate).unwrap_or(candidate);
        println!("cargo:rustc-cfg=has_embedded_payload");
        println!("cargo:rustc-env=LEMONFTP_PAYLOAD_PATH={}", abs.display());
    }

    tauri_build::build();
}
