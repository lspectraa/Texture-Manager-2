//! What a sprite is, told by its name: a layer of a player icon, a menu button or another menu
//! sprite, a background or a ground. Also the order the menu sprites are shown in.

use serde::Serialize;

use crate::core::menu_maker::Quality;
use crate::core::menu_recolor::tag_sprite;

/// The icon types of the game, in the order of its icon kit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum IconKind {
    Cube,
    Ship,
    Ball,
    Ufo,
    Wave,
    Robot,
    Spider,
    Swing,
    Jetpack,
}

impl IconKind {
    pub const ALL: [IconKind; 9] = [
        IconKind::Cube,
        IconKind::Ship,
        IconKind::Ball,
        IconKind::Ufo,
        IconKind::Wave,
        IconKind::Robot,
        IconKind::Spider,
        IconKind::Swing,
        IconKind::Jetpack,
    ];

    /// What the names of its frames and sheets start with.
    pub fn prefix(self) -> &'static str {
        match self {
            IconKind::Cube => "player",
            IconKind::Ship => "ship",
            IconKind::Ball => "player_ball",
            IconKind::Ufo => "bird",
            IconKind::Wave => "dart",
            IconKind::Robot => "robot",
            IconKind::Spider => "spider",
            IconKind::Swing => "swing",
            IconKind::Jetpack => "jetpack",
        }
    }

    /// A robot and a spider are put together from four parts.
    pub fn has_parts(self) -> bool {
        matches!(self, IconKind::Robot | IconKind::Spider)
    }
}

/// The layers of an icon, back to front.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum IconLayer {
    Glow,
    /// The dome of a UFO.
    Capsule,
    Secondary,
    Primary,
    Extra,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct IconId {
    pub kind: IconKind,
    pub number: u32,
}

impl IconId {
    /// The sheet the game keeps this icon in, without a quality: `player_ball_07`.
    pub fn sheet_base(self) -> String {
        format!("{}_{:02}", self.kind.prefix(), self.number)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct IconFrame {
    pub icon: IconId,
    /// 1 to 4 for a robot or a spider, otherwise 0.
    pub part: u8,
    pub layer: IconLayer,
}

/// The name without its folder and extension, in lowercase.
fn bare_name(name: &str) -> String {
    let file = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let lower = file.to_ascii_lowercase();
    lower.strip_suffix(".png").unwrap_or(&lower).to_string()
}

/// Reads names such as `player_01_2_001.png` and `robot_12_03_glow_001.png`. Icon 0 is not one a
/// player can pick, so it is none here.
pub fn icon_frame(name: &str) -> Option<IconFrame> {
    let name = bare_name(name);
    let (kind, rest) = IconKind::ALL
        .into_iter()
        .filter_map(|kind| {
            let rest = name.strip_prefix(kind.prefix())?.strip_prefix('_')?;
            Some((kind, rest))
        })
        // `player_ball_01` is a ball, not a cube.
        .max_by_key(|(kind, _)| kind.prefix().len())?;
    let mut tokens = rest.split('_');
    let number = tokens
        .next()
        .filter(|digits| {
            (1..=4).contains(&digits.len()) && digits.bytes().all(|byte| byte.is_ascii_digit())
        })?
        .parse()
        .ok()
        .filter(|number| *number != 0)?;
    let part = if kind.has_parts() {
        match tokens.next()? {
            "01" => 1,
            "02" => 2,
            "03" => 3,
            "04" => 4,
            _ => return None,
        }
    } else {
        0
    };
    let layer = match tokens.collect::<Vec<_>>().as_slice() {
        ["001"] => IconLayer::Primary,
        ["2", "001"] => IconLayer::Secondary,
        ["3", "001"] if kind == IconKind::Ufo => IconLayer::Capsule,
        ["3" | "extra", "001"] => IconLayer::Extra,
        ["glow", "001"] => IconLayer::Glow,
        _ => return None,
    };
    Some(IconFrame {
        icon: IconId { kind, number },
        part,
        layer,
    })
}

/// A background or ground texture of the game.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum SceneName {
    Background(u32),
    /// The number of the ground, and whether it is the second layer that lies on the first.
    Ground(u32, bool),
}

/// Reads `game_bg_07_001` and `groundSquare_07_2_001`, without a quality.
pub fn scene_name(base: &str) -> Option<SceneName> {
    let base = base.to_ascii_lowercase();
    let number = |digits: &str| -> Option<u32> {
        (digits.len() <= 4).then(|| digits.parse().ok()).flatten()
    };
    if let Some(rest) = base.strip_prefix("game_bg_") {
        return number(rest.strip_suffix("_001")?).map(SceneName::Background);
    }
    let rest = base.strip_prefix("groundsquare_")?.strip_suffix("_001")?;
    match rest.strip_suffix("_2") {
        Some(digits) => number(digits).map(|number| SceneName::Ground(number, true)),
        None => number(rest).map(|number| SceneName::Ground(number, false)),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum MenuGroup {
    Button,
    Sprite,
}

/// Where a menu sprite is shown: its section, and its place in it (smaller comes first).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct MenuPlace {
    pub group: MenuGroup,
    pub rank: u16,
}

/// The sheets a menu is made of, without a quality. The same ones Menu Recolor works on.
const MENU_SHEETS: [&str; 8] = [
    "gj_gamesheet03",
    "gj_gamesheet04",
    "gj_launchsheet",
    "gauntletsheet",
    "gj_shopsheet",
    "gj_shopsheet01",
    "gj_shopsheet02",
    "gj_shopsheet03",
];

/// The buttons a player knows best, first. When a picture has room for a few, it shows these.
const TOP_BUTTONS: [&str; 46] = [
    "gj_playbtn",
    "gj_garagebtn",
    "gj_creatorbtn",
    "gj_createbtn",
    "gj_savedbtn",
    "gj_highscorebtn",
    "gj_searchbtn",
    "gj_mapbtn",
    "gj_dailybtn",
    "gj_weeklybtn",
    "gj_eventbtn",
    "gj_gauntletsbtn",
    "gj_featuredbtn",
    "gj_listsbtn",
    "gj_mappacksbtn",
    "gj_versusbtn",
    "gj_pathsbtn",
    "gj_challengebtn",
    "gj_playbtn2",
    "gj_editbtn",
    "gj_achbtn",
    "gj_optionsbtn",
    "gj_statsbtn",
    "gj_arrow_01",
    "gj_arrow_03",
    "gj_closebtn",
    "gj_infobtn",
    "gj_menubtn",
    "gj_practicebtn",
    "gj_replaybtn",
    "gj_dailyrewardbtn",
    "gj_profilebutton",
    "gj_chatbtn",
    "gj_trashbtn",
    "gj_likebtn",
    "gj_starbtn",
    "gj_plusbtn",
    "gj_updatebtn",
    "gj_downloadbtn",
    "gj_musiconbtn",
    "gj_button_01",
    "gj_button_02",
    "gj_button_03",
    "gj_button_04",
    "gj_button_05",
    "gj_button_06",
];

/// The same for the other menu sprites.
const TOP_SPRITES: [&str; 40] = [
    "gj_logo",
    "difficulty_auto_btn",
    "difficulty_01_btn",
    "difficulty_02_btn",
    "difficulty_03_btn",
    "difficulty_04_btn",
    "difficulty_05_btn",
    "difficulty_06_btn",
    "difficulty_10_btn",
    "gj_bigstar",
    "gj_bigmoon",
    "gj_bigdiamond",
    "gj_biggoldkey",
    "gj_bigkey",
    "gjlargelock",
    "currencyorb",
    "secretcoinui",
    "gj_levelcomplete",
    "gj_practicecomplete",
    "gj_newbest",
    "gj_featuredcoin",
    "gj_epiccoin",
    "gj_epiccoin2",
    "gj_epiccoin3",
    "gj_starsicon",
    "gj_moonsicon",
    "gj_coinsicon",
    "gj_diamondsicon",
    "gj_demonicon",
    "gj_likesicon",
    "gj_downloadsicon",
    "gj_timeicon",
    "gj_trophyicon",
    "gj_lock",
    "gj_infoicon",
    "gj_square01",
    "gj_square02",
    "gj_square03",
    "gj_square04",
    "gj_square05",
];

/// Places after the known names: ordinary sprites, then faces and symbols' variants, then what a
/// player hardly looks at.
const RANK_ORDINARY: u16 = 100;
const RANK_MOD: u16 = 200;
const RANK_VARIANT: u16 = 300;
const RANK_MINOR: u16 = 400;

/// Helper art that only makes sense where the game puts it: glows behind a sprite, the ropes and
/// borders of a list, one-pixel gradients, and the parts a shopkeeper or a chest is put together
/// from.
fn is_piece(flat: &str) -> bool {
    const PARTS: [&str; 21] = [
        "glow",
        "shadow",
        "shine",
        "rope",
        "corner",
        "gradient",
        "groove",
        "progressbar",
        "sliderbar",
        "commentside",
        "commenttop",
        "tableside",
        "tablebottom",
        "tabletop",
        "barbg",
        "smalldot",
        "uidot",
        "shopkeeper",
        "spiderdash",
        "playerdash",
        "vline",
    ];
    // Lids and fronts of chests, and small pictures of grounds and backgrounds in the editor.
    const STARTS: [&str; 5] = ["chest0", "shopbg", "storedesk", "bgicon", "gicon"];
    PARTS.iter().any(|part| flat.contains(part))
        || STARTS.iter().any(|start| flat.starts_with(start))
}

/// Sprites of which the menu has a long row, each like the next.
fn is_one_of_many(flat: &str) -> bool {
    const MANY: [&str; 10] = [
        "controller",
        "explosionicon",
        "shipfireicon",
        "rankicon",
        "modbadge",
        "deletefilter",
        "dtrack",
        "tier",
        "gjitem",
        "dialogicon",
    ];
    MANY.iter().any(|start| flat.starts_with(start))
}

/// What a sprite of a sheet or a loose image is to the menu. `None` for art that is not the
/// menu's: level objects, editor buttons, effects, fonts and player icons.
///
/// `mod_folder`: the sprite is in the folder of a Geode mod, whose art is all menu art.
pub fn menu_place(name: &str, sheet_stem: Option<&str>, mod_folder: bool) -> Option<MenuPlace> {
    let bare = bare_name(name);
    let file = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let bare = if sheet_stem.is_none() {
        // A loose image names its quality.
        Quality::of_stem(&bare).0.to_string()
    } else {
        bare
    };
    let base = bare.strip_suffix("_001").unwrap_or(&bare);
    let flat = base.replace(['_', '-'], "");
    if icon_frame(name).is_some() || is_piece(&flat) {
        return None;
    }
    if let Some(stem) = sheet_stem.filter(|_| !mod_folder) {
        let stem = stem.to_ascii_lowercase();
        if !MENU_SHEETS.contains(&Quality::of_stem(&stem).0) {
            return None;
        }
    }
    let tags = tag_sprite(name, file, sheet_stem);
    let has = |tag: &str| tags.iter().any(|own| own == tag);
    if has("icons") || has("font") || has("fx") || has("editor") || has("objects") {
        return None;
    }
    // A loose image that Menu Recolor has no name for is not one of the menu.
    if sheet_stem.is_none() && !mod_folder && !has("chrome") && !has("symbols") && !has("logos") {
        return None;
    }

    if let Some(at) = TOP_BUTTONS.iter().position(|known| *known == base) {
        return Some(MenuPlace {
            group: MenuGroup::Button,
            rank: at as u16,
        });
    }
    if let Some(at) = TOP_SPRITES.iter().position(|known| *known == base) {
        return Some(MenuPlace {
            group: MenuGroup::Sprite,
            rank: at as u16,
        });
    }
    let button = !has("faces")
        && (flat.contains("btn")
            || flat.contains("button")
            || flat.starts_with("gjarrow")
            || flat.starts_with("base"));
    let rank = if mod_folder {
        RANK_MOD
    } else if is_one_of_many(&flat) || flat.contains("label") || flat.contains("txt") {
        RANK_MINOR
    } else if flat.ends_with("off")
        || flat.contains("offbtn")
        || flat.ends_with("gray")
        || flat.contains("small")
    {
        RANK_VARIANT
    } else {
        RANK_ORDINARY
    };
    Some(MenuPlace {
        group: if button {
            MenuGroup::Button
        } else {
            MenuGroup::Sprite
        },
        rank,
    })
}

#[cfg(test)]
mod unit {
    use super::*;

    fn frame(kind: IconKind, number: u32, part: u8, layer: IconLayer) -> Option<IconFrame> {
        Some(IconFrame {
            icon: IconId { kind, number },
            part,
            layer,
        })
    }

    #[test]
    fn icon_frames_are_read_from_their_names() {
        for (name, expected) in [
            (
                "player_01_001.png",
                frame(IconKind::Cube, 1, 0, IconLayer::Primary),
            ),
            (
                "player_ball_12_2_001.png",
                frame(IconKind::Ball, 12, 0, IconLayer::Secondary),
            ),
            (
                "bird_03_3_001.png",
                frame(IconKind::Ufo, 3, 0, IconLayer::Capsule),
            ),
            (
                "ship_169_extra_001.png",
                frame(IconKind::Ship, 169, 0, IconLayer::Extra),
            ),
            (
                "dart_02_glow_001.png",
                frame(IconKind::Wave, 2, 0, IconLayer::Glow),
            ),
            (
                "robot_12_03_glow_001.png",
                frame(IconKind::Robot, 12, 3, IconLayer::Glow),
            ),
            (
                "Spider_05_01_001.PNG",
                frame(IconKind::Spider, 5, 1, IconLayer::Primary),
            ),
            (
                "swing_04_2_001.png",
                frame(IconKind::Swing, 4, 0, IconLayer::Secondary),
            ),
            (
                "jetpack_01_001.png",
                frame(IconKind::Jetpack, 1, 0, IconLayer::Primary),
            ),
            // Not an icon a player can pick, and not icons at all.
            ("player_00_001.png", None),
            ("player_special_01_001.png", None),
            ("playerSquare_001.png", None),
            ("robot_12_001.png", None),
            ("robot_12_05_001.png", None),
            ("ship_01_007.png", None),
            ("shipfireIcon_01_001.png", None),
            ("player_99999999999_001.png", None),
        ] {
            assert_eq!(icon_frame(name), expected, "{name}");
        }
        assert_eq!(
            icon_frame("player_ball_7_001.png")
                .unwrap()
                .icon
                .sheet_base(),
            "player_ball_07"
        );
    }

    #[test]
    fn backgrounds_and_grounds_are_read_from_their_names() {
        assert_eq!(scene_name("game_bg_07_001"), Some(SceneName::Background(7)));
        assert_eq!(
            scene_name("groundSquare_12_001"),
            Some(SceneName::Ground(12, false))
        );
        assert_eq!(
            scene_name("groundSquare_12_2_001"),
            Some(SceneName::Ground(12, true))
        );
        for other in [
            "game_bg_001",
            "groundSquareShadow_001",
            "fg_01_001",
            "game_bg_x_001",
        ] {
            assert_eq!(scene_name(other), None, "{other}");
        }
    }

    #[test]
    fn menu_sprites_are_sorted_into_buttons_and_sprites() {
        let sheet = Some("GJ_GameSheet03-uhd");
        let group = |name: &str| menu_place(name, sheet, false).map(|place| place.group);
        for name in [
            "GJ_playBtn2_001.png",
            "GJ_arrow_02_001.png",
            "GJ_longBtn01_001.png",
        ] {
            assert_eq!(group(name), Some(MenuGroup::Button), "{name}");
        }
        for name in [
            "difficulty_03_btn_001.png",
            "GJ_starsIcon_001.png",
            "GJ_levelComplete_001.png",
        ] {
            assert_eq!(group(name), Some(MenuGroup::Sprite), "{name}");
        }
        for name in [
            "edit_upBtn_001.png",
            "GJ_bigStar_glow_001.png",
            "GJ_table_side_001.png",
            "player_01_001.png",
            "portalshine_01_back_001.png",
            "chest_02_01_001.png",
            "shopKeeper2_eye_01_001.png",
        ] {
            assert_eq!(group(name), None, "{name}");
        }
    }

    #[test]
    fn only_menu_sheets_and_known_loose_images_are_menu_art() {
        let place = |name: &str, sheet| menu_place(name, sheet, false);
        assert_eq!(place("square_01_001.png", Some("GJ_GameSheet-uhd")), None);
        assert_eq!(
            place("portal_01_front_001.png", Some("GJ_GameSheet02-uhd")),
            None
        );
        assert_eq!(
            place("GJ_button_01-uhd.png", None).map(|place| place.group),
            Some(MenuGroup::Button)
        );
        assert_eq!(
            place("GJ_square01-uhd.png", None).map(|place| place.group),
            Some(MenuGroup::Sprite)
        );
        for other in [
            "holiday.png",
            "bigFont-uhd.png",
            "GJ_gradientBG.png",
            "streak_01_001.png",
        ] {
            assert_eq!(place(other, None), None, "{other}");
        }
        // The art of a Geode mod has names of its own.
        let own = menu_place(
            "geode.loader/baseCircle_Big_Green.png",
            Some("BlankSheet-uhd"),
            true,
        );
        assert_eq!(own.map(|place| place.group), Some(MenuGroup::Button));
        assert_eq!(own.map(|place| place.rank), Some(RANK_MOD));
    }

    #[test]
    fn the_best_known_sprites_come_first() {
        let sheet = Some("GJ_GameSheet04-uhd");
        let rank = |name: &str| menu_place(name, sheet, false).expect(name).rank;
        assert_eq!(rank("GJ_playBtn_001.png"), 0);
        assert!(rank("GJ_garageBtn_001.png") < rank("GJ_optionsBtn_001.png"));
        assert!(rank("GJ_musicOnBtn_001.png") < rank("GJ_newBtn_001.png"));
        assert!(rank("GJ_newBtn_001.png") < rank("GJ_musicOffBtn_001.png"));
        assert!(rank("GJ_musicOffBtn_001.png") <= rank("controllerBtn_A_001.png"));
    }
}
