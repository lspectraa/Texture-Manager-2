//! Generating a pack: what is written, where, and what is left alone.
//!
//! The tests write their own source sheets with the frame names and canvases of the game's, and
//! draw with templates made in code. Two tests at the end read the game's own sheets and a pack
//! with Geode's sheets; both are outside the repository and only read, and each test returns at
//! once without the environment variable that names its folder.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::{json, Value};

use super::catalog::{catalog, ButtonState, Shape};
use super::compose::{Note, NoteCode, NoteLevel};
use super::credits::{CREDITS_FILE, PROVENANCE_FILE};
use super::generate::{
    credits_preview, generate, generate_within, CreditsPreview, GenerateEnv, GenerateReport,
    GenerateRequest, OUTPUT_DIR,
};
use super::library::{AssetKind, AssetOrigin};
use super::project::{Project, MENU_MAKER_DIR};
use super::staging::is_staging;
use super::template::TemplateManifest;
use super::test_support::{
    bounds_of_color, canvas_in, open_sheet, png_bytes, project_of, round_button, same_picture,
    snapshot, write_sheet, SheetFrame, Studio, DISC_SVG, SQUARE_SVG,
};
use super::text::system_fonts;
use super::Quality;
use crate::core::errors::AppError;
use crate::core::mass_fx::memory::STYLE_TOO_LARGE_MESSAGE;

const INFO: &str = "GJ_infoBtn_001.png";
const DELETE: &str = "GJ_deleteBtn_001.png";
const PLAIN: &str = "GJ_plainBtn_001.png";
const LONG: &str = "GJ_longBtn01_001.png";
const YOUTUBE: &str = "gj_ytIcon_001.png";
const OTHER: &str = "notAButton_001.png";
const SHEET: &str = "GJ_GameSheet03";
const GREEN: [u8; 3] = [0, 160, 80];

/// A source folder with one of the game's sheets at each of `qualities`: three circles, a long
/// button, a logo and a sprite the catalog does not know.
fn source(studio: &Studio, qualities: &[Quality]) -> PathBuf {
    let dir = studio.dir.path().join("my pack");
    for quality in qualities {
        let mut frames: Vec<SheetFrame> = [INFO, DELETE, PLAIN, LONG, YOUTUBE]
            .iter()
            .enumerate()
            .map(|(index, name)| SheetFrame::of_catalog(name, *quality, 10 + index as u8 * 20))
            .collect();
        frames.push(SheetFrame::new(OTHER, (30, 20), 3, 200));
        write_sheet(&dir, &format!("{SHEET}{}", quality.suffix()), &frames);
    }
    dir
}

fn folder_source(dir: &Path) -> Value {
    json!({ "kind": "folder", "path": dir.to_string_lossy() })
}

/// A project that draws every circle on a green disc.
fn disc_project(studio: &Studio, dir: &Path, more: Value) -> Project {
    let disc = studio.template(DISC_SVG.as_bytes(), "disc.svg", Shape::Circle);
    let mut layers = json!({
        "source": folder_source(dir),
        "global": { "template": { "shapes": { "circle": disc } } }
    });
    for (key, value) in more.as_object().expect("layers") {
        if key == "global" {
            for (inner, value) in value.as_object().expect("global") {
                layers["global"][inner] = value.clone();
            }
        } else {
            layers[key] = value.clone();
        }
    }
    project_of(layers)
}

fn request(project: Project) -> GenerateRequest {
    GenerateRequest {
        project,
        qualities: Vec::new(),
        output_dir: None,
    }
}

fn run(studio: &Studio, request: &GenerateRequest) -> Result<GenerateReport, AppError> {
    let cancel = AtomicBool::new(false);
    let env = GenerateEnv {
        game_files_root: studio.dir.path(),
        layout: None,
        fonts: system_fonts(),
        cancel: &cancel,
    };
    generate(&env, request, &|_| {})
}

fn preview_credits(studio: &Studio, project: &Project) -> Result<CreditsPreview, AppError> {
    let cancel = AtomicBool::new(false);
    let env = GenerateEnv {
        game_files_root: studio.dir.path(),
        layout: None,
        fonts: system_fonts(),
        cancel: &cancel,
    };
    credits_preview(&env, project)
}

/// The credits without the line that has the day of the run.
fn undated(credits: &str) -> String {
    credits
        .lines()
        .filter(|line| !line.contains(" sprites were generated on "))
        .collect::<Vec<_>>()
        .join("\n")
}

fn provenance_of(report: &GenerateReport) -> Value {
    let text =
        fs::read_to_string(Path::new(&report.output_dir).join(PROVENANCE_FILE)).expect("record");
    serde_json::from_str(&text).expect("json")
}

fn credits_of(report: &GenerateReport) -> String {
    fs::read_to_string(Path::new(&report.output_dir).join(CREDITS_FILE)).expect("credits")
}

fn message_of(result: Result<GenerateReport, AppError>) -> String {
    result.expect_err("refused").to_string()
}

#[test]
fn the_pack_goes_to_a_new_folder_and_the_source_is_not_touched() {
    let studio = Studio::new("generate-new-folder");
    let dir = source(&studio, &[Quality::Uhd]);
    let before = snapshot(&dir);
    let project = disc_project(&studio, &dir, json!({}));
    let report = run(&studio, &request(project.clone())).expect("generated");

    // A folder of its own under the app's output folder, named after the project.
    let out = PathBuf::from(&report.output_dir);
    let parent = studio.dir.path().join(MENU_MAKER_DIR).join(OUTPUT_DIR);
    assert_eq!(out.parent(), Some(parent.as_path()));
    let name = out.file_name().unwrap().to_string_lossy().to_string();
    assert!(name.starts_with(&format!("{}-20", project.id)), "{name}");
    assert_eq!(snapshot(&dir), before, "the source changed");

    // The three circles are generated. The long button has no template, the logo is kept by
    // default and the catalog does not know the last sprite: those three are kept.
    assert_eq!((report.generated, report.kept), (3, 3));
    assert_eq!(report.sheets.len(), 1);
    assert_eq!(report.sheets[0].sheet, format!("{SHEET}-uhd"));
    assert_eq!((report.sheets[0].generated, report.sheets[0].kept), (3, 3));

    let source_sheet = open_sheet(&dir, &format!("{SHEET}-uhd"));
    let made = open_sheet(&out, &format!("{SHEET}-uhd"));
    assert_eq!(made.sprites.len(), source_sheet.sprites.len());
    for name in [INFO, DELETE, PLAIN] {
        // The button is as large in the game as before.
        let canvas = catalog().sprite(name).unwrap().sizes.at(Quality::Uhd);
        assert_eq!(canvas_in(&made, name), canvas, "{name}");
        assert!(
            bounds_of_color(&made.sprites[name], GREEN).is_some(),
            "{name} is not on the template"
        );
        assert!(
            !same_picture(&made.sprites[name], &source_sheet.sprites[name]),
            "{name}"
        );
    }
    for name in [LONG, YOUTUBE, OTHER] {
        assert_eq!(
            canvas_in(&made, name),
            canvas_in(&source_sheet, name),
            "{name}"
        );
        assert!(
            same_picture(&made.sprites[name], &source_sheet.sprites[name]),
            "{name} changed"
        );
    }

    // Only the sheet, the credits and the record are in the pack.
    let mut files: Vec<String> = snapshot(&out)
        .keys()
        .map(|path| path.file_name().unwrap().to_string_lossy().to_string())
        .collect();
    files.sort();
    assert_eq!(
        files,
        [
            "CREDITS.txt",
            "GJ_GameSheet03-uhd.plist",
            "GJ_GameSheet03-uhd.png",
            "menu-maker-provenance.json"
        ]
    );
}

#[test]
fn a_second_run_gets_a_folder_of_its_own() {
    let studio = Studio::new("generate-twice");
    let dir = source(&studio, &[Quality::Sd]);
    let project = disc_project(&studio, &dir, json!({}));
    let first = run(&studio, &request(project.clone())).expect("first");
    let second = run(&studio, &request(project)).expect("second");
    assert_ne!(first.output_dir, second.output_dir);
    assert!(Path::new(&first.output_dir).join(CREDITS_FILE).is_file());
    assert!(Path::new(&second.output_dir).join(CREDITS_FILE).is_file());
}

#[test]
fn a_folder_where_the_pack_could_damage_something_is_refused() {
    let studio = Studio::new("generate-refused");
    let dir = source(&studio, &[Quality::Sd]);
    let before = snapshot(&dir);
    let project = disc_project(&studio, &dir, json!({}));
    let into = |folder: &Path| {
        let mut request = request(project.clone());
        request.output_dir = Some(folder.to_string_lossy().to_string());
        run(&studio, &request)
    };

    // The source itself, a folder in it, and a folder that holds it.
    for folder in [
        dir.clone(),
        dir.join("out"),
        studio.dir.path().to_path_buf(),
    ] {
        let message = message_of(into(&folder));
        assert!(message.contains("cannot be written into"), "{message}");
    }
    // The app's own folders.
    for inner in ["library", "projects", "presets", "styles"] {
        let folder = studio.dir.path().join(MENU_MAKER_DIR).join(inner);
        let message = message_of(into(&folder));
        assert!(message.contains("cannot be written into"), "{message}");
    }
    // The same folder spelled another way: `..` is not taken at all, and a link is followed.
    assert!(into(&dir.join("..").join("my pack").join("out")).is_err());
    #[cfg(unix)]
    {
        let link = studio.dir.path().join("link to the pack");
        std::os::unix::fs::symlink(&dir, &link).unwrap();
        let message = message_of(into(&link.join("out")));
        assert!(message.contains("cannot be written into"), "{message}");
    }
    // A folder with someone else's files in it.
    let theirs = studio.dir.path().join("theirs");
    fs::create_dir_all(&theirs).unwrap();
    fs::write(theirs.join("notes.txt"), "mine").unwrap();
    let message = message_of(into(&theirs));
    assert!(message.contains("already has files"), "{message}");
    assert_eq!(
        fs::read_to_string(theirs.join("notes.txt")).unwrap(),
        "mine"
    );
    // A file.
    assert!(message_of(into(&theirs.join("notes.txt"))).contains("not a folder"));
    // A relative path.
    let mut relative = request(project.clone());
    relative.output_dir = Some("packs/out".to_string());
    assert!(run(&studio, &relative).is_err());

    assert_eq!(snapshot(&dir), before, "the source changed");
    assert!(!dir.join("out").exists());

    // An empty folder, a folder that does not exist yet, and the folder of an earlier run of
    // the same project are fine.
    let empty = studio.dir.path().join("empty");
    fs::create_dir_all(&empty).unwrap();
    let report = into(&empty).expect("into an empty folder");
    assert_eq!(PathBuf::from(&report.output_dir), empty);
    let fresh = studio.dir.path().join("made").join("here");
    into(&fresh).expect("into a new folder");
    assert!(fresh.join(format!("{SHEET}.png")).is_file());
    into(&empty).expect("over the project's own earlier output");

    // Another project's output is someone else's files.
    let mut other = project.clone();
    other.id = "another-menu".to_string();
    let mut request = request(other);
    request.output_dir = Some(empty.to_string_lossy().to_string());
    assert!(message_of(run(&studio, &request)).contains("already has files"));
}

#[test]
fn what_a_style_draws_past_the_canvas_does_not_move_the_button() {
    let studio = Studio::new("generate-style");
    let dir = source(&studio, &[Quality::Uhd]);
    let plain = disc_project(&studio, &dir, json!({}));
    let styled = disc_project(
        &studio,
        &dir,
        json!({ "global": { "menuFx": { "template": {
            "effects": { "stroke": { "size": 12, "color": [255, 0, 255] } }
        } } } }),
    );
    let plain_out = run(&studio, &request(plain)).expect("plain");
    let styled_out = run(&studio, &request(styled)).expect("styled");
    let stem = format!("{SHEET}-uhd");
    let plain_sheet = open_sheet(Path::new(&plain_out.output_dir), &stem);
    let styled_sheet = open_sheet(Path::new(&styled_out.output_dir), &stem);

    let canvas = catalog().sprite(PLAIN).unwrap().sizes.at(Quality::Uhd);
    assert_eq!(canvas_in(&styled_sheet, PLAIN), canvas);
    let before = &plain_sheet.sprites[PLAIN];
    let after = &styled_sheet.sprites[PLAIN];
    // The outline needs room past the canvas on every side.
    assert!(
        after.width() > canvas.0 && after.height() > canvas.1,
        "{:?} for a canvas of {canvas:?}",
        after.dimensions()
    );
    assert!(bounds_of_color(after, [255, 0, 255]).is_some());
    // The face is where it was, measured from the middle of the canvas: a split sprite has that
    // in the middle of its picture.
    let from_middle = |image: &image::RgbaImage| {
        let (x, y, width, height) = bounds_of_color(image, GREEN).expect("face");
        (
            x as f32 + width as f32 / 2.0 - image.width() as f32 / 2.0,
            y as f32 + height as f32 / 2.0 - image.height() as f32 / 2.0,
            width,
            height,
        )
    };
    let (ax, ay, aw, ah) = from_middle(before);
    let (bx, by, bw, bh) = from_middle(after);
    assert!(
        (ax - bx).abs() <= 1.0 && (ay - by).abs() <= 1.0,
        "{ax},{ay} became {bx},{by}"
    );
    assert!(aw.abs_diff(bw) <= 2 && ah.abs_diff(bh) <= 2);
    // The sprites that are not generated are as they were.
    assert!(same_picture(
        &styled_sheet.sprites[OTHER],
        &plain_sheet.sprites[OTHER]
    ));
}

#[test]
fn the_colors_of_the_template_are_in_the_pack_and_no_colors_leave_the_pack_as_it_was() {
    let studio = Studio::new("generate-template-color");
    let dir = source(&studio, &[Quality::Uhd]);
    let stem = format!("{SHEET}-uhd");
    // The three circles are in the family `round`. The disc is #00A050.
    let with = |template: Value| {
        disc_project(
            &studio,
            &dir,
            json!({ "families": { "round": { "template": template } } }),
        )
    };
    let files_of = |report: &GenerateReport| {
        let out = Path::new(&report.output_dir);
        ["png", "plist"].map(|ending| fs::read(out.join(format!("{stem}.{ending}"))).expect(ending))
    };

    let plain = run(&studio, &request(with(json!({})))).expect("generated");
    let plain_sheet = open_sheet(Path::new(&plain.output_dir), &stem);
    assert!(bounds_of_color(&plain_sheet.sprites[PLAIN], GREEN).is_some());

    // Colors that change nothing give the same sheet, byte for byte, and the same record.
    let neutral = with(json!({ "tint": "#FFFFFF", "hue": 0, "saturation": 0, "brightness": 0 }));
    let same = run(&studio, &request(neutral)).expect("generated");
    assert_eq!(files_of(&same), files_of(&plain));
    assert_eq!(
        provenance_of(&same)["sprites"],
        provenance_of(&plain)["sprites"]
    );
    assert_eq!(
        provenance_of(&plain)["sprites"][PLAIN].get("templateRecolored"),
        None
    );

    // A third of the color wheel: the disc of every circle is purple in the pack, and the
    // sprites that are kept are the source's.
    let project = with(json!({ "hue": 120 }));
    let turned = run(&studio, &request(project.clone())).expect("generated");
    assert_eq!(
        (turned.generated, turned.kept),
        (plain.generated, plain.kept)
    );
    let sheet = open_sheet(Path::new(&turned.output_dir), &stem);
    for name in [INFO, DELETE, PLAIN] {
        let sprite = &sheet.sprites[name];
        assert!(bounds_of_color(sprite, GREEN).is_none(), "{name}");
        assert!(bounds_of_color(sprite, [80, 0, 160]).is_some(), "{name}");
        assert_eq!(
            canvas_in(&sheet, name),
            canvas_in(&plain_sheet, name),
            "{name}"
        );
        // The pack has the color the preview shows, on as many pixels. A sprite is trimmed in
        // its sheet, so the two pictures are not the same size.
        let drawn = studio.draw(&project, name).expect("drawn");
        let purple = |image: &image::RgbaImage| {
            image
                .pixels()
                .filter(|pixel| pixel.0 == [80, 0, 160, 255])
                .count()
        };
        assert!(purple(sprite) > 1000, "{name}");
        assert_eq!(purple(sprite), purple(&drawn.image), "{name}");
        assert_eq!(
            provenance_of(&turned)["sprites"][name]["templateRecolored"],
            json!(true),
            "{name}"
        );
    }
    let (width, height) = sheet.sprites[PLAIN].dimensions();
    assert_eq!(
        sheet.sprites[PLAIN].get_pixel(width / 2, height / 2).0,
        [80, 0, 160, 255]
    );
    let source_sheet = open_sheet(&dir, &stem);
    for name in [LONG, YOUTUBE, OTHER] {
        assert!(
            same_picture(&sheet.sprites[name], &source_sheet.sprites[name]),
            "{name} changed"
        );
        assert_eq!(
            provenance_of(&turned)["sprites"][name].get("templateRecolored"),
            None,
            "{name}"
        );
    }

    // A tint at one button reaches that button only.
    let mut one = with(json!({}));
    one.buttons.insert(
        DELETE.to_string(),
        serde_json::from_value(json!({ "template": { "tint": "#FF8000" } })).expect("layer"),
    );
    let tinted = run(&studio, &request(one)).expect("generated");
    let sheet = open_sheet(Path::new(&tinted.output_dir), &stem);
    assert!(bounds_of_color(&sheet.sprites[DELETE], [0, 80, 0]).is_some());
    assert!(bounds_of_color(&sheet.sprites[DELETE], GREEN).is_none());
    assert!(same_picture(
        &sheet.sprites[INFO],
        &plain_sheet.sprites[INFO]
    ));
    assert!(same_picture(
        &sheet.sprites[PLAIN],
        &plain_sheet.sprites[PLAIN]
    ));
}

#[test]
fn every_quality_of_the_source_is_generated_at_its_own_size() {
    let studio = Studio::new("generate-qualities");
    let dir = source(&studio, &Quality::ALL);
    // A template whose source is not known: one note for each button, not one for each quality.
    let found = studio.asset(
        &png_bytes(&round_button(400, [200, 40, 40])),
        "found.png",
        AssetKind::Template,
        AssetOrigin::Unknown,
    );
    let project = project_of(json!({
        "source": folder_source(&dir),
        "global": { "template": { "shapes": { "circle": found } } }
    }));
    let report = run(&studio, &request(project.clone())).expect("generated");
    assert_eq!(report.sheets.len(), 3);
    assert_eq!(report.generated, 3);
    let out = PathBuf::from(&report.output_dir);
    for quality in Quality::ALL {
        let sheet = open_sheet(&out, &format!("{SHEET}{}", quality.suffix()));
        for name in [INFO, DELETE, PLAIN] {
            assert_eq!(
                canvas_in(&sheet, name),
                catalog().sprite(name).unwrap().sizes.at(quality),
                "{name} at {quality:?}"
            );
        }
    }
    let unknown: Vec<&str> = report
        .notes
        .iter()
        .filter(|note| note.code == NoteCode::UnknownSource)
        .map(|note| note.sprite.as_str())
        .collect();
    assert_eq!(unknown.len(), 3, "{unknown:?}");

    let record = provenance_of(&report);
    assert_eq!(record["qualities"], json!(["sd", "hd", "uhd"]));
    let hashes = record["sprites"][INFO]["outputHash"]
        .as_object()
        .expect("hashes");
    assert_eq!(hashes.len(), 3);
    assert!(hashes.values().all(|hash| hash
        .as_str()
        .is_some_and(|hash| hash.starts_with("sha256:") && hash.len() == 71)));

    // Only the qualities asked for.
    let mut only_hd = request(project);
    only_hd.qualities = vec![Quality::Hd];
    let report = run(&studio, &only_hd).expect("hd");
    assert_eq!(report.sheets.len(), 1);
    assert_eq!(report.sheets[0].quality, Quality::Hd);
    assert!(!Path::new(&report.output_dir)
        .join(format!("{SHEET}-uhd.png"))
        .exists());
}

#[test]
fn a_run_that_would_write_nothing_fails_and_leaves_no_folder() {
    let studio = Studio::new("generate-nothing");
    let dir = source(&studio, &[Quality::Sd]);
    let output = studio.dir.path().join(MENU_MAKER_DIR).join(OUTPUT_DIR);

    // No template for any shape in the sheet.
    let bare = project_of(json!({ "source": folder_source(&dir) }));
    let message = message_of(run(&studio, &request(bare)));
    assert!(message.contains("Nothing would be generated"), "{message}");

    // A source without any of the game's menu sheets.
    let empty = studio.dir.path().join("empty pack");
    fs::create_dir_all(&empty).unwrap();
    let project = disc_project(&studio, &empty, json!({}));
    let message = message_of(run(&studio, &request(project)));
    assert!(
        message.contains("none of the game's menu sheets"),
        "{message}"
    );

    // A source folder that is not there.
    let gone = disc_project(&studio, &studio.dir.path().join("gone"), json!({}));
    assert!(message_of(run(&studio, &request(gone))).contains("does not exist"));

    // The game's own art without a game install or a folder.
    let no_game = project_of(json!({}));
    assert!(run(&studio, &request(no_game)).is_err());

    // Every button fails to draw: the template is gone from the library.
    let disc = studio.template(SQUARE_SVG.as_bytes(), "gone.svg", Shape::Circle);
    let project = project_of(json!({
        "source": folder_source(&dir),
        "global": { "template": { "shapes": { "circle": disc } } }
    }));
    studio.library.remove(&disc).expect("removed");
    let message = message_of(run(&studio, &request(project)));
    assert!(message.contains("nothing was generated"), "{message}");

    assert!(
        !output.exists() || fs::read_dir(&output).unwrap().next().is_none(),
        "a folder was left behind"
    );
}

#[test]
fn a_cancelled_run_stops_and_takes_its_folder_away() {
    let studio = Studio::new("generate-cancel");
    let dir = source(&studio, &[Quality::Sd]);
    let project = disc_project(&studio, &dir, json!({}));
    let cancel = AtomicBool::new(true);
    let env = GenerateEnv {
        game_files_root: studio.dir.path(),
        layout: None,
        fonts: system_fonts(),
        cancel: &cancel,
    };
    let out = studio.dir.path().join("cancelled");
    let mut request = request(project);
    request.output_dir = Some(out.to_string_lossy().to_string());
    let result = generate(&env, &request, &|_| {});
    assert!(matches!(result, Err(AppError::Cancelled)), "{result:?}");
    assert!(!out.exists());
}

/// Runs `request` with `on_sheet` called after each sheet that is finished.
fn run_with(
    studio: &Studio,
    request: &GenerateRequest,
    cancel: &AtomicBool,
    on_sheet: &(dyn Fn() + Sync),
) -> Result<GenerateReport, AppError> {
    let env = GenerateEnv {
        game_files_root: studio.dir.path(),
        layout: None,
        fonts: system_fonts(),
        cancel,
    };
    generate(&env, request, &|_| on_sheet())
}

/// The folder a run that is going on writes its files into.
fn staging_in(out: &Path) -> PathBuf {
    let entries = fs::read_dir(out).expect("the output folder").flatten();
    let hidden = entries
        .map(|entry| entry.path())
        .find(|path| is_staging(path));
    hidden.expect("the run's own folder").join("new")
}

/// Stops a run into `out` once after its first sheet, and once with a file that cannot be
/// written after its sheets. Each time `out` has to be as `before`.
fn stop_and_fail(studio: &Studio, request: &GenerateRequest, out: &Path) {
    let before = snapshot(out);
    let cancel = AtomicBool::new(false);
    let result = run_with(studio, request, &cancel, &|| {
        let half = staging_in(out);
        assert!(!snapshot(&half).is_empty(), "no sheet is written yet");
        cancel.store(true, Ordering::Relaxed);
    });
    assert!(matches!(result, Err(AppError::Cancelled)), "{result:?}");
    assert_eq!(snapshot(out), before, "after a run that was cancelled");

    // A folder with a file in it is where the credits go.
    let go_on = AtomicBool::new(false);
    let result = run_with(studio, request, &go_on, &|| {
        let in_the_way = staging_in(out).join(CREDITS_FILE);
        fs::create_dir_all(&in_the_way).expect("folder");
        fs::write(in_the_way.join("file"), "x").expect("file");
    });
    assert!(matches!(result, Err(AppError::IoError(_))), "{result:?}");
    assert_eq!(snapshot(out), before, "after a run that failed");
    let hidden = fs::read_dir(out).unwrap().flatten();
    assert_eq!(hidden.filter(|entry| is_staging(&entry.path())).count(), 0);
}

#[test]
fn a_run_that_is_stopped_leaves_an_empty_folder_empty() {
    let studio = Studio::new("generate-stop-empty");
    let dir = source(&studio, &Quality::ALL);
    let out = studio.dir.path().join("chosen");
    fs::create_dir_all(&out).unwrap();
    let mut request = request(disc_project(&studio, &dir, json!({})));
    request.output_dir = Some(out.to_string_lossy().to_string());
    stop_and_fail(&studio, &request, &out);
    assert!(fs::read_dir(&out).unwrap().next().is_none());
    // The folder is still one a pack can go into.
    let report = run(&studio, &request).expect("the next run");
    assert_eq!(report.sheets.len(), 3);
    assert!(out.join(CREDITS_FILE).is_file());
}

#[test]
fn a_run_that_is_stopped_leaves_the_earlier_pack_as_it_was() {
    let studio = Studio::new("generate-stop-earlier");
    let dir = source(&studio, &Quality::ALL);
    let out = studio.dir.path().join("chosen");
    let with_color = |color: &str| {
        let mut request = request(disc_project(
            &studio,
            &dir,
            json!({ "families": { "round": { "template": { "tint": color } } } }),
        ));
        request.output_dir = Some(out.to_string_lossy().to_string());
        request
    };
    run(&studio, &with_color("#FFFFFF")).expect("the earlier pack");
    fs::write(out.join("notes.txt"), "mine").unwrap();
    let earlier = snapshot(&out);
    let other = with_color("#FF8000");
    stop_and_fail(&studio, &other, &out);

    // A sheet that cannot be read stops the run too.
    let broken = dir.join(format!("{SHEET}-hd.png"));
    let sheet = fs::read(&broken).unwrap();
    fs::write(&broken, &sheet[..sheet.len() / 2]).unwrap();
    run(&studio, &other).expect_err("a broken sheet");
    assert_eq!(snapshot(&out), earlier);

    // The same run to its end does change the pack.
    fs::write(&broken, &sheet).unwrap();
    run(&studio, &other).expect("generated");
    let now = snapshot(&out);
    assert_eq!(
        now.keys().collect::<Vec<_>>(),
        earlier.keys().collect::<Vec<_>>()
    );
    for quality in Quality::ALL {
        let png = out.join(format!("{SHEET}{}.png", quality.suffix()));
        assert_ne!(now[&png], earlier[&png]);
    }
    assert_eq!(now[&out.join("notes.txt")], b"mine");
}

/// The files of a pack by their path in it.
fn files_in(out: &Path) -> Vec<String> {
    snapshot(out)
        .keys()
        .map(|path| {
            let inner = path.strip_prefix(out).expect("inside");
            inner.to_string_lossy().replace('\\', "/")
        })
        .collect()
}

#[test]
fn a_new_pack_leaves_nothing_of_the_earlier_one_and_everything_else() {
    let studio = Studio::new("generate-replace");
    let dir = source(&studio, &[Quality::Uhd, Quality::Hd]);
    let mods = geode_source(&studio);
    let out = studio.dir.path().join("chosen");
    let mut with_mods = request(disc_project(
        &studio,
        &dir,
        json!({ "geode": { "enabled": true, "dir": mods.to_string_lossy() } }),
    ));
    with_mods.output_dir = Some(out.to_string_lossy().to_string());
    let report = run(&studio, &with_mods).expect("with the mods");
    let all = [
        "CREDITS.txt",
        "GJ_GameSheet03-hd.plist",
        "GJ_GameSheet03-hd.png",
        "GJ_GameSheet03-uhd.plist",
        "GJ_GameSheet03-uhd.png",
        "geode.loader/BlankSheet-uhd.plist",
        "geode.loader/BlankSheet-uhd.png",
        "menu-maker-provenance.json",
    ];
    assert_eq!(files_in(&out), all);
    // The record lists every other file, with the hash of what is in it.
    let listed = provenance_of(&report)["files"].clone();
    let expected: serde_json::Map<String, Value> = all[..7]
        .iter()
        .map(|file| {
            let bytes = fs::read(out.join(file)).unwrap();
            let hash = super::sha256_hex(&bytes);
            (file.to_string(), json!(format!("sha256:{hash}")))
        })
        .collect();
    assert_eq!(listed, Value::Object(expected));

    // Without the mods and the HD sheets, neither is in the folder any more.
    let mut smaller = with_mods.clone();
    smaller.project.geode.enabled = false;
    smaller.qualities = vec![Quality::Uhd];
    run(&studio, &smaller).expect("only UHD");
    assert_eq!(
        files_in(&out),
        [
            "CREDITS.txt",
            "GJ_GameSheet03-uhd.plist",
            "GJ_GameSheet03-uhd.png",
            "menu-maker-provenance.json",
        ]
    );
    assert!(
        !out.join("geode.loader").exists(),
        "an empty folder is left"
    );

    // What the user put into the folder stays, and the mod's folder with it.
    run(&studio, &with_mods).expect("with the mods again");
    fs::write(out.join("pack.json"), "mine").unwrap();
    fs::write(out.join("geode.loader").join("mine.png"), "mine too").unwrap();
    run(&studio, &smaller).expect("only UHD again");
    assert_eq!(
        files_in(&out),
        [
            "CREDITS.txt",
            "GJ_GameSheet03-uhd.plist",
            "GJ_GameSheet03-uhd.png",
            "geode.loader/mine.png",
            "menu-maker-provenance.json",
            "pack.json",
        ]
    );
    assert_eq!(fs::read(out.join("pack.json")).unwrap(), b"mine");
    assert_eq!(
        fs::read(out.join("geode.loader").join("mine.png")).unwrap(),
        b"mine too"
    );
}

#[test]
fn a_file_of_the_users_is_never_replaced_by_a_new_pack() {
    let studio = Studio::new("generate-changed");
    let dir = source(&studio, &[Quality::Uhd, Quality::Hd]);
    let out = studio.dir.path().join("chosen");
    let mut only_uhd = request(disc_project(&studio, &dir, json!({})));
    only_uhd.output_dir = Some(out.to_string_lossy().to_string());
    let mut both = only_uhd.clone();
    only_uhd.qualities = vec![Quality::Uhd];
    both.qualities = Vec::new();
    run(&studio, &only_uhd).expect("only UHD");

    // An HD sheet of their own, where the next run writes one.
    let theirs = out.join(format!("{SHEET}-hd.png"));
    fs::write(&theirs, "mine").unwrap();
    let before = snapshot(&out);
    let message = message_of(run(&studio, &both));
    assert!(message.contains("were added or changed"), "{message}");
    assert_eq!(snapshot(&out), before);
    // A run that does not write there goes through.
    run(&studio, &only_uhd).expect("only UHD again");
    assert_eq!(fs::read(&theirs).unwrap(), b"mine");
    fs::remove_file(&theirs).unwrap();

    // A sheet of the pack they painted on.
    let painted = out.join(format!("{SHEET}-uhd.png"));
    let mut bytes = fs::read(&painted).unwrap();
    bytes.push(0);
    fs::write(&painted, &bytes).unwrap();
    let before = snapshot(&out);
    let message = message_of(run(&studio, &only_uhd));
    assert!(message.contains("were added or changed"), "{message}");
    assert_eq!(snapshot(&out), before);

    // One that is changed while the sheets are drawn.
    fs::write(&painted, &bytes[..bytes.len() - 1]).unwrap();
    let go_on = AtomicBool::new(false);
    let result = run_with(&studio, &only_uhd, &go_on, &|| {
        fs::write(&painted, &bytes).expect("changed");
    });
    let message = message_of(result);
    assert!(message.contains("were added or changed"), "{message}");
    assert_eq!(snapshot(&out), before);
}

#[test]
fn an_earlier_pack_in_the_folder_of_an_interrupted_run_is_kept() {
    let studio = Studio::new("generate-recovery");
    let dir = source(&studio, &[Quality::Uhd, Quality::Hd]);
    let out = studio.dir.path().join("chosen");
    let mut request = request(disc_project(&studio, &dir, json!({})));
    request.output_dir = Some(out.to_string_lossy().to_string());
    run(&studio, &request).expect("the earlier pack");

    // A swap that stopped, or could not be undone: one sheet is in the hidden folder, and the
    // provenance file is in its place.
    let sheet = format!("{SHEET}-hd.png");
    let hidden = out.join(".tm2-menu-maker-1-0.partial");
    fs::create_dir_all(hidden.join("new")).unwrap();
    fs::create_dir_all(hidden.join("replaced")).unwrap();
    fs::write(hidden.join("lock"), "").unwrap();
    let kept = hidden.join("replaced").join(&sheet);
    fs::rename(out.join(&sheet), &kept).unwrap();
    let before = snapshot(&out);
    let message = message_of(run(&studio, &request));
    assert!(message.contains("files of your earlier pack"), "{message}");
    let named = hidden.join("replaced").to_string_lossy().to_string();
    assert!(message.contains(&named), "{message}");
    assert_eq!(snapshot(&out), before);

    // Put back by hand, it is the earlier pack again, and the next run replaces it.
    fs::rename(&kept, out.join(&sheet)).unwrap();
    run(&studio, &request).expect("the next run");
    assert!(!hidden.exists());
    assert!(out.join(&sheet).is_file());
}

#[cfg(unix)]
#[test]
fn a_folder_that_becomes_a_link_while_the_sheets_are_drawn_is_not_followed() {
    let studio = Studio::new("generate-late-link");
    let dir = source(&studio, &[Quality::Uhd]);
    let mods = geode_source(&studio);
    let out = studio.dir.path().join("chosen");
    let theirs = studio.dir.path().join("theirs");
    let mut request = request(disc_project(
        &studio,
        &dir,
        json!({ "geode": { "enabled": true, "dir": mods.to_string_lossy() } }),
    ));
    request.output_dir = Some(out.to_string_lossy().to_string());

    let mut without_mods = request.clone();
    without_mods.project.geode.enabled = false;

    // Once where the earlier pack has no such folder, and once with its own folder moved away and
    // put behind the link, so that every file in it is as it was written.
    for moved in [false, true] {
        let folder = out.join("geode.loader");
        if moved {
            fs::remove_file(&folder).unwrap();
            fs::remove_dir_all(&theirs).unwrap();
            run(&studio, &request).expect("with the mods");
        } else {
            run(&studio, &without_mods).expect("without the mods");
            fs::create_dir_all(&theirs).unwrap();
            fs::write(theirs.join("mine.png"), "mine").unwrap();
        }
        let before: Vec<Vec<u8>> = [&out, &theirs]
            .into_iter()
            .filter(|dir| dir.exists())
            .flat_map(|dir| snapshot(dir).into_values())
            .collect();
        let once = std::sync::Once::new();
        let go_on = AtomicBool::new(false);
        let result = run_with(&studio, &request, &go_on, &|| {
            once.call_once(|| {
                if moved {
                    fs::rename(&folder, &theirs).expect("moved away");
                }
                std::os::unix::fs::symlink(&theirs, &folder).expect("link");
            });
        });
        let message = message_of(result);
        assert!(message.contains("a link is in the way"), "{message}");
        assert!(folder.is_symlink());
        let theirs_now = if moved {
            vec!["BlankSheet-uhd.plist", "BlankSheet-uhd.png"]
        } else {
            vec!["mine.png"]
        };
        assert_eq!(files_in(&theirs), theirs_now);
        // Every file is as it was, in one of the two folders.
        fs::remove_file(&folder).unwrap();
        let mut now: Vec<Vec<u8>> = [&out, &theirs]
            .into_iter()
            .flat_map(|dir| snapshot(dir).into_values())
            .collect();
        let mut before = before;
        before.sort();
        now.sort();
        assert!(now == before, "a file is gone, new or changed");
        std::os::unix::fs::symlink(&theirs, &folder).unwrap();
    }
}

#[test]
fn a_sheet_with_too_many_drawn_pixels_stops_the_run_and_says_why() {
    let studio = Studio::new("generate-too-large");
    let dir = source(&studio, &[Quality::Uhd]);
    let out = studio.dir.path().join("chosen");
    let mut request = request(disc_project(&studio, &dir, json!({})));
    request.output_dir = Some(out.to_string_lossy().to_string());
    let cancel = AtomicBool::new(false);
    let env = GenerateEnv {
        game_files_root: studio.dir.path(),
        layout: None,
        fonts: system_fonts(),
        cancel: &cancel,
    };
    let message = message_of(generate_within(&env, &request, &|_| {}, 1));
    assert!(message.contains(STYLE_TOO_LARGE_MESSAGE), "{message}");
    assert!(!message.contains("Cancelled"), "{message}");
    assert!(!out.exists());
}

#[test]
fn progress_counts_the_sheets() {
    let studio = Studio::new("generate-progress");
    let dir = source(&studio, &Quality::ALL);
    let project = disc_project(&studio, &dir, json!({}));
    let cancel = AtomicBool::new(false);
    let env = GenerateEnv {
        game_files_root: studio.dir.path(),
        layout: None,
        fonts: system_fonts(),
        cancel: &cancel,
    };
    let seen = std::sync::Mutex::new(Vec::new());
    generate(&env, &request(project), &|progress| {
        seen.lock().unwrap().push(progress);
    })
    .expect("generated");
    let mut seen = seen.into_inner().unwrap();
    seen.sort_by_key(|progress| progress.sheets_done);
    assert_eq!(
        seen.iter()
            .map(|progress| (progress.sheets_done, progress.sheets_total))
            .collect::<Vec<_>>(),
        [(1, 3), (2, 3), (3, 3)]
    );
}

#[test]
fn the_credits_and_the_record_say_what_every_sprite_is_made_of() {
    let studio = Studio::new("generate-credits");
    let dir = source(&studio, &[Quality::Uhd]);
    let found = studio.asset(
        SQUARE_SVG.as_bytes(),
        "found symbol.svg",
        AssetKind::Symbol,
        AssetOrigin::Unknown,
    );
    let game_symbol = super::symbols::symbol_library()
        .manifest
        .symbols
        .iter()
        .find(|symbol| symbol.set == "game-icons")
        .expect("a game-icons symbol")
        .clone();
    let font = system_fonts().default_family().expect("a font").to_string();
    let project = disc_project(
        &studio,
        &dir,
        json!({
            "buttons": {
                DELETE: { "symbol": { "ref": game_symbol.id } },
                PLAIN: { "mode": "compose", "symbol": { "ref": format!("user:{found}") }, "label": { "text": "Go" } },
                YOUTUBE: { "mode": "symbolOnly", "symbol": { "ref": "lucide:heart" } }
            }
        }),
    );
    let report = run(&studio, &request(project.clone())).expect("generated");
    assert_eq!(report.generated, 4);
    let credits = credits_of(&report);
    let record = provenance_of(&report);

    // Phosphor (the preset symbol of the info button), under its own license, with its text.
    assert!(credits.contains("Phosphor Icons"), "{credits}");
    assert!(credits.contains("License: MIT License"));
    assert!(credits.contains("Permission is hereby granted, free of charge"));
    assert!(credits.contains("Changes: the symbols were resized, recolored"));
    // game-icons.net: the symbol's own author, the license with its link, what was changed, and
    // the license's text.
    let short_name = game_symbol.name.rsplit('/').next().unwrap();
    assert!(
        credits.contains(&format!("\"{short_name}\" by {}", game_symbol.author)),
        "{credits}"
    );
    assert!(credits.contains(
        "License: Creative Commons Attribution 3.0 Unported (CC BY 3.0) - https://creativecommons.org/licenses/by/3.0/"
    ));
    assert!(credits.contains("the square background of each symbol was removed"));
    assert!(credits.contains("Source: https://github.com/game-icons/icons"));
    assert!(
        credits.contains("Icons provided under the Creative Commons 3.0 BY"),
        "the set's own license file"
    );
    // Lucide, with the ISC text.
    assert!(credits.contains("Lucide"));
    assert!(credits.contains("ISC License"));
    // A set that is not used is not credited.
    assert!(!credits.contains("Tabler"));
    assert!(!credits.contains("Font Awesome"));
    // The user's art, with what they said about it.
    assert!(credits.contains("\"disc\" (template): the pack author's own work"));
    assert!(credits.contains("\"found symbol\" (symbol): SOURCE NOT KNOWN"));
    assert!(credits.contains("Labels are set in: "));
    assert!(credits.contains(&font), "{credits}");
    assert!(credits.contains("2 sprites in the sheets of this pack were not generated"));
    assert!(credits.contains("trademarks of their owners"));
    assert!(credits.contains("The source of some art in this pack is not known"));

    assert_eq!(record["schema"], 1);
    assert_eq!(
        record["generator"],
        format!("Texture Manager 2 {}", env!("CARGO_PKG_VERSION"))
    );
    assert_eq!(record["project"]["id"], project.id.as_str());
    assert_eq!(record["source"], "folder");
    assert_eq!(record["catalogVersion"], catalog().catalog_version.as_str());
    assert_eq!(
        (record["generated"].as_u64(), record["kept"].as_u64()),
        (Some(4), Some(2))
    );
    let sets: Vec<&str> = record["symbolSets"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(sets, ["game-icons", "lucide", "phosphor"]);
    assert_eq!(record["symbolSets"]["game-icons"]["license"], "CC-BY-3.0");
    assert_eq!(
        record["symbolSets"]["game-icons"]["licenseUrl"],
        "https://creativecommons.org/licenses/by/3.0/"
    );
    assert_eq!(record["symbolSets"]["game-icons"]["modified"], true);

    let info = &record["sprites"][INFO];
    assert_eq!(info["sheet"], SHEET);
    assert_eq!(info["kind"], "round.symbol");
    assert_eq!(info["mode"], "compose");
    assert_eq!(info["symbol"]["set"], "phosphor");
    assert_eq!(info["symbol"]["fromPreset"], true);
    assert_eq!(info["symbol"]["license"], "MIT");
    assert!(info["symbol"]["source"]
        .as_str()
        .is_some_and(|url| url.starts_with("https://")));
    assert!(info["template"]["asset"].is_string());
    assert!(info.get("label").is_none());

    let delete = &record["sprites"][DELETE];
    assert_eq!(delete["symbol"]["id"], game_symbol.id.as_str());
    assert_eq!(delete["symbol"]["fromPreset"], false);
    assert_eq!(delete["symbol"]["author"], game_symbol.author.as_str());
    assert_eq!(delete["symbol"]["license"], "CC-BY-3.0");
    assert_eq!(delete["symbol"]["sha256"], game_symbol.sha256.as_str());

    let plain = &record["sprites"][PLAIN];
    assert_eq!(plain["symbol"]["asset"], found.as_str());
    assert_eq!(plain["label"]["text"], "Go");
    assert_eq!(plain["label"]["font"], font.as_str());
    assert_eq!(record["assets"][&found]["origin"], "unknown");
    assert_eq!(record["assets"][&found]["kind"], "symbol");

    assert_eq!(record["sprites"][YOUTUBE]["symbol"]["id"], "lucide:heart");
    let codes: Vec<&str> = record["notes"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|note| note["code"].as_str())
        .collect();
    assert!(
        codes.contains(&"unknownSource") && codes.contains(&"trademark"),
        "{codes:?}"
    );
    // A kept sprite has no record.
    assert!(record["sprites"].get(LONG).is_none());
    assert!(record["sprites"].get(OTHER).is_none());

    // A pack is shared in public: no folder of this machine is in either file.
    let root = studio.dir.path().to_string_lossy().to_string();
    let home = std::env::temp_dir().to_string_lossy().to_string();
    for text in [&credits, &record.to_string()] {
        assert!(!text.contains(&root) && !text.contains(&home));
        assert!(!text.contains("my pack"));
    }
}

/// What the notes are about, without their words.
fn causes(notes: &[Note]) -> Vec<(NoteCode, String, Option<String>)> {
    notes
        .iter()
        .map(|note| (note.code, note.sprite.clone(), note.subject.clone()))
        .collect()
}

/// A template in a green disc, with a gray picture for the state `off` and a yellow one for HD,
/// whose sources are not known. Gives the three library ids.
fn template_with_pictures(studio: &Studio) -> [String; 3] {
    let found = |color: [u8; 3], name: &str| {
        let picture = png_bytes(&round_button(400, color));
        studio.asset(&picture, name, AssetKind::Template, AssetOrigin::Unknown)
    };
    let off = found(GRAY, "found off.png");
    let hd = found(YELLOW, "found hd.png");
    let mut manifest = TemplateManifest::whole(Shape::Circle);
    manifest.variants.insert(ButtonState::Off, off.clone());
    manifest.qualities.insert(Quality::Hd, hd.clone());
    let id = studio.template_with(DISC_SVG.as_bytes(), "disc.svg", manifest);
    [id, off, hd]
}

const GRAY: [u8; 3] = [128, 128, 128];
const YELLOW: [u8; 3] = [230, 220, 20];

#[test]
fn the_pictures_a_template_has_for_a_state_or_a_quality_are_credited() {
    let studio = Studio::new("generate-template-pictures");
    let dir = source(&studio, &[Quality::Uhd, Quality::Hd]);
    let [id, off, hd] = template_with_pictures(&studio);
    let project = project_of(json!({
        "source": folder_source(&dir),
        "global": { "template": { "shapes": { "circle": id } }, "symbol": { "ref": { "none": true } } },
        "buttons": { DELETE: { "template": { "variant": "off" } } }
    }));
    let report = run(&studio, &request(project.clone())).expect("generated");

    // The pack has both pictures in it.
    let out = Path::new(&report.output_dir);
    let uhd_sheet = open_sheet(out, &format!("{SHEET}-uhd"));
    let hd_sheet = open_sheet(out, &format!("{SHEET}-hd"));
    assert!(bounds_of_color(&uhd_sheet.sprites[DELETE], GRAY).is_some());
    assert!(bounds_of_color(&uhd_sheet.sprites[INFO], GREEN).is_some());
    assert!(bounds_of_color(&hd_sheet.sprites[INFO], YELLOW).is_some());

    // The notes name each on the buttons it is on.
    let unknown: Vec<(&str, &str)> = report
        .notes
        .iter()
        .filter(|note| note.code == NoteCode::UnknownSource)
        .map(|note| (note.sprite.as_str(), note.subject.as_deref().unwrap_or("")))
        .collect();
    let mut expected = vec![(DELETE, off.as_str()), (INFO, &hd), (PLAIN, &hd)];
    expected.sort();
    assert_eq!(unknown, expected);

    // The credits and the record do too, beside the template itself.
    let credits = credits_of(&report);
    assert!(credits.contains("\"found off\" (template): SOURCE NOT KNOWN"));
    assert!(credits.contains("\"found hd\" (template): SOURCE NOT KNOWN"));
    assert!(credits.contains("\"disc\" (template): the pack author's own work"));
    assert!(credits.contains("The source of some art in this pack is not known"));
    let record = provenance_of(&report);
    for (name, picture) in [(DELETE, &off), (INFO, &hd), (PLAIN, &hd)] {
        assert_eq!(
            record["sprites"][name]["template"],
            json!({ "asset": id, "pictures": [picture] }),
            "{name}"
        );
    }
    for picture in [&off, &hd] {
        assert_eq!(record["assets"][picture]["origin"], "unknown");
    }

    // The credits that are shown before a run say the same.
    let preview = preview_credits(&studio, &project).expect("a preview");
    assert_eq!(undated(&preview.text), undated(&credits));
    assert_eq!(causes(&preview.notes), causes(&report.notes));
    assert_eq!(
        (preview.generated, preview.kept),
        (report.generated, report.kept)
    );

    // A pack without HD sheets does not have the HD picture, and does not credit it.
    let mut only_uhd = request(project);
    only_uhd.qualities = vec![Quality::Uhd];
    let report = run(&studio, &only_uhd).expect("generated");
    assert!(!credits_of(&report).contains("found hd"));
    let record = provenance_of(&report);
    assert_eq!(record["sprites"][INFO]["template"], json!({ "asset": id }));
    assert!(record["assets"].get(&hd).is_none());
}

#[test]
fn a_picture_of_a_template_that_is_gone_is_told() {
    let studio = Studio::new("generate-template-picture-gone");
    let dir = source(&studio, &[Quality::Uhd, Quality::Hd]);
    let [id, off, hd] = template_with_pictures(&studio);
    let project = project_of(json!({
        "source": folder_source(&dir),
        "global": { "template": { "shapes": { "circle": id } }, "symbol": { "ref": { "none": true } } },
        "buttons": { DELETE: { "template": { "variant": "off" } } }
    }));
    studio.library.remove(&off).expect("removed");
    studio.library.remove(&hd).expect("removed");
    let report = run(&studio, &request(project.clone())).expect("generated");
    // The template's own picture is on every button, and a note on each says so.
    let out = Path::new(&report.output_dir);
    for stem in [format!("{SHEET}-uhd"), format!("{SHEET}-hd")] {
        let sheet = open_sheet(out, &stem);
        for name in [INFO, DELETE, PLAIN] {
            let sprite = &sheet.sprites[name];
            assert!(bounds_of_color(sprite, GREEN).is_some(), "{name}");
        }
    }
    let mut expected: Vec<_> = [INFO, DELETE, PLAIN]
        .map(|name| {
            (
                NoteCode::TemplatePictureMissing,
                name.to_string(),
                Some(id.clone()),
            )
        })
        .to_vec();
    expected.sort();
    assert_eq!(causes(&report.notes), expected);
    assert!(report.notes.iter().all(|note| {
        note.level == NoteLevel::Warning && note.message.contains("no longer in the library")
    }));
    let record = provenance_of(&report);
    assert_eq!(
        record["sprites"][DELETE]["template"],
        json!({ "asset": id })
    );
    let preview = preview_credits(&studio, &project).expect("a preview");
    assert_eq!(causes(&preview.notes), expected);
}

#[test]
fn the_credits_preview_has_a_button_that_only_a_lower_quality_can_draw() {
    let studio = Studio::new("generate-preview-lower");
    let dir = source(&studio, &[Quality::Uhd, Quality::Sd]);
    // A button of 1% of its picture, in a color that is almost clear: too large at UHD only.
    let mut art = image::RgbaImage::from_pixel(1000, 1000, image::Rgba([0, 0, 0, 9]));
    let button = image::RgbaImage::from_pixel(20, 20, image::Rgba([200, 40, 40, 255]));
    image::imageops::replace(&mut art, &button, 490, 490);
    let id = studio.suggested_template(&png_bytes(&art), "small.png");
    let project = project_of(json!({
        "source": folder_source(&dir),
        "buttons": { PLAIN: { "template": { "id": id }, "symbol": { "ref": { "none": true } } } }
    }));
    let report = run(&studio, &request(project.clone())).expect("generated");
    assert_eq!((report.generated, report.kept), (1, 5));
    assert_eq!(report.sheets.len(), 1);
    assert_eq!(report.sheets[0].quality, Quality::Sd);
    let preview = preview_credits(&studio, &project).expect("a preview");
    assert_eq!((preview.generated, preview.kept), (1, 5));
    assert_eq!(undated(&preview.text), undated(&credits_of(&report)));
    assert_eq!(causes(&preview.notes), causes(&report.notes));
    let codes: Vec<NoteCode> = report.notes.iter().map(|note| note.code).collect();
    assert!(codes.contains(&NoteCode::TemplateTooLarge), "{codes:?}");
}

/// A folder with a sheet named and laid out as Geode's blank bases are: frames named
/// `geode.loader/…`.
fn geode_source(studio: &Studio) -> PathBuf {
    let dir = studio.dir.path().join("mods");
    let frames = [
        SheetFrame::new("geode.loader/baseCircle_Medium_Green.png", (98, 100), 2, 20),
        SheetFrame::new("geode.loader/baseCircle_Big_Pink.png", (120, 124), 3, 40),
        SheetFrame::new("geode.loader/baseTab_Normal_Selected.png", (200, 60), 2, 60),
        SheetFrame::new(
            "geode.loader/baseTab_Normal_Unselected.png",
            (200, 60),
            2,
            80,
        ),
        SheetFrame::new("geode.loader/logo.png", (64, 64), 0, 100),
    ];
    write_sheet(&dir.join("geode.loader"), "BlankSheet-uhd", &frames);
    dir
}

#[test]
fn the_buttons_of_geode_go_through_the_same_layers_into_the_mods_folder() {
    let studio = Studio::new("generate-geode");
    let dir = source(&studio, &[Quality::Uhd]);
    let mods = geode_source(&studio);
    let before = snapshot(&mods);
    const CIRCLE: &str = "geode.loader/baseCircle_Medium_Green.png";
    const BIG: &str = "geode.loader/baseCircle_Big_Pink.png";
    const TAB_ON: &str = "geode.loader/baseTab_Normal_Selected.png";
    const TAB_OFF: &str = "geode.loader/baseTab_Normal_Unselected.png";
    const LOGO: &str = "geode.loader/logo.png";
    let tab = studio.template(SQUARE_SVG.as_bytes(), "tab.svg", Shape::Tab);
    let project = disc_project(
        &studio,
        &dir,
        json!({
            "geode": { "enabled": true, "dir": mods.to_string_lossy() },
            "kinds": { "geode.tab": { "template": { "id": tab }, "states": {
                "off": { "menuFx": { "template": { "blending": { "opacity": 50 } } } }
            } } },
            "buttons": {
                BIG: { "mode": "compose", "symbol": { "ref": "lucide:heart" }, "tint": "#ff0000" }
            }
        }),
    );
    let report = run(&studio, &request(project)).expect("generated");
    assert_eq!(snapshot(&mods), before, "the mod's folder changed");

    let out = PathBuf::from(&report.output_dir);
    let sheets: Vec<&str> = report
        .sheets
        .iter()
        .map(|sheet| sheet.sheet.as_str())
        .collect();
    assert_eq!(
        sheets,
        ["GJ_GameSheet03-uhd", "geode.loader/BlankSheet-uhd"]
    );
    assert_eq!((report.sheets[1].generated, report.sheets[1].kept), (4, 1));
    let source_sheet = open_sheet(&mods.join("geode.loader"), "BlankSheet-uhd");
    let made = open_sheet(&out.join("geode.loader"), "BlankSheet-uhd");

    // A blank base is the template alone, on the canvas the mod's sheet gives it.
    assert_eq!(canvas_in(&made, CIRCLE), (98, 100));
    assert!(bounds_of_color(&made.sprites[CIRCLE], GREEN).is_some());
    assert!(bounds_of_color(&made.sprites[CIRCLE], [255, 0, 0]).is_none());
    // One button of the mod with a symbol of its own.
    assert_eq!(canvas_in(&made, BIG), (120, 124));
    assert!(bounds_of_color(&made.sprites[BIG], [255, 0, 0]).is_some());
    // The kind's template, and the settings of a state.
    let blue = [0x20, 0x40, 0xc0];
    assert!(bounds_of_color(&made.sprites[TAB_ON], blue).is_some());
    let solid = |name: &str| made.sprites[name].pixels().map(|pixel| pixel[3]).max();
    assert_eq!(solid(TAB_ON), Some(255));
    assert!(solid(TAB_OFF).is_some_and(|alpha| (120..=135).contains(&alpha)));
    // Any other sprite of a mod is kept.
    assert!(same_picture(
        &made.sprites[LOGO],
        &source_sheet.sprites[LOGO]
    ));

    let record = provenance_of(&report);
    assert_eq!(record["sprites"][BIG]["sheet"], "geode.loader/BlankSheet");
    assert_eq!(record["sprites"][BIG]["kind"], "geode.circle");
    assert_eq!(record["sprites"][BIG]["symbol"]["id"], "lucide:heart");
    assert_eq!(record["sprites"][CIRCLE]["mode"], "baseOnly");

    // The mods' folder is as protected as the source.
    let mut inside = request(disc_project(
        &studio,
        &dir,
        json!({ "geode": { "enabled": true, "dir": mods.to_string_lossy() } }),
    ));
    inside.output_dir = Some(mods.join("out").to_string_lossy().to_string());
    assert!(message_of(run(&studio, &inside)).contains("cannot be written into"));
}

#[test]
fn a_pack_that_has_only_geode_sheets_is_generated_from_those() {
    let studio = Studio::new("generate-geode-only");
    let empty = studio.dir.path().join("no menu sheets");
    fs::create_dir_all(&empty).unwrap();
    let mods = geode_source(&studio);
    let project = disc_project(
        &studio,
        &empty,
        json!({ "geode": { "enabled": true, "dir": mods.to_string_lossy() } }),
    );
    let report = run(&studio, &request(project.clone())).expect("generated");
    assert_eq!(report.sheets.len(), 1);
    assert_eq!(report.generated, 2);

    // Switched off, the mods are not looked at.
    let mut off = project;
    off.geode.enabled = false;
    assert!(message_of(run(&studio, &request(off))).contains("none of the game's menu sheets"));
}

#[test]
fn the_credits_can_be_read_before_the_pack_is_generated() {
    let studio = Studio::new("generate-credits-preview");
    let dir = source(&studio, &[Quality::Uhd, Quality::Hd]);
    let mods = geode_source(&studio);
    let found = studio.asset(
        SQUARE_SVG.as_bytes(),
        "found symbol.svg",
        AssetKind::Symbol,
        AssetOrigin::Unknown,
    );
    let project = disc_project(
        &studio,
        &dir,
        json!({
            "geode": { "enabled": true, "dir": mods.to_string_lossy() },
            "buttons": {
                DELETE: { "symbol": { "ref": "lucide:heart" } },
                PLAIN: { "mode": "compose", "symbol": { "ref": format!("user:{found}") }, "label": { "text": "Go" } },
                YOUTUBE: { "mode": "symbolOnly", "symbol": { "ref": "lucide:heart" } },
                INFO: { "symbol": { "ref": "phosphor:not-a-symbol" } }
            }
        }),
    );

    // Reading the credits writes nothing: not to the source, not a folder for a pack.
    let before = snapshot(studio.dir.path());
    let preview = preview_credits(&studio, &project).expect("a preview");
    assert_eq!(before, snapshot(studio.dir.path()));
    assert!(!studio
        .dir
        .path()
        .join(MENU_MAKER_DIR)
        .join(OUTPUT_DIR)
        .exists());

    // The same words, counts and notes the run then gives.
    let report = run(&studio, &request(project.clone())).expect("generated");
    assert_eq!(undated(&preview.text), undated(&credits_of(&report)));
    assert_eq!(preview.generated, report.generated);
    assert_eq!(preview.kept, report.kept);
    assert_eq!(causes(&preview.notes), causes(&report.notes));
    let codes: Vec<NoteCode> = preview.notes.iter().map(|note| note.code).collect();
    assert!(codes.contains(&NoteCode::UnknownSource), "{codes:?}");
    assert!(codes.contains(&NoteCode::Trademark), "{codes:?}");
    assert!(codes.contains(&NoteCode::MissingSymbol), "{codes:?}");
    assert!(preview.text.contains("SOURCE NOT KNOWN"));
}

#[test]
fn credits_of_a_project_that_generates_nothing_say_so() {
    let studio = Studio::new("generate-credits-preview-empty");
    let dir = source(&studio, &[Quality::Uhd]);
    // No template: every button is kept.
    let project = project_of(json!({ "source": folder_source(&dir) }));
    let preview = preview_credits(&studio, &project).expect("a preview");
    assert_eq!((preview.generated, preview.kept), (0, 0));
    assert!(preview.notes.is_empty());
    assert!(
        preview.text.contains("0 sprites were generated"),
        "{}",
        preview.text
    );

    // A source without any of the game's sheets cannot be previewed, as it cannot be generated.
    let empty = studio.dir.path().join("empty pack");
    fs::create_dir_all(&empty).expect("folder");
    let project = project_of(json!({ "source": folder_source(&empty) }));
    let message = preview_credits(&studio, &project)
        .expect_err("refused")
        .to_string();
    assert!(
        message.contains("none of the game's menu sheets"),
        "{message}"
    );
}

/// The folder an environment variable names, when it is set and there.
fn folder_from(variable: &str) -> Option<PathBuf> {
    let dir = PathBuf::from(std::env::var_os(variable)?);
    dir.is_dir().then_some(dir)
}

/// Templates made in code for every shape the catalog draws on.
pub(super) fn all_shape_templates(studio: &Studio) -> Value {
    let disc = studio.template(DISC_SVG.as_bytes(), "disc.svg", Shape::Circle);
    let square = |name: &str, shape: Shape| studio.template(SQUARE_SVG.as_bytes(), name, shape);
    json!({ "shapes": {
        "circle": disc,
        "roundedSquare": square("square.svg", Shape::RoundedSquare),
        "card": square("card.svg", Shape::Card),
        "cross": square("cross.svg", Shape::Cross),
        "long": square("long.svg", Shape::Long),
        "tab": square("tab.svg", Shape::Tab)
    } })
}

/// The whole menu from the game's own sheets. `TM2_VANILLA_RESOURCES_DIR` names the game's
/// `Resources` folder, which is only read.
#[test]
fn the_games_own_sheets_generate_every_button_of_the_catalog_that_is_on() {
    let Some(resources) = folder_from("TM2_VANILLA_RESOURCES_DIR") else {
        return;
    };
    let studio = Studio::new("generate-vanilla");
    let project = project_of(json!({
        "source": { "kind": "gameInstall", "resourcesDir": resources.to_string_lossy() },
        "global": { "template": all_shape_templates(&studio) }
    }));
    let expected: Vec<String> = super::resolver::resolve_catalog(&project)
        .into_iter()
        .filter(|button| button.generates())
        .map(|button| button.button.name)
        .collect();
    let mut request = request(project);
    request.qualities = vec![Quality::Uhd];
    let report = run(&studio, &request).expect("generated");
    println!(
        "[vanilla] {} generated, {} kept, {} sheets, {} notes, {} ms",
        report.generated,
        report.kept,
        report.sheets.len(),
        report.notes.len(),
        report.elapsed_ms
    );
    let mut by_code = std::collections::BTreeMap::new();
    for note in &report.notes {
        *by_code
            .entry(format!("{:?} {:?}", note.level, note.code))
            .or_insert(0usize) += 1;
    }
    println!("[vanilla] notes: {by_code:?}");
    let record = provenance_of(&report);
    let made = record["sprites"].as_object().expect("sprites");
    let missing: Vec<&String> = expected
        .iter()
        .filter(|name| !made.contains_key(*name))
        .collect();
    assert!(missing.is_empty(), "not generated: {missing:?}");
    assert_eq!(report.generated, expected.len());
    // Nothing that is off in this version is generated.
    for name in made.keys() {
        let kind = catalog().kind_of(catalog().sprite(name).unwrap());
        assert!(kind.enabled_in_v1, "{name}");
    }

    // One sheet in full: every generated sprite on the game's canvas, every other sprite as it
    // is in the game.
    let stem = "GJ_GameSheet04-uhd";
    let theirs = open_sheet(&resources, stem);
    let ours = open_sheet(Path::new(&report.output_dir), stem);
    assert_eq!(ours.sprites.len(), theirs.sprites.len());
    let (mut generated, mut kept) = (0, 0);
    for (name, sprite) in &theirs.sprites {
        if made.contains_key(name) {
            generated += 1;
            assert_eq!(
                canvas_in(&ours, name),
                catalog().sprite(name).unwrap().sizes.at(Quality::Uhd),
                "{name}"
            );
        } else {
            kept += 1;
            assert_eq!(canvas_in(&ours, name), canvas_in(&theirs, name), "{name}");
            assert!(same_picture(&ours.sprites[name], sprite), "{name} changed");
        }
    }
    assert!(
        generated > 50 && kept > 0,
        "{generated} generated, {kept} kept"
    );
}

/// Geode's own sheets from a pack. `TM2_GEODE_SHEETS_DIR` names a folder with a `geode.loader`
/// folder in it, which is only read.
#[test]
fn geodes_own_blank_bases_are_found_and_generated() {
    let Some(mods) = folder_from("TM2_GEODE_SHEETS_DIR") else {
        return;
    };
    let studio = Studio::new("generate-geode-real");
    let empty = studio.dir.path().join("no menu sheets");
    fs::create_dir_all(&empty).unwrap();
    let project = project_of(json!({
        "source": folder_source(&empty),
        "geode": { "enabled": true, "dir": mods.to_string_lossy() },
        "global": { "template": all_shape_templates(&studio) }
    }));
    let report = run(&studio, &request(project)).expect("generated");
    println!(
        "[geode] {} generated, {} kept, {} sheets, {} ms: {:?}",
        report.generated,
        report.kept,
        report.sheets.len(),
        report.elapsed_ms,
        report
            .sheets
            .iter()
            .map(|sheet| (sheet.sheet.as_str(), sheet.generated, sheet.kept))
            .collect::<Vec<_>>()
    );
    let blank = report
        .sheets
        .iter()
        .find(|sheet| sheet.sheet.starts_with("geode.loader/BlankSheet"))
        .expect("the blank bases");
    assert!(blank.generated >= 70, "{blank:?}");
    let stem = blank.sheet.rsplit('/').next().unwrap();
    let theirs = open_sheet(&mods.join("geode.loader"), stem);
    let ours = open_sheet(&Path::new(&report.output_dir).join("geode.loader"), stem);
    for name in theirs.sprites.keys() {
        assert_eq!(canvas_in(&ours, name), canvas_in(&theirs, name), "{name}");
    }
}
