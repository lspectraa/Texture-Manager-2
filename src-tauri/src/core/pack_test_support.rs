//! Synthetic pack library for the tests of the library pack actions.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use image::{Rgba, RgbaImage};

use crate::core::game_files::GameFilesLayout;

/// A Geometry Dash folder and a game-files folder below one temp folder, removed on drop.
pub struct TestLibrary {
    base: PathBuf,
    pub layout: GameFilesLayout,
}

impl TestLibrary {
    pub fn new(label: &str) -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let base = std::env::temp_dir().join(format!(
            "tm2-library-{label}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&base);
        let gd = base.join("Geometry Dash");
        let root = base.join("game-files");
        fs::create_dir_all(gd.join("Resources").join("icons")).expect("resources");
        fs::create_dir_all(&root).expect("game files");
        fs::write(gd.join("GeometryDash.exe"), b"").expect("game");
        fs::write(gd.join("libcocos2d.dll"), b"").expect("game");
        let layout = GameFilesLayout {
            resources: gd.join("Resources"),
            geode_resources: gd.join("geode").join("resources"),
            geode_unzipped: gd.join("geode").join("unzipped"),
            current_split: root.join("split-cache"),
            legacy: root.join("legacy"),
            geometry_dash_dir: gd,
            root,
        };
        fs::create_dir_all(layout.texture_loader_packs()).expect("packs");
        Self { base, layout }
    }

    pub fn base(&self) -> &Path {
        &self.base
    }

    /// Adds a pack folder with a `pack.json`.
    pub fn add_pack(&self, folder_name: &str, id: &str) -> PathBuf {
        let pack = self.layout.texture_loader_packs().join(folder_name);
        fs::create_dir_all(&pack).expect("pack");
        let json = serde_json::json!({
            "textureldr": "1.5.0",
            "name": folder_name,
            "id": id,
            "version": "1.0.0",
            "author": "tester",
        });
        fs::write(pack.join("pack.json"), json.to_string()).expect("pack.json");
        pack
    }
}

impl Drop for TestLibrary {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

/// Writes `{stem}.plist` and `{stem}.png` with one 8x8 frame per name.
pub fn write_sheet(folder: &Path, stem: &str, frame_names: &[&str]) {
    const SIDE: u32 = 8;
    fs::create_dir_all(folder).expect("sheet folder");
    let mut frames = String::new();
    for (index, name) in frame_names.iter().enumerate() {
        let x = index as u32 * SIDE;
        frames.push_str(&format!(
            "<key>{name}</key><dict>\
             <key>aliases</key><array/>\
             <key>spriteOffset</key><string>{{0,0}}</string>\
             <key>spriteSize</key><string>{{{SIDE},{SIDE}}}</string>\
             <key>spriteSourceSize</key><string>{{{SIDE},{SIDE}}}</string>\
             <key>textureRect</key><string>{{{{{x},0}},{{{SIDE},{SIDE}}}}}</string>\
             <key>textureRotated</key><false/></dict>"
        ));
    }
    let width = SIDE * frame_names.len() as u32;
    let plist = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict>\
         <key>frames</key><dict>{frames}</dict>\
         <key>metadata</key><dict><key>format</key><integer>3</integer>\
         <key>size</key><string>{{{width},{SIDE}}}</string>\
         <key>textureFileName</key><string>{stem}.png</string></dict></dict></plist>"
    );
    fs::write(folder.join(format!("{stem}.plist")), plist).expect("plist");
    RgbaImage::from_fn(width, SIDE, |x, y| {
        Rgba([(x * 9) as u8, (y * 20) as u8, 120, 255])
    })
    .save(folder.join(format!("{stem}.png")))
    .expect("png");
}

/// Relative path and content of every file and folder (`None`) below `root`.
pub fn tree_bytes(root: &Path) -> BTreeMap<PathBuf, Option<Vec<u8>>> {
    fn walk(root: &Path, dir: &Path, out: &mut BTreeMap<PathBuf, Option<Vec<u8>>>) {
        for entry in fs::read_dir(dir).expect("read_dir") {
            let path = entry.expect("entry").path();
            let relative = path.strip_prefix(root).expect("relative").to_path_buf();
            if path.is_dir() {
                out.insert(relative, None);
                walk(root, &path, out);
            } else {
                out.insert(relative, Some(fs::read(&path).expect("read")));
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}
