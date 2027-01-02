//! What the commands call: one open pack at a time, its previews and its exports.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use serde::{Deserialize, Serialize};

use super::export::{self, ExportFormat, ExportSize};
use super::options::ShowcaseOptions;
use super::render;
use super::scan::{self, Scan, ScanProgress, ScanSummary};
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::image_io::rgba_png_data_url;
use crate::core::safe_fs::parse_user_absolute_path;

/// Widest preview, and its most pixels: a full sheet is narrow and high.
const PREVIEW_WIDTH: f32 = 1280.0;
const PREVIEW_PIXELS: f32 = 4_000_000.0;

/// The pack the Showcase page has open.
#[derive(Default)]
pub struct ShowcaseSession {
    scan: Mutex<Option<Arc<Scan>>>,
    /// Counts the scans and cancels. A scan goes on while the number is its own.
    turn: AtomicU64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowcasePreview {
    pub data_url: String,
    /// The sizes the picture can be exported in, the plain one first.
    pub sizes: Vec<ExportSize>,
    /// The blurred background was asked for, and the pack has none to blur.
    pub lacks_pack_background: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowcaseExportRequest {
    /// The answer of the save dialog.
    pub dest: String,
    pub format: ExportFormat,
    /// One of the sizes of the preview, in percent.
    pub scale: u32,
    pub options: ShowcaseOptions,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowcaseExported {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

impl ShowcaseSession {
    /// Reads a pack and keeps its art for the previews. A scan that is still running is given up.
    pub fn scan(
        &self,
        pack_dir: &str,
        layout: Option<&GameFilesLayout>,
        on_progress: &(dyn Fn(ScanProgress) + Sync),
    ) -> Result<ScanSummary, AppError> {
        let pack = parse_user_absolute_path(pack_dir)?;
        if !pack.is_dir() {
            return Err(AppError::InvalidPath("pack directory does not exist"));
        }
        let own = self.turn.fetch_add(1, Ordering::SeqCst) + 1;
        let cancelled = || self.turn.load(Ordering::SeqCst) != own;
        // The art of the last pack is let go first, so that two are never kept.
        self.put(None);
        let scan = scan::scan(&pack, layout, &cancelled, on_progress)?;
        let summary = scan.summary.clone();
        if cancelled() {
            return Err(AppError::Cancelled);
        }
        self.put(Some(Arc::new(scan)));
        Ok(summary)
    }

    /// Gives up a running scan.
    pub fn cancel(&self) {
        self.turn.fetch_add(1, Ordering::SeqCst);
    }

    /// Gives up a running scan and lets the art go.
    pub fn close(&self) {
        self.cancel();
        self.put(None);
    }

    fn put(&self, scan: Option<Arc<Scan>>) {
        *self.scan.lock().unwrap_or_else(PoisonError::into_inner) = scan;
    }

    fn open(&self) -> Result<Arc<Scan>, AppError> {
        self.scan
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
            .ok_or(AppError::InvalidOperation("no pack is open"))
    }

    pub fn preview(&self, options: ShowcaseOptions) -> Result<ShowcasePreview, AppError> {
        let scan = self.open()?;
        let options = options.cleaned();
        let layout = render::layout(&scan.art, &options);
        let scale = (PREVIEW_WIDTH / layout.width)
            .min((PREVIEW_PIXELS / (layout.width * layout.height)).sqrt())
            .min(1.0);
        let image = render::render(&scan.art, &options, &layout, scale)?;
        Ok(ShowcasePreview {
            data_url: rgba_png_data_url(&image)?,
            sizes: export::sizes(&layout),
            lacks_pack_background: render::lacks_pack_background(&scan.art, &options),
        })
    }

    pub fn export(&self, request: ShowcaseExportRequest) -> Result<ShowcaseExported, AppError> {
        let scan = self.open()?;
        let dest: PathBuf = export::destination(&request.dest, request.format, &scan.pack)?;
        let options = request.options.cleaned();
        let layout = render::layout(&scan.art, &options);
        let scale = export::checked_scale(&layout, request.scale)?;
        let image = render::render(&scan.art, &options, &layout, scale)?;
        let (width, height) = image.dimensions();
        let bytes = export::encode(&image, request.format)?;
        drop(image);
        export::save(&bytes, &dest)?;
        Ok(ShowcaseExported {
            path: dest.to_string_lossy().into_owned(),
            width,
            height,
            bytes: bytes.len() as u64,
        })
    }
}
