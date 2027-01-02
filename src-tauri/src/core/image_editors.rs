//! "Open in…" of the sprite browser: finds image editors on this computer and opens a file in one.
//!
//! The UI names an editor by its id and never sends a program path. The path comes from the search
//! below, or from a file dialog that the app itself opened (`image_editor_app` in the settings).
//! No shell is involved: program and file are separate arguments of the new process.
//!
//! The search of every system is compiled for tests on all of them, because it only looks at
//! folders and file names.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::core::errors::AppError;

/// The id of the app that the user picked.
pub const CUSTOM_EDITOR_ID: &str = "custom";

#[cfg(any(windows, target_os = "macos", test))]
const PHOTOSHOP: (&str, &str) = ("photoshop", "Photoshop");
const GIMP: (&str, &str) = ("gimp", "GIMP");
#[cfg(any(windows, test))]
const PAINT_NET: (&str, &str) = ("paintNet", "Paint.NET");
#[cfg(any(target_os = "linux", test))]
const KRITA: (&str, &str) = ("krita", "Krita");

/// How long a started editor is watched for an error exit.
const START_WATCH: Duration = Duration::from_millis(1500);
const START_POLL: Duration = Duration::from_millis(50);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImageEditor {
    pub id: String,
    /// Product name, the same in every language.
    pub name: String,
    #[serde(skip)]
    pub program: PathBuf,
}

impl ImageEditor {
    fn known((id, name): (&str, &str), program: PathBuf) -> Self {
        Self {
            id: id.to_string(),
            name: name.to_string(),
            program,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImageEditors {
    /// Found on this computer, in the order of the menu.
    pub detected: Vec<ImageEditor>,
    /// The app the user picked earlier, while it is still there.
    pub custom: Option<ImageEditor>,
}

impl ImageEditors {
    /// `chosen_app` is `image_editor_app` of the settings.
    pub fn find(chosen_app: Option<&str>) -> Self {
        Self::with_custom(installed_editors(), chosen_app)
    }

    fn with_custom(detected: Vec<ImageEditor>, chosen_app: Option<&str>) -> Self {
        let custom = chosen_app
            .and_then(|app| custom_editor(Path::new(app)).ok())
            // Already in the list under its own name.
            .filter(|custom| {
                detected
                    .iter()
                    .all(|editor| editor.program != custom.program)
            });
        Self { detected, custom }
    }

    pub fn get(&self, id: &str) -> Option<&ImageEditor> {
        self.detected
            .iter()
            .chain(&self.custom)
            .find(|editor| editor.id == id)
    }

    /// The entry for a program, for the one that was just picked.
    pub fn with_program(&self, program: &Path) -> Option<&ImageEditor> {
        self.detected
            .iter()
            .chain(&self.custom)
            .find(|editor| editor.program == program)
    }
}

/// An app that the user picked. Fails when it is not something this system can start.
pub fn custom_editor(program: &Path) -> Result<ImageEditor, AppError> {
    if !program.is_absolute() || !is_app(program) {
        return Err(AppError::InvalidPath(NOT_AN_APP));
    }
    let name = program
        .file_stem()
        .ok_or(AppError::InvalidPath(NOT_AN_APP))?
        .to_string_lossy();
    Ok(ImageEditor::known(
        (CUSTOM_EDITOR_ID, &name),
        program.to_path_buf(),
    ))
}

// Only `.exe`: Windows would run a `.bat` or `.cmd` through a shell.
#[cfg(windows)]
const NOT_AN_APP: &str = "Choose the program file of an app (.exe).";
#[cfg(target_os = "macos")]
const NOT_AN_APP: &str = "Choose an app (.app).";
#[cfg(not(any(windows, target_os = "macos")))]
const NOT_AN_APP: &str = "Choose a program that can be started.";

#[cfg(windows)]
fn is_app(path: &Path) -> bool {
    has_extension(path, "exe") && is_windows_program(path)
}

#[cfg(target_os = "macos")]
fn is_app(path: &Path) -> bool {
    has_extension(path, "app") && path.is_dir()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn is_app(path: &Path) -> bool {
    is_executable(path)
}

#[cfg(windows)]
fn installed_editors() -> Vec<ImageEditor> {
    let folder = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let local = folder("LOCALAPPDATA");
    let mut programs: Vec<PathBuf> = ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]
        .into_iter()
        .filter_map(folder)
        .collect();
    programs.extend(local.as_ref().map(|dir| dir.join("Programs")));
    let aliases = local.map(|dir| dir.join("Microsoft").join("WindowsApps"));
    windows_editors(&registered_programs(), &programs, aliases.as_deref())
}

/// Program files in the "App Paths" list of the registry, where installers register an app.
#[cfg(windows)]
fn registered_programs() -> Vec<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    let mut programs = Vec::new();
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let Ok(list) = RegKey::predef(hive)
            .open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths")
        else {
            continue;
        };
        for name in list.enum_keys().flatten() {
            let Ok(path) = list
                .open_subkey(&name)
                .and_then(|key| key.get_value::<String, _>(""))
            else {
                continue;
            };
            programs.push(PathBuf::from(path.trim().trim_matches('"')));
        }
    }
    programs
}

/// `registered` are full program paths, `program_folders` is where apps are installed, and
/// `aliases` is the folder with the start files of Microsoft Store apps.
#[cfg(any(windows, test))]
fn windows_editors(
    registered: &[PathBuf],
    program_folders: &[PathBuf],
    aliases: Option<&Path>,
) -> Vec<ImageEditor> {
    let in_registry = |wanted: fn(&str) -> bool| {
        newest(
            registered
                .iter()
                .filter(|path| path.is_absolute() && is_windows_program(path))
                .filter(|path| wanted(&lower_name(path)))
                .cloned()
                .collect(),
        )
    };
    let in_aliases = |wanted: fn(&str) -> bool| newest(programs_in(aliases.into_iter(), wanted));

    // `Program Files\Adobe\Adobe Photoshop 2025\Photoshop.exe`
    let photoshop = in_registry(is_photoshop_exe).or_else(|| {
        let adobe = program_folders.iter().map(|folder| folder.join("Adobe"));
        let versions = folders_named(adobe, "adobe photoshop");
        newest(programs_in(versions.iter(), is_photoshop_exe))
    });
    // `Program Files\GIMP 3\bin\gimp-3.exe`
    let gimp = in_registry(is_gimp_exe)
        .or_else(|| {
            let bins: Vec<PathBuf> = folders_named(program_folders.iter().cloned(), "gimp")
                .into_iter()
                .map(|folder| folder.join("bin"))
                .collect();
            newest(programs_in(bins.iter(), is_gimp_exe))
        })
        .or_else(|| in_aliases(is_gimp_exe));
    let paint_net = in_registry(is_paint_net_exe)
        .or_else(|| {
            let folders = folders_named(program_folders.iter().cloned(), "paint.net");
            newest(programs_in(folders.iter(), is_paint_net_exe))
        })
        .or_else(|| in_aliases(is_paint_net_exe));

    [(PHOTOSHOP, photoshop), (GIMP, gimp), (PAINT_NET, paint_net)]
        .into_iter()
        .filter_map(|(editor, program)| Some(ImageEditor::known(editor, program?)))
        .collect()
}

#[cfg(any(windows, test))]
fn is_photoshop_exe(name: &str) -> bool {
    name == "photoshop.exe"
}

#[cfg(any(windows, test))]
fn is_paint_net_exe(name: &str) -> bool {
    name == "paintdotnet.exe"
}

/// `gimp.exe`, `gimp-3.exe` or `gimp-2.10.exe`, but not `gimp-console-3.0.exe`, which has no
/// window.
#[cfg(any(windows, test))]
fn is_gimp_exe(name: &str) -> bool {
    name.strip_suffix(".exe")
        .and_then(|name| name.strip_prefix("gimp"))
        .is_some_and(|rest| {
            rest.is_empty()
                || rest.strip_prefix('-').is_some_and(|version| {
                    !version.is_empty() && version.chars().all(|c| c.is_ascii_digit() || c == '.')
                })
        })
}

/// A Store alias is a special link that `Path::is_file` cannot follow, so the entry itself is
/// what counts.
#[cfg(any(windows, test))]
fn is_windows_program(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| !meta.is_dir())
}

#[cfg(any(windows, test))]
fn programs_in<'a>(
    folders: impl Iterator<Item = impl AsRef<Path> + 'a>,
    wanted: fn(&str) -> bool,
) -> Vec<PathBuf> {
    folders
        .flat_map(|folder| entries(folder.as_ref()))
        .filter(|path| wanted(&lower_name(path)) && is_windows_program(path))
        .collect()
}

/// Folders directly in `parents` whose lower-case name starts with `prefix`.
#[cfg(any(windows, target_os = "macos", test))]
fn folders_named(parents: impl IntoIterator<Item = PathBuf>, prefix: &str) -> Vec<PathBuf> {
    parents
        .into_iter()
        .flat_map(|parent| entries(&parent))
        .filter(|path| lower_name(path).starts_with(prefix) && path.is_dir())
        .collect()
}

/// The path with the highest version number in it. A beta counts only when it is the only one.
#[cfg(any(windows, target_os = "macos", test))]
fn newest(paths: Vec<PathBuf>) -> Option<PathBuf> {
    paths.into_iter().max_by_key(|path| {
        let text = path.to_string_lossy().to_lowercase();
        let numbers: Vec<u32> = text
            .split(|c: char| !c.is_ascii_digit())
            .filter_map(|digits| digits.parse().ok())
            .collect();
        (!text.contains("beta"), numbers)
    })
}

#[cfg(target_os = "macos")]
fn installed_editors() -> Vec<ImageEditor> {
    let mut folders = vec![PathBuf::from("/Applications")];
    if let Some(home) = std::env::var_os("HOME") {
        folders.push(PathBuf::from(home).join("Applications"));
    }
    folders.push(PathBuf::from("/System/Applications"));
    mac_editors(&folders)
}

/// App bundles in the folders and one folder deeper, where Adobe puts
/// `Adobe Photoshop 2025/Adobe Photoshop 2025.app`.
#[cfg(any(target_os = "macos", test))]
fn mac_editors(app_folders: &[PathBuf]) -> Vec<ImageEditor> {
    let is_bundle = |path: &PathBuf| has_extension(path, "app") && path.is_dir();
    let mut bundles = Vec::new();
    for path in app_folders.iter().flat_map(|folder| entries(folder)) {
        if is_bundle(&path) {
            bundles.push(path);
        } else if path.is_dir() {
            bundles.extend(entries(&path).into_iter().filter(is_bundle));
        }
    }
    let find = |wanted: fn(&str) -> bool| {
        newest(
            bundles
                .iter()
                .filter(|path| wanted(lower_name(path).trim_end_matches(".app")))
                .cloned()
                .collect(),
        )
    };
    [
        (
            PHOTOSHOP,
            find(|name| name.starts_with("adobe photoshop") && !name.contains("elements")),
        ),
        (
            GIMP,
            find(|name| name == "gimp" || name.starts_with("gimp-")),
        ),
        (
            ("pixelmatorPro", "Pixelmator Pro"),
            find(|name| name.starts_with("pixelmator pro")),
        ),
        (
            ("pixelmator", "Pixelmator"),
            find(|name| name == "pixelmator"),
        ),
        (("preview", "Preview"), find(|name| name == "preview")),
    ]
    .into_iter()
    .filter_map(|(editor, bundle)| Some(ImageEditor::known(editor, bundle?)))
    .collect()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn installed_editors() -> Vec<ImageEditor> {
    let mut folders: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    folders.push(PathBuf::from("/snap/bin"));
    folders.push(PathBuf::from("/var/lib/flatpak/exports/bin"));
    if let Some(home) = std::env::var_os("HOME") {
        folders.push(PathBuf::from(home).join(".local/share/flatpak/exports/bin"));
    }
    linux_editors(&folders)
}

/// The first match in the order of the folders, as a shell would find it. A Flatpak app is
/// started by its app id.
#[cfg(any(not(any(windows, target_os = "macos")), test))]
fn linux_editors(program_folders: &[PathBuf]) -> Vec<ImageEditor> {
    [
        (GIMP, ["gimp", "org.gimp.GIMP"]),
        (KRITA, ["krita", "org.kde.krita"]),
    ]
    .into_iter()
    .filter_map(|(editor, names)| {
        let program = names.iter().find_map(|name| {
            program_folders
                .iter()
                // An empty or relative PATH entry means the current folder.
                .filter(|folder| folder.is_absolute())
                .map(|folder| folder.join(name))
                .find(|path| is_executable(path))
        })?;
        Some(ImageEditor::known(editor, program))
    })
    .collect()
}

#[cfg(unix)]
#[cfg(any(not(target_os = "macos"), test))]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;

    fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

#[cfg(all(windows, test))]
fn is_executable(path: &Path) -> bool {
    path.is_file()
}

#[cfg(any(windows, target_os = "macos", test))]
fn has_extension(path: &Path, extension: &str) -> bool {
    path.extension()
        .is_some_and(|found| found.eq_ignore_ascii_case(extension))
}

#[cfg(any(windows, target_os = "macos", test))]
fn lower_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase()
}

/// Empty for a folder that is not there.
#[cfg(any(windows, target_os = "macos", test))]
fn entries(folder: &Path) -> Vec<PathBuf> {
    fs::read_dir(folder)
        .map(|entries| entries.flatten().map(|entry| entry.path()).collect())
        .unwrap_or_default()
}

/// Opens `file` in the editor and does not wait for the editor to close.
pub fn open_in_editor(editor: &ImageEditor, file: &Path) -> Result<(), AppError> {
    let (program, args) = command_line(cfg!(target_os = "macos"), &editor.program, file);
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    start(command, cfg!(unix))
}

/// A bundle of macOS is a folder, so `open` starts it. Everywhere else the program gets the file
/// as its only argument.
fn command_line(mac_bundle: bool, program: &Path, file: &Path) -> (OsString, Vec<OsString>) {
    if mac_bundle {
        let args = [OsStr::new("-a"), program.as_os_str(), file.as_os_str()];
        ("/usr/bin/open".into(), args.map(OsString::from).to_vec())
    } else {
        (program.into(), vec![file.into()])
    }
}

/// With `check_exit`, an error exit soon after the start is reported. Not for Windows: there an
/// editor that is already open can take the file over from the new process, whose exit code says
/// nothing then.
fn start(mut command: Command, check_exit: bool) -> Result<(), AppError> {
    let mut child = command
        .spawn()
        .map_err(|err| AppError::IoError(format!("The app could not be started: {err}")))?;
    let started = Instant::now();
    while check_exit && started.elapsed() < START_WATCH {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(status)) => {
                return Err(AppError::IoError(format!(
                    "The app closed with an error ({status})."
                )))
            }
            Ok(None) => std::thread::sleep(START_POLL),
            Err(_) => break,
        }
    }
    // Unix keeps an entry for a closed process until someone asks for its exit code.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;

    /// A folder of empty files that stand for installed apps. Nothing in it is ever started.
    struct FakeDisk(PathBuf);

    impl FakeDisk {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let root = std::env::temp_dir().join(format!(
                "tm2-editors-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).expect("folder");
            Self(root)
        }

        fn path(&self, relative: &str) -> PathBuf {
            self.0.join(relative)
        }

        fn file(&self, relative: &str) -> PathBuf {
            let path = self.path(relative);
            fs::create_dir_all(path.parent().expect("parent")).expect("folder");
            fs::write(&path, b"").expect("file");
            path
        }

        fn program(&self, relative: &str) -> PathBuf {
            let path = self.file(relative);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("mode");
            }
            path
        }

        fn folder(&self, relative: &str) -> PathBuf {
            let path = self.path(relative);
            fs::create_dir_all(&path).expect("folder");
            path
        }
    }

    impl Drop for FakeDisk {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn found(editors: &[ImageEditor]) -> Vec<(&str, &Path)> {
        editors
            .iter()
            .map(|editor| (editor.id.as_str(), editor.program.as_path()))
            .collect()
    }

    #[test]
    fn windows_editors_are_found_in_their_install_folders() {
        let disk = FakeDisk::new();
        disk.file("pf/Adobe/Adobe Photoshop 2024/Photoshop.exe");
        let photoshop = disk.file("pf/Adobe/Adobe Photoshop 2025/Photoshop.exe");
        disk.file("pf/Adobe/Adobe Photoshop (Beta)/Photoshop.exe");
        disk.file("pf/Adobe/Adobe Illustrator 2026/Illustrator.exe");
        disk.file("pf/GIMP 2/bin/gimp-2.10.exe");
        let gimp = disk.file("local/GIMP 3/bin/gimp-3.exe");
        disk.file("local/GIMP 3/bin/gimp-console-3.0.exe");
        disk.file("local/GIMP 3/bin/gimptool-3.0.exe");
        let paint_net = disk.file("pf/paint.net/PaintDotNet.exe");

        let editors = windows_editors(&[], &[disk.path("pf"), disk.path("local")], None);
        assert_eq!(
            found(&editors),
            [
                ("photoshop", photoshop.as_path()),
                ("gimp", gimp.as_path()),
                ("paintNet", paint_net.as_path()),
            ]
        );
        assert_eq!(editors[2].name, "Paint.NET");
    }

    #[test]
    fn windows_editors_come_from_the_registry_or_the_store_as_well() {
        let disk = FakeDisk::new();
        let photoshop = disk.file("d/Apps/PS/Photoshop.exe");
        disk.file("pf/Adobe/Adobe Photoshop 2025/Photoshop.exe");
        let paint_net = disk.file("WindowsApps/paintdotnet.exe");
        let registered = [
            disk.path("d/gone/gimp-3.0.exe"),
            PathBuf::from("Photoshop.exe"),
            photoshop.clone(),
            disk.file("d/Apps/other.exe"),
        ];
        let editors = windows_editors(
            &registered,
            &[disk.path("pf")],
            Some(&disk.path("WindowsApps")),
        );
        // An uninstalled app that is still registered is not offered.
        assert_eq!(
            found(&editors),
            [
                ("photoshop", photoshop.as_path()),
                ("paintNet", paint_net.as_path()),
            ]
        );
        assert!(windows_editors(&[], &[disk.path("nowhere")], None).is_empty());
    }

    #[test]
    fn gimp_without_a_window_is_not_an_editor() {
        for name in ["gimp.exe", "gimp-3.exe", "gimp-2.10.exe"] {
            assert!(is_gimp_exe(name), "{name}");
        }
        for name in [
            "gimp-console-3.0.exe",
            "gimp-.exe",
            "gimptool-3.0.exe",
            "gimp-3",
        ] {
            assert!(!is_gimp_exe(name), "{name}");
        }
    }

    #[test]
    fn mac_editors_are_app_bundles() {
        let disk = FakeDisk::new();
        let photoshop = disk.folder("Apps/Adobe Photoshop 2025/Adobe Photoshop 2025.app");
        disk.folder("Apps/Adobe Photoshop 2024/Adobe Photoshop 2024.app");
        disk.folder("Apps/Adobe Photoshop Elements 2026.app");
        let gimp = disk.folder("Home/GIMP-2.10.app");
        let pixelmator_pro = disk.folder("Apps/Pixelmator Pro.app");
        disk.file("Apps/Pixelmator.app");
        let preview = disk.folder("System/Preview.app");

        let editors = mac_editors(&[
            disk.path("Apps"),
            disk.path("Home"),
            disk.path("System"),
            disk.path("nowhere"),
        ]);
        assert_eq!(
            found(&editors),
            [
                ("photoshop", photoshop.as_path()),
                ("gimp", gimp.as_path()),
                ("pixelmatorPro", pixelmator_pro.as_path()),
                ("preview", preview.as_path()),
            ]
        );
    }

    #[test]
    fn linux_editors_are_programs_on_the_path_or_flatpaks() {
        let disk = FakeDisk::new();
        let gimp = disk.program("usr/bin/gimp");
        disk.program("local/bin/org.gimp.GIMP");
        let krita = disk.program("local/bin/org.kde.krita");
        let folders = [
            PathBuf::from("relative"),
            disk.path("usr/bin"),
            disk.path("local/bin"),
        ];
        assert_eq!(
            found(&linux_editors(&folders)),
            [("gimp", gimp.as_path()), ("krita", krita.as_path())]
        );
        #[cfg(unix)]
        {
            disk.file("plain/gimp");
            assert!(linux_editors(&[disk.path("plain")]).is_empty());
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_picked_app_must_be_a_program_and_is_listed_once() {
        let disk = FakeDisk::new();
        let aseprite = disk.program("opt/aseprite");
        let gimp = disk.program("usr/bin/gimp");
        let detected = linux_editors(&[disk.path("usr/bin")]);

        let editors =
            ImageEditors::with_custom(detected.clone(), Some(&aseprite.to_string_lossy()));
        let custom = editors.custom.as_ref().expect("custom");
        assert_eq!((custom.id.as_str(), &*custom.name), ("custom", "aseprite"));
        assert_eq!(editors.get("custom"), Some(custom));
        assert_eq!(editors.with_program(&aseprite), Some(custom));
        assert_eq!(editors.get("gimp").expect("gimp").program, gimp);
        assert!(editors.get("photoshop").is_none());

        // A detected editor keeps its own entry, and an app that is gone is left out.
        let same = ImageEditors::with_custom(detected.clone(), Some(&gimp.to_string_lossy()));
        assert_eq!(same.custom, None);
        assert_eq!(same.with_program(&gimp).expect("gimp").id, "gimp");
        for app in [
            disk.path("opt/removed"),
            disk.file("opt/picture.png"),
            disk.path("opt"),
            PathBuf::from("gimp"),
        ] {
            assert!(custom_editor(&app).is_err(), "{}", app.display());
            let app = app.to_string_lossy();
            let left = ImageEditors::with_custom(detected.clone(), Some(&app));
            assert_eq!(left.custom, None);
        }
    }

    #[test]
    fn the_file_is_one_argument_whatever_its_name_is() {
        let file = Path::new("/packs/My Pack & $(touch x); \"%PATH%\"/a b.png");
        let program = Path::new("/apps/Some Editor");
        assert_eq!(
            command_line(false, program, file),
            (program.into(), vec![file.into()])
        );
        assert_eq!(
            command_line(true, program, file),
            (
                "/usr/bin/open".into(),
                vec!["-a".into(), program.into(), file.into()]
            )
        );
    }

    #[test]
    fn an_app_that_is_not_there_is_an_error() {
        let editor = ImageEditor::known(GIMP, FakeDisk::new().path("gimp"));
        let message = open_in_editor(&editor, Path::new("/packs/a.png"))
            .expect_err("nothing to start")
            .to_string();
        #[cfg(not(target_os = "macos"))]
        assert!(message.contains("could not be started"), "{message}");
        #[cfg(target_os = "macos")]
        assert!(message.contains("closed with an error"), "{message}");
    }

    /// `true` and `false` only return an exit code.
    #[cfg(unix)]
    #[test]
    fn an_early_error_exit_is_reported_where_it_means_something() {
        assert!(start(Command::new("true"), true).is_ok());
        let message = start(Command::new("false"), true)
            .expect_err("exit code 1")
            .to_string();
        assert!(message.contains("closed with an error"), "{message}");
        assert!(start(Command::new("false"), false).is_ok());
    }
}
