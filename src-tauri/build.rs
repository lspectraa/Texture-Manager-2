fn main() {
    // Windows embeds icons at compile time; watch them so `tauri icon` regenerations
    // force a rebuild instead of leaving a stale .exe resource.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/icon.png");
    println!("cargo:rerun-if-changed=icons/32x32.png");
    println!("cargo:rerun-if-changed=icons/128x128.png");
    println!("cargo:rerun-if-changed=icons/128x128@2x.png");
    println!("cargo:rerun-if-changed=binaries");
    ensure_upscaler_sidecar_executables();
    write_menu_maker_icon_table();
    tauri_build::build()
}

/// Writes `$OUT_DIR/menu_maker_icons.rs`: every bundled Menu Maker icon and license file, by its
/// path below `resources/menu-maker/icons`, sorted so the app can search it. The files are put
/// into the program, so an icon never depends on a path at run time.
fn write_menu_maker_icon_table() {
    const ICONS_DIR: &str = "resources/menu-maker/icons";
    println!("cargo:rerun-if-changed={ICONS_DIR}");

    fn collect(dir: &std::path::Path, prefix: &str, files: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let Some(name) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            let relative = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            let path = entry.path();
            if path.is_dir() {
                collect(&path, &relative, files);
            } else if !name.ends_with(".json") {
                files.push(relative);
            }
        }
    }

    let mut files = Vec::new();
    collect(std::path::Path::new(ICONS_DIR), "", &mut files);
    files.sort();
    let mut table = String::from("pub static ICON_FILES: &[(&str, &str)] = &[\n");
    for file in &files {
        table.push_str(&format!(
            "    ({file:?}, include_str!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/{ICONS_DIR}/{file}\"))),\n"
        ));
    }
    table.push_str("];\n");
    let out_dir = std::env::var("OUT_DIR").expect("cargo sets OUT_DIR");
    std::fs::write(
        std::path::Path::new(&out_dir).join("menu_maker_icons.rs"),
        table,
    )
    .expect("write the Menu Maker icon table");
}

/// Real-ESRGAN macOS archives ship without the execute bit; ensure Tauri externalBin copies are runnable.
#[cfg(unix)]
fn ensure_upscaler_sidecar_executables() {
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;

    let dir = Path::new("binaries");
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.contains("ncnn-vulkan") || name.ends_with(".dll") {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let mut perms = meta.permissions();
        let mode = perms.mode();
        if mode & 0o111 == 0 {
            perms.set_mode(mode | 0o755);
            let _ = std::fs::set_permissions(&path, perms);
        }
    }
}

#[cfg(not(unix))]
fn ensure_upscaler_sidecar_executables() {}
