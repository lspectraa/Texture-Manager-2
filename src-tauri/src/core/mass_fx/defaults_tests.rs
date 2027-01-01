//! The app's copy of the defaults.
//!
//! `src/domain/massFxDefaults.json` is what the Mass FX panel starts every effect from. It is
//! written from the types here, so the panel and the engine cannot drift apart: this test fails
//! when the file is not what the engine would write. `TM_MASS_FX_WRITE_DEFAULTS=1` writes it.

use std::path::PathBuf;

use serde_json::{json, Map, Value};

use super::contour::preset_points;
use super::style::{
    BlendMode, ContourPreset, Effect, EffectKind, MassFxOptions, PatternKind, ICON_FX_MAX_PX,
    MAX_DISTANCE_PX, MAX_SIZE_PX,
};

const WRITE_ENV: &str = "TM_MASS_FX_WRITE_DEFAULTS";

fn name_of<T: serde::Serialize>(value: T) -> String {
    serde_json::to_value(value)
        .expect("serialize")
        .as_str()
        .expect("a name")
        .to_string()
}

fn defaults() -> Value {
    let mut effects = Map::new();
    let mut max_instances = Map::new();
    for kind in EffectKind::ALL {
        let effect = serde_json::to_value(Effect::with_defaults(kind)).expect("effect");
        effects.insert(name_of(kind), effect);
        max_instances.insert(name_of(kind), json!(kind.max_instances()));
    }
    let mut contours = Map::new();
    for preset in ContourPreset::ALL {
        contours.insert(name_of(preset), json!(preset_points(preset)));
    }
    json!({
        "options": MassFxOptions::default(),
        "effects": effects,
        "effectOrder": EffectKind::ALL.map(name_of),
        "maxInstances": max_instances,
        "blendModes": BlendMode::ALL.map(name_of),
        "contourPresets": contours,
        "contourOrder": ContourPreset::ALL.map(name_of),
        "patterns": PatternKind::ALL.map(name_of),
        "limits": { "sizePx": MAX_SIZE_PX, "distancePx": MAX_DISTANCE_PX },
        "iconFxMaxPx": ICON_FX_MAX_PX,
    })
}

fn defaults_file() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("src")
        .join("domain")
        .join("massFxDefaults.json")
}

#[test]
fn the_apps_defaults_file_is_what_the_engine_writes() {
    let expected = defaults();
    let path = defaults_file();
    if std::env::var_os(WRITE_ENV).is_some() {
        let text = serde_json::to_string_pretty(&expected).expect("json") + "\n";
        std::fs::write(&path, text).expect("write defaults");
    }
    let text = std::fs::read_to_string(&path).unwrap_or_else(|err| {
        panic!(
            "{}: {err}. Run the test with {WRITE_ENV}=1 to write it.",
            path.display()
        )
    });
    let found: Value = serde_json::from_str(&text).expect("defaults json");
    assert!(
        found == expected,
        "{} is out of date. Run this test with {WRITE_ENV}=1 to write it again.",
        path.display()
    );
}

#[test]
fn every_default_row_reads_back_as_itself() {
    for kind in EffectKind::ALL {
        let effect = Effect::with_defaults(kind);
        let json = serde_json::to_string(&effect).expect("json");
        let back: Effect = serde_json::from_str(&json).expect("effect");
        assert_eq!(back, effect);
        assert_eq!(back.kind(), kind);
        // A row that names only its kind is the same row.
        let bare: Effect =
            serde_json::from_value(json!({ "type": name_of(kind) })).expect("bare row");
        assert_eq!(bare, effect);
    }
}
