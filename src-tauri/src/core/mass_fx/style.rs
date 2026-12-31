//! The layer style a Mass FX run applies: Photoshop's Layer Style dialog as data.
//!
//! Every value keeps Photoshop's unit and range (pixels, percent, degrees), so the numbers a user
//! reads in Photoshop can be typed in as they are. The defaults are the ones recent Photoshop
//! versions show for a new effect in a 72 ppi document.

use serde::{Deserialize, Serialize};

use super::pattern::PatternImage;
use super::sprite_types::StyledSpriteTypes;

/// Photoshop allows up to ten instances of the effects that carry a "+" in its dialog.
pub const MAX_EFFECT_INSTANCES: usize = 10;
/// Largest Size, in pixels, of a shadow, glow, bevel or stroke.
pub const MAX_SIZE_PX: u16 = 250;
/// Largest Distance, in pixels, this tool accepts. Photoshop allows 30000; a sprite is far smaller.
pub const MAX_DISTANCE_PX: u16 = 2000;
/// Largest Size, Distance and pattern offset, in pixels, of Icon FX, which draws on one icon at
/// the icon's own size.
pub const ICON_FX_MAX_PX: u16 = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BlendMode {
    #[default]
    Normal,
    Dissolve,
    Darken,
    Multiply,
    ColorBurn,
    LinearBurn,
    DarkerColor,
    Lighten,
    Screen,
    ColorDodge,
    LinearDodge,
    LighterColor,
    Overlay,
    SoftLight,
    HardLight,
    VividLight,
    LinearLight,
    PinLight,
    HardMix,
    Difference,
    Exclusion,
    Subtract,
    Divide,
    Hue,
    Saturation,
    Color,
    Luminosity,
}

impl BlendMode {
    /// Every mode, in the order of Photoshop's menu. The app's list is written from it.
    #[cfg(test)]
    pub const ALL: [BlendMode; 27] = [
        BlendMode::Normal,
        BlendMode::Dissolve,
        BlendMode::Darken,
        BlendMode::Multiply,
        BlendMode::ColorBurn,
        BlendMode::LinearBurn,
        BlendMode::DarkerColor,
        BlendMode::Lighten,
        BlendMode::Screen,
        BlendMode::ColorDodge,
        BlendMode::LinearDodge,
        BlendMode::LighterColor,
        BlendMode::Overlay,
        BlendMode::SoftLight,
        BlendMode::HardLight,
        BlendMode::VividLight,
        BlendMode::LinearLight,
        BlendMode::PinLight,
        BlendMode::HardMix,
        BlendMode::Difference,
        BlendMode::Exclusion,
        BlendMode::Subtract,
        BlendMode::Divide,
        BlendMode::Hue,
        BlendMode::Saturation,
        BlendMode::Color,
        BlendMode::Luminosity,
    ];
}

pub type Rgb = [u8; 3];

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

// ---------------------------------------------------------------------------------------------
// Contours

/// The shapes of Photoshop's contour picker. The curves are drawn from those shapes; they are
/// not Adobe's preset files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ContourPreset {
    #[default]
    Linear,
    Cone,
    ConeInverted,
    CoveDeep,
    CoveShallow,
    Gaussian,
    HalfRound,
    Ring,
    RingDouble,
    RollingSlopeDescending,
    RoundedSteps,
    Sawtooth1,
    /// Uses [`Contour::points`].
    Custom,
}

impl ContourPreset {
    /// The presets a contour picker lists. The app's list is written from it.
    #[cfg(test)]
    pub const ALL: [ContourPreset; 12] = [
        ContourPreset::Linear,
        ContourPreset::Cone,
        ContourPreset::ConeInverted,
        ContourPreset::CoveDeep,
        ContourPreset::CoveShallow,
        ContourPreset::Gaussian,
        ContourPreset::HalfRound,
        ContourPreset::Ring,
        ContourPreset::RingDouble,
        ContourPreset::RollingSlopeDescending,
        ContourPreset::RoundedSteps,
        ContourPreset::Sawtooth1,
    ];
}

/// One point of a contour curve: input and output, both 0 to 255. A corner point joins straight
/// segments, any other point is on a smooth curve, as in Photoshop's Contour Editor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ContourPoint {
    pub x: u8,
    pub y: u8,
    pub corner: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Contour {
    pub preset: ContourPreset,
    /// Read only when `preset` is [`ContourPreset::Custom`].
    pub points: Vec<ContourPoint>,
}

impl Contour {
    pub fn preset(preset: ContourPreset) -> Self {
        Self {
            preset,
            points: Vec::new(),
        }
    }

    pub fn is_linear(&self) -> bool {
        match self.preset {
            ContourPreset::Linear => true,
            ContourPreset::Custom => {
                self.points.len() == 2
                    && self.points[0].x == 0
                    && self.points[0].y == 0
                    && self.points[1].x == 255
                    && self.points[1].y == 255
            }
            _ => false,
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Gradients and patterns

/// A colour stop. `location` and `midpoint` are percent, as in the Gradient Editor. The midpoint
/// is the one between this stop and the stop before it, as Photoshop stores it; the first stop's
/// midpoint is not used.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ColorStop {
    pub location: u8,
    pub midpoint: u8,
    pub color: Rgb,
}

impl Default for ColorStop {
    fn default() -> Self {
        Self {
            location: 0,
            midpoint: 50,
            color: BLACK,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OpacityStop {
    pub location: u8,
    pub midpoint: u8,
    pub opacity: u8,
}

impl Default for OpacityStop {
    fn default() -> Self {
        Self {
            location: 0,
            midpoint: 50,
            opacity: 100,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Gradient {
    pub color_stops: Vec<ColorStop>,
    pub opacity_stops: Vec<OpacityStop>,
    /// Percent. 100 is Photoshop's default.
    pub smoothness: u8,
}

impl Gradient {
    pub fn two_colors(from: Rgb, to: Rgb) -> Self {
        Self {
            color_stops: vec![
                ColorStop {
                    location: 0,
                    midpoint: 50,
                    color: from,
                },
                ColorStop {
                    location: 100,
                    midpoint: 50,
                    color: to,
                },
            ],
            opacity_stops: vec![
                OpacityStop {
                    location: 0,
                    midpoint: 50,
                    opacity: 100,
                },
                OpacityStop {
                    location: 100,
                    midpoint: 50,
                    opacity: 100,
                },
            ],
            smoothness: 100,
        }
    }

    /// One colour that fades out: the default gradient of a glow.
    pub fn color_to_transparent(color: Rgb) -> Self {
        let mut gradient = Self::two_colors(color, color);
        gradient.opacity_stops[1].opacity = 0;
        gradient
    }
}

impl Default for Gradient {
    fn default() -> Self {
        Self::two_colors(BLACK, WHITE)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GradientStyle {
    #[default]
    Linear,
    Radial,
    Angle,
    Reflected,
    Diamond,
    /// Follows the shape of the stroke. Only a stroke offers it; elsewhere it draws as Linear.
    ShapeBurst,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GradientMethod {
    #[default]
    Perceptual,
    Linear,
    Classic,
    Smooth,
    Stripes,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GradientFill {
    pub gradient: Gradient,
    pub method: GradientMethod,
    pub reverse: bool,
    pub dither: bool,
    pub style: GradientStyle,
    pub align_with_layer: bool,
    /// Degrees, -180 to 180.
    pub angle: i16,
    /// Percent, 10 to 150.
    pub scale: u16,
    /// Percent of the box the gradient is laid out on, as dragging in the document sets it.
    pub offset_x: i16,
    pub offset_y: i16,
}

impl Default for GradientFill {
    fn default() -> Self {
        Self {
            gradient: Gradient::default(),
            method: GradientMethod::Perceptual,
            reverse: false,
            dither: false,
            style: GradientStyle::Linear,
            align_with_layer: true,
            angle: 90,
            scale: 100,
            offset_x: 0,
            offset_y: 0,
        }
    }
}

/// The patterns this tool can draw. Adobe's pattern libraries are not part of the app, so each
/// one is generated; all of them are grey, which lets a blend mode and a colour overlay tint them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PatternKind {
    #[default]
    Checker,
    Dots,
    DiagonalStripes,
    HorizontalLines,
    VerticalLines,
    Grid,
    Bricks,
    Weave,
    Noise,
    /// An image the user added, named by [`PatternFill::custom_id`].
    Custom,
}

impl PatternKind {
    /// The patterns this tool draws itself.
    pub const ALL: [PatternKind; 9] = [
        PatternKind::Checker,
        PatternKind::Dots,
        PatternKind::DiagonalStripes,
        PatternKind::HorizontalLines,
        PatternKind::VerticalLines,
        PatternKind::Grid,
        PatternKind::Bricks,
        PatternKind::Weave,
        PatternKind::Noise,
    ];
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PatternFill {
    pub pattern: PatternKind,
    /// Which image of the user [`PatternKind::Custom`] is. Empty for every other pattern.
    pub custom_id: String,
    /// That image, once [`super::custom_patterns::resolve`] has read it. It is never part of a
    /// request or of a saved style: those only name it.
    #[serde(skip)]
    pub image: Option<PatternImage>,
    /// Degrees, -180 to 180. Positive turns the tiling counterclockwise.
    pub angle: i16,
    /// Percent, 1 to 1000.
    pub scale: u16,
    /// On: the tiling starts at the icon's own top left corner. Off: at the corner of its frame.
    pub link_with_layer: bool,
    /// Where the tiling starts, in pixels from that corner. "Snap to Origin" sets both to 0.
    pub offset_x: i16,
    pub offset_y: i16,
}

impl Default for PatternFill {
    fn default() -> Self {
        Self {
            pattern: PatternKind::Checker,
            custom_id: String::new(),
            image: None,
            angle: 0,
            scale: 100,
            link_with_layer: true,
            offset_x: 0,
            offset_y: 0,
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Effects

/// Drop Shadow and Inner Shadow. `spread` is the Choke of an inner shadow.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ShadowEffect {
    pub enabled: bool,
    pub blend_mode: BlendMode,
    pub color: Rgb,
    pub opacity: u8,
    pub angle: i16,
    pub use_global_light: bool,
    pub distance: u16,
    pub spread: u8,
    pub size: u16,
    pub contour: Contour,
    pub anti_aliased: bool,
    pub noise: u8,
    /// Drop Shadow only.
    pub layer_knocks_out: bool,
}

impl Default for ShadowEffect {
    fn default() -> Self {
        Self {
            enabled: true,
            blend_mode: BlendMode::Multiply,
            color: BLACK,
            opacity: 35,
            angle: 90,
            use_global_light: true,
            distance: 3,
            spread: 0,
            size: 7,
            contour: Contour::default(),
            anti_aliased: false,
            noise: 0,
            layer_knocks_out: true,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GlowTechnique {
    #[default]
    Softer,
    Precise,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GlowSource {
    Center,
    #[default]
    Edge,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GlowFill {
    #[default]
    Color,
    Gradient,
}

/// Outer Glow and Inner Glow. `spread` is the Choke of an inner glow; `source` is read by an
/// inner glow only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GlowEffect {
    pub enabled: bool,
    pub blend_mode: BlendMode,
    pub opacity: u8,
    pub noise: u8,
    pub fill: GlowFill,
    pub color: Rgb,
    pub gradient: Gradient,
    pub gradient_method: GradientMethod,
    pub technique: GlowTechnique,
    pub source: GlowSource,
    pub spread: u8,
    pub size: u16,
    pub contour: Contour,
    pub anti_aliased: bool,
    /// Percent, 1 to 100.
    pub range: u8,
    pub jitter: u8,
}

impl Default for GlowEffect {
    fn default() -> Self {
        Self {
            enabled: true,
            blend_mode: BlendMode::Screen,
            opacity: 35,
            noise: 0,
            fill: GlowFill::Color,
            color: WHITE,
            gradient: Gradient::color_to_transparent(WHITE),
            gradient_method: GradientMethod::Perceptual,
            technique: GlowTechnique::Softer,
            source: GlowSource::Edge,
            spread: 0,
            size: 7,
            contour: Contour::default(),
            anti_aliased: false,
            range: 50,
            jitter: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BevelStyle {
    OuterBevel,
    #[default]
    InnerBevel,
    Emboss,
    PillowEmboss,
    StrokeEmboss,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BevelTechnique {
    #[default]
    Smooth,
    ChiselHard,
    ChiselSoft,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BevelDirection {
    #[default]
    Up,
    Down,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BevelEmbossEffect {
    pub enabled: bool,
    pub style: BevelStyle,
    pub technique: BevelTechnique,
    /// Percent, 1 to 1000.
    pub depth: u16,
    pub direction: BevelDirection,
    pub size: u16,
    /// Pixels, 0 to 16.
    pub soften: u8,
    pub angle: i16,
    /// Degrees, 0 to 90.
    pub altitude: u8,
    pub use_global_light: bool,
    pub gloss_contour: Contour,
    pub gloss_anti_aliased: bool,
    pub highlight_mode: BlendMode,
    pub highlight_color: Rgb,
    pub highlight_opacity: u8,
    pub shadow_mode: BlendMode,
    pub shadow_color: Rgb,
    pub shadow_opacity: u8,
    /// The "Contour" sub-effect.
    pub contour_enabled: bool,
    pub contour: Contour,
    pub contour_anti_aliased: bool,
    /// Percent, 1 to 100.
    pub contour_range: u8,
    /// The "Texture" sub-effect.
    pub texture_enabled: bool,
    pub texture: PatternFill,
    /// Percent, -1000 to 1000.
    pub texture_depth: i16,
    pub texture_invert: bool,
}

impl Default for BevelEmbossEffect {
    fn default() -> Self {
        Self {
            enabled: true,
            style: BevelStyle::InnerBevel,
            technique: BevelTechnique::Smooth,
            depth: 100,
            direction: BevelDirection::Up,
            size: 7,
            soften: 0,
            angle: 90,
            altitude: 30,
            use_global_light: true,
            gloss_contour: Contour::default(),
            gloss_anti_aliased: false,
            highlight_mode: BlendMode::Screen,
            highlight_color: WHITE,
            highlight_opacity: 50,
            shadow_mode: BlendMode::Multiply,
            shadow_color: BLACK,
            shadow_opacity: 50,
            contour_enabled: false,
            contour: Contour::default(),
            contour_anti_aliased: false,
            contour_range: 50,
            texture_enabled: false,
            texture: PatternFill::default(),
            texture_depth: 100,
            texture_invert: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SatinEffect {
    pub enabled: bool,
    pub blend_mode: BlendMode,
    pub color: Rgb,
    pub opacity: u8,
    pub angle: i16,
    pub distance: u16,
    pub size: u16,
    pub contour: Contour,
    pub anti_aliased: bool,
    pub invert: bool,
}

impl Default for SatinEffect {
    fn default() -> Self {
        Self {
            enabled: true,
            blend_mode: BlendMode::Multiply,
            color: BLACK,
            opacity: 50,
            angle: 19,
            distance: 11,
            size: 14,
            contour: Contour::preset(ContourPreset::Gaussian),
            anti_aliased: false,
            invert: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ColorOverlayEffect {
    pub enabled: bool,
    pub blend_mode: BlendMode,
    pub color: Rgb,
    pub opacity: u8,
}

impl Default for ColorOverlayEffect {
    fn default() -> Self {
        Self {
            enabled: true,
            blend_mode: BlendMode::Normal,
            color: [255, 0, 0],
            opacity: 100,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GradientOverlayEffect {
    pub enabled: bool,
    pub blend_mode: BlendMode,
    pub opacity: u8,
    pub fill: GradientFill,
}

impl Default for GradientOverlayEffect {
    fn default() -> Self {
        Self {
            enabled: true,
            blend_mode: BlendMode::Normal,
            opacity: 100,
            fill: GradientFill::default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PatternOverlayEffect {
    pub enabled: bool,
    pub blend_mode: BlendMode,
    pub opacity: u8,
    pub fill: PatternFill,
}

impl Default for PatternOverlayEffect {
    fn default() -> Self {
        Self {
            enabled: true,
            blend_mode: BlendMode::Normal,
            opacity: 100,
            fill: PatternFill::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StrokePosition {
    #[default]
    Outside,
    Inside,
    Center,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StrokeFillType {
    #[default]
    Color,
    Gradient,
    Pattern,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StrokeEffect {
    pub enabled: bool,
    /// Pixels, 1 to 250.
    pub size: u16,
    pub position: StrokePosition,
    pub blend_mode: BlendMode,
    pub opacity: u8,
    /// Off, as in Photoshop: the stroke takes the place of the icon's pixels it covers and is
    /// blended with what lies behind the icon. On: it is blended with the icon. The two differ
    /// only where the stroke lies on the icon and is not opaque or not Normal.
    pub overprint: bool,
    pub fill_type: StrokeFillType,
    pub color: Rgb,
    pub gradient: GradientFill,
    pub pattern: PatternFill,
}

impl Default for StrokeEffect {
    fn default() -> Self {
        Self {
            enabled: true,
            size: 3,
            position: StrokePosition::Outside,
            blend_mode: BlendMode::Normal,
            opacity: 100,
            overprint: false,
            fill_type: StrokeFillType::Color,
            color: BLACK,
            gradient: GradientFill::default(),
            pattern: PatternFill::default(),
        }
    }
}

/// One row of the effect list. Photoshop composites the kinds in a fixed order, whatever order
/// the list holds them in; rows of one kind stack with the first on top, as in its dialog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Effect {
    BevelEmboss(BevelEmbossEffect),
    Stroke(StrokeEffect),
    InnerShadow(ShadowEffect),
    InnerGlow(GlowEffect),
    Satin(SatinEffect),
    ColorOverlay(ColorOverlayEffect),
    GradientOverlay(GradientOverlayEffect),
    PatternOverlay(PatternOverlayEffect),
    OuterGlow(GlowEffect),
    DropShadow(ShadowEffect),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EffectKind {
    BevelEmboss,
    Stroke,
    InnerShadow,
    InnerGlow,
    Satin,
    ColorOverlay,
    GradientOverlay,
    PatternOverlay,
    OuterGlow,
    DropShadow,
}

impl EffectKind {
    /// The kinds in the order of Photoshop's dialog.
    pub const ALL: [EffectKind; 10] = [
        EffectKind::BevelEmboss,
        EffectKind::Stroke,
        EffectKind::InnerShadow,
        EffectKind::InnerGlow,
        EffectKind::Satin,
        EffectKind::ColorOverlay,
        EffectKind::GradientOverlay,
        EffectKind::PatternOverlay,
        EffectKind::OuterGlow,
        EffectKind::DropShadow,
    ];

    /// How many rows of this kind a style can hold.
    pub fn max_instances(self) -> usize {
        match self {
            EffectKind::Stroke
            | EffectKind::InnerShadow
            | EffectKind::ColorOverlay
            | EffectKind::GradientOverlay
            | EffectKind::DropShadow => MAX_EFFECT_INSTANCES,
            EffectKind::BevelEmboss
            | EffectKind::InnerGlow
            | EffectKind::Satin
            | EffectKind::PatternOverlay
            | EffectKind::OuterGlow => 1,
        }
    }
}

impl Effect {
    pub fn kind(&self) -> EffectKind {
        match self {
            Effect::BevelEmboss(_) => EffectKind::BevelEmboss,
            Effect::Stroke(_) => EffectKind::Stroke,
            Effect::InnerShadow(_) => EffectKind::InnerShadow,
            Effect::InnerGlow(_) => EffectKind::InnerGlow,
            Effect::Satin(_) => EffectKind::Satin,
            Effect::ColorOverlay(_) => EffectKind::ColorOverlay,
            Effect::GradientOverlay(_) => EffectKind::GradientOverlay,
            Effect::PatternOverlay(_) => EffectKind::PatternOverlay,
            Effect::OuterGlow(_) => EffectKind::OuterGlow,
            Effect::DropShadow(_) => EffectKind::DropShadow,
        }
    }

    pub fn enabled(&self) -> bool {
        match self {
            Effect::BevelEmboss(effect) => effect.enabled,
            Effect::Stroke(effect) => effect.enabled,
            Effect::InnerShadow(effect) | Effect::DropShadow(effect) => effect.enabled,
            Effect::InnerGlow(effect) | Effect::OuterGlow(effect) => effect.enabled,
            Effect::Satin(effect) => effect.enabled,
            Effect::ColorOverlay(effect) => effect.enabled,
            Effect::GradientOverlay(effect) => effect.enabled,
            Effect::PatternOverlay(effect) => effect.enabled,
        }
    }

    /// A new row of `kind` with Photoshop's defaults. The app's defaults are written from it.
    #[cfg(test)]
    pub fn with_defaults(kind: EffectKind) -> Self {
        match kind {
            EffectKind::BevelEmboss => Effect::BevelEmboss(BevelEmbossEffect::default()),
            EffectKind::Stroke => Effect::Stroke(StrokeEffect::default()),
            EffectKind::InnerShadow => Effect::InnerShadow(ShadowEffect::default()),
            EffectKind::InnerGlow => Effect::InnerGlow(GlowEffect::default()),
            EffectKind::Satin => Effect::Satin(SatinEffect::default()),
            EffectKind::ColorOverlay => Effect::ColorOverlay(ColorOverlayEffect::default()),
            EffectKind::GradientOverlay => {
                Effect::GradientOverlay(GradientOverlayEffect::default())
            }
            EffectKind::PatternOverlay => Effect::PatternOverlay(PatternOverlayEffect::default()),
            EffectKind::OuterGlow => Effect::OuterGlow(GlowEffect::default()),
            EffectKind::DropShadow => Effect::DropShadow(ShadowEffect::default()),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Blending options and the style

/// The "Channels" checkboxes of Advanced Blending.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Channels {
    pub r: bool,
    pub g: bool,
    pub b: bool,
}

impl Default for Channels {
    fn default() -> Self {
        Self {
            r: true,
            g: true,
            b: true,
        }
    }
}

/// General Blending and Advanced Blending.
///
/// Knockout, Blend Clipped Layers as Group, the mask options and Blend If need other layers, a
/// mask or a backdrop. A sprite is one layer over nothing, so they are not part of the style.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BlendingOptions {
    /// How the icon blends with its own effects behind it: a shadow the icon does not knock out.
    pub blend_mode: BlendMode,
    pub opacity: u8,
    pub fill_opacity: u8,
    pub channels: Channels,
    pub blend_interior_effects_as_group: bool,
    pub transparency_shapes_layer: bool,
}

impl Default for BlendingOptions {
    fn default() -> Self {
        Self {
            blend_mode: BlendMode::Normal,
            opacity: 100,
            fill_opacity: 100,
            channels: Channels::default(),
            blend_interior_effects_as_group: false,
            transparency_shapes_layer: true,
        }
    }
}

impl BlendingOptions {
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

/// The angle and altitude every effect with "Use Global Light" shares.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GlobalLight {
    pub angle: i16,
    pub altitude: u8,
}

impl Default for GlobalLight {
    fn default() -> Self {
        Self {
            angle: 90,
            altitude: 30,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MassFxStyle {
    pub blending: BlendingOptions,
    pub global_light: GlobalLight,
    pub effects: Vec<Effect>,
}

/// How a run treats pixel art.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PixelArtMode {
    /// Each sheet is checked: icons drawn on a grid of square blocks, or with no soft edges, are
    /// treated as pixel art.
    #[default]
    Auto,
    /// Every icon is treated as pixel art.
    On,
    /// Every icon is drawn smooth.
    Off,
}

/// What a Mass FX run does to a pack.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MassFxOptions {
    pub style: MassFxStyle,
    /// The style's pixel values are meant for UHD sheets. With this on, HD sheets use half of
    /// them and low sheets a quarter, so every quality of an icon looks the same.
    pub scale_with_quality: bool,
    pub pixel_art: PixelArtMode,
    /// The sprites that get the style. The others stay as they are.
    pub sprite_types: StyledSpriteTypes,
}

impl Default for MassFxOptions {
    fn default() -> Self {
        Self {
            style: MassFxStyle::default(),
            scale_with_quality: true,
            pixel_art: PixelArtMode::Auto,
            sprite_types: StyledSpriteTypes::default(),
        }
    }
}

/// The largest pixel values a tool accepts. Every other unit has the same range in both tools.
struct PixelLimits {
    size: u16,
    distance: u16,
    /// How far a pattern can be moved either way. Mass FX takes any offset.
    pattern_offset: i16,
}

const MASS_FX_LIMITS: PixelLimits = PixelLimits {
    size: MAX_SIZE_PX,
    distance: MAX_DISTANCE_PX,
    pattern_offset: i16::MAX,
};

const ICON_FX_LIMITS: PixelLimits = PixelLimits {
    size: ICON_FX_MAX_PX,
    distance: ICON_FX_MAX_PX,
    pattern_offset: ICON_FX_MAX_PX as i16,
};

/// `options` with every value of its style inside Photoshop's ranges, or why it cannot run.
pub fn normalize_options(options: MassFxOptions) -> Result<MassFxOptions, &'static str> {
    normalize_within(options, &MASS_FX_LIMITS)
}

/// [`normalize_options`] for Icon FX: a pixel value above [`ICON_FX_MAX_PX`], which a style saved
/// before that limit can hold, becomes the limit.
pub fn normalize_icon_fx_options(options: MassFxOptions) -> Result<MassFxOptions, &'static str> {
    normalize_within(options, &ICON_FX_LIMITS)
}

fn normalize_within(
    mut options: MassFxOptions,
    limits: &PixelLimits,
) -> Result<MassFxOptions, &'static str> {
    validate_style(&options.style)?;
    normalize_style_within(&mut options.style, limits);
    Ok(options)
}

/// Why a style cannot be applied.
pub fn validate_style(style: &MassFxStyle) -> Result<(), &'static str> {
    for kind in EffectKind::ALL {
        let count = style
            .effects
            .iter()
            .filter(|effect| effect.kind() == kind)
            .count();
        if count > kind.max_instances() {
            return Err("mass fx style holds more instances of an effect than Photoshop allows");
        }
    }
    Ok(())
}

fn clamp_angle(angle: i16) -> i16 {
    // Photoshop shows -180 to 180; any whole turn more is the same direction.
    let wrapped = (i32::from(angle) + 180).rem_euclid(360) - 180;
    wrapped as i16
}

fn normalize_contour(contour: &mut Contour) {
    if contour.preset != ContourPreset::Custom {
        contour.points.clear();
        return;
    }
    contour.points.sort_by_key(|point| point.x);
    contour.points.dedup_by_key(|point| point.x);
    if contour.points.len() < 2 {
        *contour = Contour::default();
    }
}

fn normalize_gradient(gradient: &mut Gradient) {
    gradient.smoothness = gradient.smoothness.min(100);
    for stop in &mut gradient.color_stops {
        stop.location = stop.location.min(100);
        stop.midpoint = stop.midpoint.clamp(5, 95);
    }
    for stop in &mut gradient.opacity_stops {
        stop.location = stop.location.min(100);
        stop.midpoint = stop.midpoint.clamp(5, 95);
        stop.opacity = stop.opacity.min(100);
    }
    // Stable: two stops at one location are a hard edge and keep their order.
    gradient.color_stops.sort_by_key(|stop| stop.location);
    gradient.opacity_stops.sort_by_key(|stop| stop.location);
    if gradient.color_stops.is_empty() {
        gradient.color_stops = Gradient::default().color_stops;
    }
    if gradient.opacity_stops.is_empty() {
        gradient.opacity_stops = Gradient::default().opacity_stops;
    }
}

fn normalize_gradient_fill(fill: &mut GradientFill) {
    normalize_gradient(&mut fill.gradient);
    fill.angle = clamp_angle(fill.angle);
    fill.scale = fill.scale.clamp(10, 150);
    fill.offset_x = fill.offset_x.clamp(-100, 100);
    fill.offset_y = fill.offset_y.clamp(-100, 100);
}

fn normalize_pattern_fill(fill: &mut PatternFill, limits: &PixelLimits) {
    fill.angle = clamp_angle(fill.angle);
    fill.scale = fill.scale.clamp(1, 1000);
    let furthest = limits.pattern_offset;
    fill.offset_x = fill.offset_x.clamp(-furthest, furthest);
    fill.offset_y = fill.offset_y.clamp(-furthest, furthest);
    if fill.pattern != PatternKind::Custom {
        fill.custom_id.clear();
    }
}

fn normalize_shadow(effect: &mut ShadowEffect, limits: &PixelLimits) {
    effect.opacity = effect.opacity.min(100);
    effect.angle = clamp_angle(effect.angle);
    effect.distance = effect.distance.min(limits.distance);
    effect.spread = effect.spread.min(100);
    effect.size = effect.size.min(limits.size);
    effect.noise = effect.noise.min(100);
    normalize_contour(&mut effect.contour);
}

fn normalize_glow(effect: &mut GlowEffect, limits: &PixelLimits) {
    effect.opacity = effect.opacity.min(100);
    effect.noise = effect.noise.min(100);
    effect.spread = effect.spread.min(100);
    effect.size = effect.size.min(limits.size);
    effect.range = effect.range.clamp(1, 100);
    effect.jitter = effect.jitter.min(100);
    normalize_gradient(&mut effect.gradient);
    normalize_contour(&mut effect.contour);
}

/// Brings every value of `style` into the range Photoshop's dialog allows.
#[cfg(test)]
pub fn normalize_style(style: &mut MassFxStyle) {
    normalize_style_within(style, &MASS_FX_LIMITS);
}

fn normalize_style_within(style: &mut MassFxStyle, limits: &PixelLimits) {
    style.blending.opacity = style.blending.opacity.min(100);
    style.blending.fill_opacity = style.blending.fill_opacity.min(100);
    style.global_light.angle = clamp_angle(style.global_light.angle);
    style.global_light.altitude = style.global_light.altitude.min(90);
    for effect in &mut style.effects {
        match effect {
            Effect::DropShadow(effect) | Effect::InnerShadow(effect) => {
                normalize_shadow(effect, limits);
            }
            Effect::OuterGlow(effect) | Effect::InnerGlow(effect) => normalize_glow(effect, limits),
            Effect::BevelEmboss(effect) => {
                effect.depth = effect.depth.clamp(1, 1000);
                effect.size = effect.size.min(limits.size);
                effect.soften = effect.soften.min(16);
                effect.angle = clamp_angle(effect.angle);
                effect.altitude = effect.altitude.min(90);
                effect.highlight_opacity = effect.highlight_opacity.min(100);
                effect.shadow_opacity = effect.shadow_opacity.min(100);
                effect.contour_range = effect.contour_range.clamp(1, 100);
                effect.texture_depth = effect.texture_depth.clamp(-1000, 1000);
                normalize_contour(&mut effect.gloss_contour);
                normalize_contour(&mut effect.contour);
                normalize_pattern_fill(&mut effect.texture, limits);
            }
            Effect::Satin(effect) => {
                effect.opacity = effect.opacity.min(100);
                effect.angle = clamp_angle(effect.angle);
                effect.distance = effect.distance.clamp(1, limits.size);
                effect.size = effect.size.min(limits.size);
                normalize_contour(&mut effect.contour);
            }
            Effect::ColorOverlay(effect) => effect.opacity = effect.opacity.min(100),
            Effect::GradientOverlay(effect) => {
                effect.opacity = effect.opacity.min(100);
                normalize_gradient_fill(&mut effect.fill);
            }
            Effect::PatternOverlay(effect) => {
                effect.opacity = effect.opacity.min(100);
                normalize_pattern_fill(&mut effect.fill, limits);
            }
            Effect::Stroke(effect) => {
                effect.size = effect.size.clamp(1, limits.size);
                effect.opacity = effect.opacity.min(100);
                normalize_gradient_fill(&mut effect.gradient);
                normalize_pattern_fill(&mut effect.pattern, limits);
            }
        }
    }
}
