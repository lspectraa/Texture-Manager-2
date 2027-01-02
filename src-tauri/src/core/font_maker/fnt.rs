//! The `.fnt` file of a game font: what it holds, and how it is written.
//!
//! The layout is the one the game's own files have (docs/app/font-maker.md, 1.2): the text form
//! of an AngelCode bitmap font, one page, the fields in the same order and the same columns,
//! and the `letter` the game's files add to each character. The game reads `lineHeight`, the
//! page's size and file, each character's place, offsets and width, and the kerning pairs.

use std::fmt::Write;

/// One character of a font file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FntChar {
    pub id: u32,
    /// Where its picture is on the page, and how large.
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    /// From the pen to the picture's left edge, and from the top of the line to its top edge.
    pub xoffset: i32,
    pub yoffset: i32,
    /// From this character's pen to the next one's.
    pub xadvance: i32,
    /// Whether the line names the character, as the game's files do for all but the two
    /// entries that are only a width.
    pub named: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct FntKerning {
    pub first: u32,
    pub second: u32,
    pub amount: i32,
}

/// A font file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FntFile {
    pub face: String,
    /// The font size, in pixels of this file's quality.
    pub size: i32,
    pub bold: bool,
    pub italic: bool,
    /// The clear pixels between two pictures on the page.
    pub spacing: u32,
    pub line_height: i32,
    /// From the top of the line to the baseline.
    pub base: i32,
    pub scale_w: u32,
    pub scale_h: u32,
    /// The page's file, beside the font file.
    pub page_file: String,
    pub chars: Vec<FntChar>,
    pub kernings: Vec<FntKerning>,
}

/// A name inside quotes: without the quote that would end it and without a line break.
fn quoted(text: &str) -> String {
    text.chars()
        .filter(|character| *character != '"' && !character.is_control())
        .collect()
}

/// What the game's files write after `letter=`: the character, or `space`.
fn letter(id: u32) -> String {
    match char::from_u32(id) {
        Some(' ') => "space".to_string(),
        Some(character) if !character.is_control() => character.to_string(),
        _ => String::new(),
    }
}

impl FntFile {
    /// The file as text: lines end with a line feed, and the text is UTF-8.
    pub fn to_text(&self) -> String {
        let mut out = String::with_capacity(128 * (self.chars.len() + 4));
        let _ = writeln!(
            out,
            r#"info face="{}" size={} bold={} italic={} charset="" unicode=0 stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing={},{}"#,
            quoted(&self.face),
            self.size,
            u8::from(self.bold),
            u8::from(self.italic),
            self.spacing,
            self.spacing
        );
        let _ = writeln!(
            out,
            "common lineHeight={} base={} scaleW={} scaleH={} pages=1 packed=0",
            self.line_height, self.base, self.scale_w, self.scale_h
        );
        let _ = writeln!(out, r#"page id=0 file="{}""#, quoted(&self.page_file));
        let _ = writeln!(out, "chars count={}", self.chars.len());
        for entry in &self.chars {
            let _ = write!(
                out,
                "char id={:<7}x={:<6}y={:<6}width={:<6}height={:<6}xoffset={:<6}yoffset={:<6}xadvance={:<6}page=0 chnl=0",
                entry.id,
                entry.x,
                entry.y,
                entry.width,
                entry.height,
                entry.xoffset,
                entry.yoffset,
                entry.xadvance
            );
            if entry.named {
                let _ = write!(out, r#" letter="{}""#, letter(entry.id));
            }
            out.push('\n');
        }
        let _ = writeln!(out, "kernings count={}", self.kernings.len());
        for pair in &self.kernings {
            let _ = writeln!(
                out,
                "kerning first={} second={} amount={}",
                pair.first, pair.second, pair.amount
            );
        }
        out
    }

    #[cfg(test)]
    pub fn char(&self, id: u32) -> Option<&FntChar> {
        self.chars.iter().find(|entry| entry.id == id)
    }

    /// How much the second character of a pair moves.
    #[cfg(test)]
    pub fn kerning(&self, first: u32, second: u32) -> i32 {
        self.kernings
            .binary_search_by_key(&(first, second), |pair| (pair.first, pair.second))
            .map_or(0, |at| self.kernings[at].amount)
    }
}

/// Reads a font file the way the game does, for the tests: what was written is what the game
/// would find.
#[cfg(test)]
pub(super) mod reader {
    use super::{FntChar, FntFile, FntKerning};

    /// The value of `key=` in a line: up to the next space, or between quotes.
    fn value<'a>(line: &'a str, key: &str) -> Option<&'a str> {
        let mut from = 0;
        loop {
            let at = from + line[from..].find(key)?;
            let after = at + key.len();
            let begins = at == 0 || line.as_bytes()[at - 1] == b' ';
            if begins && line[after..].starts_with('=') {
                let rest = &line[after + 1..];
                return Some(match rest.strip_prefix('"') {
                    // `letter="""` is a quote mark between quotes.
                    Some(inside) if inside.starts_with("\"\"") => "\"",
                    Some(inside) => &inside[..inside.find('"')?],
                    None => rest.split(' ').next()?,
                });
            }
            from = after;
        }
    }

    fn number<T: std::str::FromStr>(line: &str, key: &str) -> Result<T, String> {
        let text = value(line, key).ok_or_else(|| format!("no {key} in: {line}"))?;
        text.parse()
            .map_err(|_| format!("{key} is not a number in: {line}"))
    }

    /// The file, or the first thing that is wrong with it.
    pub fn read(text: &str) -> Result<FntFile, String> {
        let mut file = FntFile {
            face: String::new(),
            size: 0,
            bold: false,
            italic: false,
            spacing: 0,
            line_height: 0,
            base: 0,
            scale_w: 0,
            scale_h: 0,
            page_file: String::new(),
            chars: Vec::new(),
            kernings: Vec::new(),
        };
        let (mut chars_declared, mut kernings_declared, mut pages) = (None, None, 0);
        for line in text.lines() {
            // The game tells the lines apart by how they begin, in this order.
            if line.starts_with("info face") {
                file.face = value(line, "face").ok_or("no face")?.to_string();
                file.size = number(line, "size")?;
                file.bold = number::<u8>(line, "bold")? != 0;
                file.italic = number::<u8>(line, "italic")? != 0;
                let padding = value(line, "padding").ok_or("no padding")?;
                if padding != "0,0,0,0" {
                    return Err(format!("padding is {padding}"));
                }
                let spacing = value(line, "spacing").ok_or("no spacing")?;
                let (across, down) = spacing.split_once(',').ok_or("spacing is not a pair")?;
                if across != down {
                    return Err(format!("spacing is {spacing}"));
                }
                file.spacing = across.parse().map_err(|_| "spacing is not a number")?;
            } else if line.starts_with("common lineHeight") {
                file.line_height = number(line, "lineHeight")?;
                file.base = number(line, "base")?;
                file.scale_w = number(line, "scaleW")?;
                file.scale_h = number(line, "scaleH")?;
                if number::<u32>(line, "pages")? != 1 {
                    return Err("the game reads one page".to_string());
                }
            } else if line.starts_with("page id") {
                if number::<u32>(line, "id")? != 0 {
                    return Err("the page is not page 0".to_string());
                }
                file.page_file = value(line, "file").ok_or("no page file")?.to_string();
                pages += 1;
            } else if line.starts_with("chars c") {
                chars_declared = Some(number::<usize>(line, "count")?);
            } else if line.starts_with("char") {
                if number::<u32>(line, "page")? != 0 {
                    return Err(format!("a character is not on page 0: {line}"));
                }
                file.chars.push(FntChar {
                    id: number(line, "id")?,
                    x: number(line, "x")?,
                    y: number(line, "y")?,
                    width: number(line, "width")?,
                    height: number(line, "height")?,
                    xoffset: number(line, "xoffset")?,
                    yoffset: number(line, "yoffset")?,
                    xadvance: number(line, "xadvance")?,
                    named: value(line, "letter").is_some(),
                });
            } else if line.starts_with("kernings count") {
                kernings_declared = Some(number::<usize>(line, "count")?);
            } else if line.starts_with("kerning first") {
                file.kernings.push(FntKerning {
                    first: number(line, "first")?,
                    second: number(line, "second")?,
                    amount: number(line, "amount")?,
                });
            } else if !line.trim().is_empty() {
                return Err(format!("a line the game does not know: {line}"));
            }
        }
        if pages != 1 {
            return Err(format!("{pages} page lines"));
        }
        if chars_declared != Some(file.chars.len()) {
            return Err(format!(
                "chars count is {chars_declared:?} for {} characters",
                file.chars.len()
            ));
        }
        if kernings_declared.is_some_and(|count| count != file.kernings.len()) {
            return Err(format!(
                "kernings count is {kernings_declared:?} for {} pairs",
                file.kernings.len()
            ));
        }
        Ok(file)
    }
}

#[cfg(test)]
mod tests {
    use super::reader::read;
    use super::*;

    fn sample() -> FntFile {
        let named = |id: u32, x: u32, width: u32, xoffset: i32| FntChar {
            id,
            x,
            y: 1,
            width,
            height: if width == 0 { 0 } else { 30 },
            xoffset,
            yoffset: if width == 0 { 0 } else { 7 },
            xadvance: 21,
            named: true,
        };
        FntFile {
            face: "My \"Fine\" Font".to_string(),
            size: 32,
            bold: true,
            italic: false,
            spacing: 2,
            line_height: 35,
            base: 26,
            scale_w: 256,
            scale_h: 128,
            page_file: "bigFont.png".to_string(),
            chars: vec![
                named(32, 0, 0, 0),
                named(34, 1, 12, -1),
                named(65, 15, 24, 0),
                named(8226, 41, 10, 3),
                FntChar {
                    id: 127,
                    x: 0,
                    y: 0,
                    width: 0,
                    height: 0,
                    xoffset: 21,
                    yoffset: 17,
                    xadvance: 42,
                    named: false,
                },
            ],
            kernings: vec![
                FntKerning {
                    first: 65,
                    second: 34,
                    amount: -3,
                },
                FntKerning {
                    first: 65,
                    second: 65,
                    amount: 1,
                },
            ],
        }
    }

    #[test]
    fn the_file_is_written_in_the_layout_of_the_games_own() {
        let text = sample().to_text();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(
            lines[0],
            r#"info face="My Fine Font" size=32 bold=1 italic=0 charset="" unicode=0 stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=2,2"#
        );
        assert_eq!(
            lines[1],
            "common lineHeight=35 base=26 scaleW=256 scaleH=128 pages=1 packed=0"
        );
        assert_eq!(lines[2], r#"page id=0 file="bigFont.png""#);
        assert_eq!(lines[3], "chars count=5");
        assert_eq!(
            lines[4],
            r#"char id=32     x=0     y=1     width=0     height=0     xoffset=0     yoffset=0     xadvance=21    page=0 chnl=0 letter="space""#
        );
        assert_eq!(
            lines[5],
            r#"char id=34     x=1     y=1     width=12    height=30    xoffset=-1    yoffset=7     xadvance=21    page=0 chnl=0 letter=""""#
        );
        assert!(lines[6].ends_with(r#"letter="A""#), "{}", lines[6]);
        assert!(lines[7].starts_with("char id=8226   x=41 "), "{}", lines[7]);
        assert!(lines[7].ends_with("letter=\"\u{2022}\""), "{}", lines[7]);
        assert!(
            lines[8].ends_with("xadvance=42    page=0 chnl=0"),
            "{}",
            lines[8]
        );
        assert_eq!(lines[9], "kernings count=2");
        assert_eq!(lines[10], "kerning first=65 second=34 amount=-3");
        assert_eq!(lines[11], "kerning first=65 second=65 amount=1");
        assert_eq!(lines.len(), 12);
        assert!(text.ends_with('\n') && !text.contains('\r'));
    }

    #[test]
    fn what_is_written_is_read_back_the_same() {
        let mut file = sample();
        let back = read(&file.to_text()).expect("read");
        // The name loses the quotes that would end it.
        file.face = "My Fine Font".to_string();
        assert_eq!(back, file);
        assert_eq!(read(&back.to_text()).expect("read again"), back);
        // A font without kerning still has its line, as the game's fonts do.
        file.kernings.clear();
        let text = file.to_text();
        assert!(text.ends_with("kernings count=0\n"));
        assert_eq!(read(&text).expect("read"), file);
        assert_eq!(file.char(65).map(|entry| entry.x), Some(15));
        assert_eq!(sample().kerning(65, 34), -3);
        assert_eq!(sample().kerning(34, 65), 0);
    }

    #[test]
    fn a_file_the_game_could_not_use_is_not_read() {
        let good = sample().to_text();
        for (from, to) in [
            ("pages=1", "pages=2"),
            ("chars count=5", "chars count=6"),
            ("kernings count=2", "kernings count=3"),
            ("page id=0", "page id=1"),
            ("page=0 chnl=0 letter=\"A\"", "page=1 chnl=0 letter=\"A\""),
            ("padding=0,0,0,0", "padding=1,1,1,1"),
            ("xadvance=42", "xadvance=wide"),
        ] {
            assert!(good.contains(from), "{from}");
            assert!(read(&good.replacen(from, to, 1)).is_err(), "{to}");
        }
        assert!(read("").is_err());
        assert!(read(&format!("{good}glyph id=1\n")).is_err());
    }
}
