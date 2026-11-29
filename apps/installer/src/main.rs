#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter, LogicalSize, Size, WebviewWindow};

#[cfg(has_embedded_payload)]
const EMBEDDED_NSIS_INSTALLER: &[u8] = include_bytes!(env!("LEMONFTP_PAYLOAD_PATH"));

#[cfg(not(has_embedded_payload))]
const EMBEDDED_NSIS_INSTALLER: &[u8] = &[];

#[derive(Debug, Clone, Serialize)]
struct InstallerInitInfo {
    version: String,
    default_install_dir: String,
    already_installed: bool,
    has_payload: bool,
}

#[derive(Debug, Clone, Serialize)]
struct InstallProgressEvent {
    percent: u8,
    stage: String,
    detail: String,
}

#[derive(Debug, Clone, Serialize)]
struct InstallResult {
    install_dir: String,
    executable_path: String,
    launched: bool,
}

fn default_install_directory() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"))
        .join("LemonFTP")
}

fn resolve_installed_executable(install_dir: &Path) -> PathBuf {
    let candidates = [
        install_dir.join("lemonftp-desktop.exe"),
        install_dir.join("LemonFTP.exe"),
    ];
    for candidate in &candidates {
        if candidate.is_file() {
            return candidate.clone();
        }
    }
    candidates[0].clone()
}

fn build_nsis_silent_args(install_dir: &str, create_shortcuts: bool) -> Vec<String> {
    let mut args = vec!["/S".to_string()];
    if !create_shortcuts {
        args.push("/NS".to_string());
    }
    let clean_dir = install_dir.trim().trim_end_matches(['\\', '/']);
    if !clean_dir.is_empty() {
        // NSIS requires /D= to be the very last argument without surrounding quotes.
        args.push(format!("/D={clean_dir}"));
    }
    args
}

#[tauri::command]
fn installer_init_cmd() -> InstallerInitInfo {
    let dir = default_install_directory();
    let already_installed = resolve_installed_executable(&dir).is_file();
    InstallerInitInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        default_install_dir: dir.to_string_lossy().into_owned(),
        already_installed,
        has_payload: !EMBEDDED_NSIS_INSTALLER.is_empty(),
    }
}

#[tauri::command]
async fn installer_pick_dir_cmd(current: String) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let escaped = current.replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms; \
             $dlg = New-Object System.Windows.Forms.FolderBrowserDialog; \
             $dlg.Description = 'Select installation folder for LemonFTP'; \
             if (Test-Path '{escaped}') {{ $dlg.SelectedPath = '{escaped}' }}; \
             if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $dlg.SelectedPath }}"
        );

        let output = tokio::task::spawn_blocking(move || {
            Command::new("powershell")
                .args(["-NoProfile", "-STA", "-Command", &script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
        })
        .await
        .map_err(|err| format!("folder dialog task failed: {err}"))?
        .map_err(|err| format!("unable to open folder picker: {err}"))?;

        let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if selected.is_empty() {
            Ok(None)
        } else {
            Ok(Some(selected))
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = current;
        Ok(None)
    }
}

fn emit_progress(app: &AppHandle, percent: u8, stage: &str, detail: &str) {
    let _ = app.emit(
        "install-progress",
        InstallProgressEvent {
            percent,
            stage: stage.to_string(),
            detail: detail.to_string(),
        },
    );
}

#[tauri::command]
async fn installer_run_cmd(
    app: AppHandle,
    install_dir: String,
    create_shortcuts: bool,
    auto_launch: bool,
) -> Result<InstallResult, String> {
    if EMBEDDED_NSIS_INSTALLER.is_empty() {
        return Err(
            "Installer payload was not embedded. Run `pnpm --dir apps/desktop run tauri build` first, then rebuild `lemonftp-setup`."
                .to_string(),
        );
    }

    let target_dir = if install_dir.trim().is_empty() {
        default_install_directory().to_string_lossy().into_owned()
    } else {
        install_dir.trim().to_string()
    };

    emit_progress(
        &app,
        14,
        "Preparing LemonFTP...",
        "Unpacking verified application package",
    );

    let payload_path =
        std::env::temp_dir().join(format!("lemonftp-installer-{}.exe", std::process::id()));
    tokio::fs::write(&payload_path, EMBEDDED_NSIS_INSTALLER)
        .await
        .map_err(|err| format!("Failed to stage installer payload: {err}"))?;

    emit_progress(
        &app,
        32,
        "Installing LemonFTP...",
        &format!("Installing to {target_dir}"),
    );

    let args = build_nsis_silent_args(&target_dir, create_shortcuts);
    let mut child = Command::new(&payload_path)
        .args(&args)
        .spawn()
        .map_err(|err| format!("Failed to run installer engine: {err}"))?;

    let mut pct: u8 = 36;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                tokio::time::sleep(Duration::from_millis(240)).await;
                if pct < 90 {
                    pct = (pct + 4).min(90);
                    let detail = if pct < 62 {
                        "Copying binaries and runtime assets..."
                    } else if create_shortcuts {
                        "Creating Start Menu and Desktop shortcuts..."
                    } else {
                        "Registering application and uninstaller..."
                    };
                    emit_progress(&app, pct, "Installing LemonFTP...", detail);
                }
            }
            Err(err) => {
                let _ = tokio::fs::remove_file(&payload_path).await;
                return Err(format!("Installer monitoring failed: {err}"));
            }
        }
    };

    let _ = tokio::fs::remove_file(&payload_path).await;

    if !status.success() {
        let code = status
            .code()
            .map(|c| c.to_string())
            .unwrap_or_else(|| "unknown".to_string());
        return Err(format!(
            "Installation did not complete (exit code {code}). Close any running LemonFTP instance and try again."
        ));
    }

    emit_progress(
        &app,
        96,
        "Finishing setup...",
        "Verifying LemonFTP executable",
    );

    let exe_path = resolve_installed_executable(Path::new(&target_dir));
    let exe_str = exe_path.to_string_lossy().into_owned();

    let mut launched = false;
    if auto_launch && exe_path.is_file() && Command::new(&exe_path).spawn().is_ok() {
        launched = true;
    }

    emit_progress(&app, 100, "LemonFTP is ready", &target_dir);

    Ok(InstallResult {
        install_dir: target_dir,
        executable_path: exe_str,
        launched,
    })
}

fn clamp_window_dimensions(width: f64, height: f64) -> (f64, f64) {
    (width.clamp(440.0, 640.0), height.clamp(360.0, 640.0))
}

#[tauri::command]
fn installer_resize_cmd(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let (clamped_w, clamped_h) = clamp_window_dimensions(width, height);
    window
        .set_size(Size::Logical(LogicalSize::new(clamped_w, clamped_h)))
        .map_err(|err| format!("Failed to resize setup window: {err}"))?;
    Ok(())
}

#[tauri::command]
fn installer_launch_app_cmd(executable_path: String) -> Result<(), String> {
    let target = PathBuf::from(&executable_path);
    if !target.is_file() {
        return Err(format!("Executable not found at {executable_path}"));
    }
    Command::new(&target)
        .spawn()
        .map_err(|err| format!("Failed to launch LemonFTP: {err}"))?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            installer_init_cmd,
            installer_pick_dir_cmd,
            installer_resize_cmd,
            installer_run_cmd,
            installer_launch_app_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LemonFTP Setup");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_silent_nsis_args_with_dir_last() {
        let with_shortcuts = build_nsis_silent_args(r"C:\Users\ROG\AppData\Local\LemonFTP\", true);
        assert_eq!(
            with_shortcuts,
            vec!["/S", r"/D=C:\Users\ROG\AppData\Local\LemonFTP"]
        );

        let without_shortcuts = build_nsis_silent_args(r"D:\Apps\LemonFTP", false);
        assert_eq!(without_shortcuts, vec!["/S", "/NS", r"/D=D:\Apps\LemonFTP"]);
    }

    #[test]
    fn clamps_installer_window_dimensions_safely() {
        assert_eq!(clamp_window_dimensions(460.0, 488.0), (460.0, 488.0));
        assert_eq!(clamp_window_dimensions(200.0, 100.0), (440.0, 360.0));
        assert_eq!(clamp_window_dimensions(999.0, 999.0), (640.0, 640.0));
    }
}
