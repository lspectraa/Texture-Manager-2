# Font Maker

Font Maker (nav id `fontMaker`, desktop only) turns a font installed on the computer into the bitmap font files Geometry Dash reads: a text `.fnt` and a `.png` page for each quality. It follows the workflow of libGDX Hiero (font, size, effects, preview, export) and draws its effects with the app's layer-style engine (`core::mass_fx`).

Part 1 is what the game expects, measured on the game's own font files (tm2-028, 2027-01-01). Parts 2 to 4 are what the tool does with it.

The measurements were made on the 62 font slots of a Steam macOS install (372 `.fnt`/`.png` files plus the `GJ_FontSheet` sheets) and on the 62 `.fnt` files of the community packs in the test-pack folder. Nothing of those files is in this repository: only numbers, field names and code points.

## 1. What Geometry Dash expects

### 1.1 Slots and files

| Slot | Used for | Files |
|---|---|---|
| `bigFont` | The main font of menus and buttons; "Font 0" of a text object in the editor | `bigFont.fnt`, `bigFont.png`, and the same with `-hd` and `-uhd` |
| `goldFont` | Gold headings and titles | `goldFont…` |
| `chatFont` | Small running text: comments, descriptions, input fields | `chatFont…` |
| `gjFont01` to `gjFont59` | Fonts 1 to 59 of a text object in the editor | `gjFont01…` to `gjFont59…` |

- A slot is six files: `<slot>.fnt` + `<slot>.png` (low), `<slot>-hd.fnt` + `<slot>-hd.png` (medium), `<slot>-uhd.fnt` + `<slot>-uhd.png` (high). The game loads the `.fnt` of the quality it runs at, and the `.fnt` names its own page.
- A pack replaces a slot by shipping those files under the same names. A quality the pack leaves out keeps the game's font at that quality.
- The community packs surveyed ship only `bigFont`, `goldFont` and `chatFont`, and only `-uhd` (13, 13 and 10 files) and `-hd` (10, 8 and 8). None ships a low file or a `gjFontNN`.
- `GJ_FontSheet` (`.plist` + `.png`, three qualities) is not a font. It is a sprite sheet of 60 thumbnails, `font00Preview.png` to `font59Preview.png`, that the editor's font picker shows. A pack that replaces `gjFont07` still shows the game's thumbnail for font 7 unless it also replaces that sprite. Font Maker does not write this sheet.

### 1.2 The `.fnt` file

Text AngelCode BMFont. Every game file is UTF-8 without a byte order mark, has LF line ends, ends with one newline and has no empty line. One record per line, a tag followed by `key=value` pairs separated by spaces, in this order:

| Line | Fields, in order | Values in the game's files |
|---|---|---|
| `info` | `face` (quoted), `size`, `bold`, `italic`, `charset` (quoted), `unicode`, `stretchH`, `smooth`, `aa`, `padding` (four numbers), `spacing` (two numbers) | `charset=""`, `unicode=0`, `stretchH=100`, `smooth=1`, `aa=1`, `padding=0,0,0,0` in all 186 files. `italic=0` in all; `bold=1` in 6 slots. `spacing` is `0,0`, `1,1` or `2,2` |
| `common` | `lineHeight`, `base`, `scaleW`, `scaleH`, `pages`, `packed` | `pages=1`, `packed=0` in all files. `scaleW`/`scaleH` equal the size of the PNG |
| `page` | `id`, `file` (quoted) | One line, `id=0`, `file` is the PNG of the same slot and quality |
| `chars` | `count` | The number of `char` lines that follow; it is right in all files |
| `char` | `id`, `x`, `y`, `width`, `height`, `xoffset`, `yoffset`, `xadvance`, `page`, `chnl`, `letter` (quoted) | `page=0`, `chnl=0`. Numbers are padded with spaces to a column (`id` to 7 characters, the others to 6) |
| `kernings` | `count` | Present in 173 files, missing in 13 (gjFont04, 05, 09 and 34 at every quality, gjFont11 at HD). 36 slots have the line with `count=0` at every quality; 22 slots have pairs |
| `kerning` | `first`, `second`, `amount` | One line per pair |

An example of the layout with invented numbers:

```
char id=65     x=10    y=20    width=30    height=40    xoffset=-1    yoffset=5     xadvance=28    page=0 chnl=0 letter="A"
kerning first=65 second=86 amount=-3
```

Details that matter when writing one:

- **`letter`** is not part of AngelCode's format (Glyph Designer writes it). It holds the character, `space` for id 32, and a bare quote for id 34, which makes that value three quote marks in a row. In `chatFont` most values are junk (runs of several characters). Two entries of `bigFont` and of `chatFont` have no `letter` at all. The game does not read it.
- **`base`** is not the baseline in the game's files: `bigFont` says 20 of a 35 pixel line while its capitals end at about 30. The game does not read it.
- **`xoffset=-0`** and `yoffset=-0` appear 416 times in 49 files, 95 of them in `bigFont.fnt`. They read as 0.
- **The order of `char` lines** is by id in every file but those of `bigFont` and `chatFont`, which end with ids 127 and 30 after 8226.
- **`kernings count`** is wrong in `gjFont57` (it says 445, 517 and 520; the files have 199, 230 and 232 pairs). The game does not read the count.
- **Kerning amounts** go from -6 to 1 in `bigFont.fnt` (SD), -23 to 3 at UHD. Pairs are between ids 47 and 122 in `bigFont` and `goldFont`; `chatFont` also has pairs with accented and Greek letters.

### 1.3 How the game reads it

Geometry Dash is built on cocos2d-x 2.2. Its open-source reader (`CCBMFontConfiguration` in `CCLabelBMFont.cpp`, branch `v2`) does the following; this was read in that source, not observed in the game:

- A line counts by how it **starts**: `info face`, `common lineHeight`, `page id`, `chars c`, `char`, `kerning first`. So `face` must be the first field of `info`, `lineHeight` the first of `common`, `id` the first of `page` and `first` the first of `kerning`.
- From `info` it reads `padding`. From `common` it reads `lineHeight`, and checks that `scaleW` and `scaleH` are within the largest texture and that **`pages` is 1**. A second page cannot be used.
- From `page` it checks `id` is 0 and takes `file`, which it looks for **beside the `.fnt`**.
- From `char` it reads `id`, `x`, `y`, `width`, `height`, `xoffset`, `yoffset`, `xadvance`, each by searching the line for `name=`. `page`, `chnl` and `letter` are not read. `id` is an unsigned number and the text is handled as 16-bit units, so ids up to 65535 work.
- From `kerning` it reads `first`, `second`, `amount`. `base`, `chars count` and `kernings count` are never read.
- Drawing: the pen starts at 0. A glyph's left edge is at `pen + xoffset + kerning`, its top edge `yoffset` below the top of the line, and the pen moves by `xadvance + kerning`. A line is `lineHeight` high. All of these are pixels of the file's quality; the game divides by 1, 2 or 4 to get its own units, so a label is `lineHeight / scale` units high.
- A character that has no `char` line is skipped: it draws nothing and does not move the pen.

### 1.4 SD, HD and UHD

The three qualities of a slot are three separate renders, not one scaled picture.

- `size` doubles from HD to UHD in all 62 slots, and from SD to HD in 38 of the 56 slots whose SD font is not a copy (see 1.6); in the other 18 the SD size is 0.42 to 0.51 of the HD size. Examples: `bigFont` 32/64/128, `goldFont` 24/48/96, `chatFont` 14/28/56.
- `xadvance` doubles (the median ratio over those slots is 2.00 for both steps).
- `lineHeight` and glyph heights grow a little less than twice: medians 1.93 and 1.97 for the line, 1.89 and 1.95 for the glyphs. `bigFont` is 35/67/130. The reason is the outline and the shadow, which are not four times as thick at UHD as at SD (the outline of `bigFont` is about 4.5 pixels at UHD and a little over 1 at SD).
- Kerning amounts scale with the size, and small pairs vanish at SD: `goldFont` has 493 pairs at SD and 506 at HD and UHD; `chatFont` 86, 157 and 211.
- `padding` is `0,0,0,0` everywhere. `spacing` is the gap between glyphs on the page and can differ between the qualities of one slot: `bigFont` 2/1/1, `chatFont` 2/2/2, and `0,0` in 57 SD, 52 HD and 45 UHD files. The smallest gap actually measured between two glyph boxes equals `spacing` in every file.

### 1.5 The pages

| Quality | Page size | Exceptions |
|---|---|---|
| SD | 256 x 256 | `bigFont` 512 x 256, `chatFont` 256 x 512, and the six copies of 1.6 at 1024 x 1024 |
| HD | 512 x 512 | `chatFont` 1024 x 512 |
| UHD | 1024 x 1024 | none |

Every page is a power of two on both sides, an 8-bit RGBA PNG with straight alpha, not interlaced. Clear pixels are black with alpha 0 in 178 of the 186 pages (the other eight keep color under alpha 0). No glyph boxes overlap.

### 1.6 Surprises

- **Six slots ship their UHD font as the SD font.** `gjFont20`, `21`, `28`, `31`, `32` and `34`: the SD `.png` is byte for byte the UHD one, and the SD `.fnt` differs from the UHD one only in the `page` line. Their SD metrics are four times too large.
- **Thirteen SD files place glyphs past the bottom of the page.** `gjFont18`, `22`, `24`, `25`, `38`, `39`, `41`, `43`, `44`, `45`, `51`, `52`, `56`: one to seven small glyphs (quotes, comma, hyphen, period, underscore, tilde, bullet) have a box that reaches 1 to 14 pixels below a 256 pixel page, one of them starting at y = 256. No HD or UHD file does this.
- **`gjFont11-hd`** has a `lineHeight` of 90 between 33 (SD) and 129 (UHD), and no `kernings` line.
- **Ids 30 and 127** in `bigFont` and `chatFont` draw nothing (`width=0`, `height=0`, `x=0`, `y=0`) but have an advance far wider than a letter (`bigFont` SD: 54 and 46 against 21.5 for an average capital; `chatFont` SD: 22 and 18) and an `xoffset` of half that advance. They are advance-only entries. What the game uses them for was not found out.
- **Id 8226** (the bullet) is in every slot but `gjFont48`, and is the only id above 127 outside `chatFont`.
- **Only 29 of the 59 `gjFontNN` have every printable ASCII character**, and 20 have no lower-case letters at all (sets B, D, E, F and G below). The three qualities of a slot always have the same characters.
- **Every font but `chatFont` has its look baked in.** The glyphs are pictures, not plain letters: `bigFont` and all `gjFontNN` are near-white (`#F9FFFF`) with a black outline and a soft shadow to the lower right; `goldFont` is a gradient from orange (`#FD9F0A`, top) to yellow (`#FFE348`, bottom) with the same outline and shadow. cocos2d-x tints a label by multiplying its pixels with a color, which a white fill takes unchanged. `chatFont` is plain white with no outline.
- **Negative `spacing` and non-zero `padding` are not in the game's files.** They come from Hiero, which the community packs were made with (`padding=3,3,3,3 spacing=-2,-2`, CRLF line ends, an entry for id 10). The game reads those too.

### 1.7 Measured looks (UHD pixels)

| | `bigFont` | `goldFont` | `chatFont` | `gjFontNN` (median, range) |
|---|---|---|---|---|
| `size` | 128 | 96 | 56 | 128 (60 to 180) |
| `lineHeight` | 130 | 104 | 65 | 150 (102 to 218) |
| Height of a capital, fill only | 78 | 63 | 41 | about 85 (76 to 100 in 9 sampled) |
| Box of `H`: height, `yoffset` | 103, 24 | 83, 21 | 41, 16 | 116, 17 |
| Advance of `H`, of the space | 93, 60 | 70, 45 | 40, 16 | 77, 36 |
| Outline | black, 4 to 5 | black, 3 | none | black, 3 to 4 |
| Shadow, to the lower right | black at 40 %. Past the outline it keeps that shade for about 3 pixels and fades over about 5 more (8 to 9 in all), the same to the right and below. None to the left or above | black at 29 %. Full shade for about 2 pixels, a fade over about 4 more (6 to 7 in all). None to the left or above | none | as `bigFont` |
| Line height / capital height | 1.67 | 1.65 | 1.59 | |
| Middle of a capital, from the top of the line | 56 % | 58 % | 56 % | |

The last two rows are what keeps text where the game's layouts expect it: the line is about 1.6 times as high as a capital, and a capital sits a little below the middle of the line.

The shadow is the letter with its outline, moved as far down as to the right (about 6 pixels each way in `bigFont`, 4 in `goldFont`) and blurred a little. Read along a row to the right of an `H` in the UHD pages, the alpha past the outline is 102, 102, 98, 88, 66, 39, 17, 4 in `bigFont` and 73, 64, 47, 26, 10, 2 in `goldFont`.

### 1.8 Character sets

Code points, decimal. Set P is the game's ASCII plus the bullet and the two advance-only entries.

| Set | Characters | Code points | Slots |
|---|---|---|---|
| A | 96 | 32-126, 8226 | goldFont, gjFont12, 13, 15, 18, 20, 21, 22, 24, 25, 26, 30, 32, 35, 36, 38, 39, 41, 42, 43, 44, 45, 51, 52, 54, 55, 56, 57, 58, 59 |
| B | 70 | 32-96, 123-126, 8226 | gjFont14, 16, 17, 23, 28, 29, 31, 33, 34, 37, 40, 46, 47, 49, 50, 53 |
| C | 93 | 32-35, 37-122, 124, 126, 8226 | gjFont06, 07 |
| D | 67 | 32-41, 43-96, 124, 126, 8226 | gjFont01 |
| E | 69 | 32-35, 37-96, 123-126, 8226 | gjFont10 |
| F | 69 | 32-93, 95-96, 123-126, 8226 | gjFont27 |
| G | 69 | 32-96, 123-126 | gjFont48 |
| H | 80 | 32-34, 37-39, 43-46, 48-59, 61, 63, 65-90, 94-122, 8226 | gjFont11 |
| I | 83 | 32-33, 37-38, 40-41, 43-59, 61, 63, 65-91, 93-95, 97-122, 124, 8226 | gjFont02 |
| J | 87 | 32-35, 37-38, 40-63, 65-90, 94-122, 124, 8226 | gjFont09 |
| K | 88 | 32-46, 48-98, 100-105, 107-114, 116-119, 121, 124, 126, 8226 | gjFont03 |
| L | 89 | 32-35, 37-39, 43-90, 92, 94-123, 125-126, 8226 | gjFont04 |
| M | 93 | 32-41, 43-122, 124, 126, 8226 | gjFont08 |
| N | 95 | 32-94, 96-126, 8226 | gjFont05 |
| O | 95 | 32-125, 8226 | gjFont19 |
| P | 98 | 30, 32-127, 8226 | bigFont |
| Q | 634 | 30, 32-127, 161, 163, 165, 169, 171, 174, 176-179, 183, 187, 189, 191-383, 399, 416-417, 431-432, 536-539, 601, 902, 904-906, 908, 910-929, 931-974, 1024-1119, 1168-1171, 1178-1179, 1186-1187, 1198-1203, 1206-1207, 1210-1211, 1240-1241, 1250-1251, 1256-1257, 1262-1263, 7838, 7840-7929, 8211-8212, 8216-8218, 8220-8222, 8226, 8230, 8249-8250, 8361-8364, 8377-8378, 8381, 8470, 8482, 8592-8596, 8776, 8800, 9733-9734, 9825, 9829, 9834-9835, 10003-10007 | chatFont |

### 1.9 Every slot

`size`, `lineHeight`, `base` and the page are SD/HD/UHD. "no line" means the file has no `kernings` line.

| Slot | `face` | `size` | `lineHeight` | `base` | Page | `spacing` | Characters (set) | Kerning pairs |
|---|---|---|---|---|---|---|---|---|
| bigFont | Pusab | 32/64/128 | 35/67/130 | 20/39/78 | 512x256/512x512/1024x1024 | 2,2/1,1/1,1 | 98 (P) | 506/506/506 |
| goldFont | Pusab | 24/48/96 | 29/55/104 | 15/29/59 | 256x256/512x512/1024x1024 | 1,1/1,1/1,1 | 96 (A) | 493/506/506 |
| chatFont | Helvetica Neue | 14/28/56 | 17/33/65 | 14/27/55 | 256x512/1024x512/1024x1024 | 2,2/2,2/2,2 | 634 (Q) | 86/157/211 |
| gjFont01 | FONT01 | 34/68/136 | 47/89/175 | 34/69/138 | 256x256/512x512/1024x1024 | 0,0/1,1/1,1 | 67 (D) | 56/56/56 |
| gjFont02 | FONT02 | 26/62/124 | 34/67/132 | 21/50/99 | 256x256/512x512/1024x1024 | 0,0/1,1/2,2 | 83 (I) | 312/312/312 |
| gjFont03 | FONT03 | 28/60/120 | 38/78/153 | 26/56/111 | 256x256/512x512/1024x1024 | 0,0/0,0/2,2 | 88 (K) | 483/483/483 |
| gjFont04 | FONT04 | 24/50/100 | 30/63/125 | 25/51/103 | 256x256/512x512/1024x1024 | 0,0/1,1/2,2 | 89 (L) | no line/no line/no line |
| gjFont05 | FONT05 | 32/70/140 | 35/71/142 | 28/60/121 | 256x256/512x512/1024x1024 | 0,0/1,1/2,2 | 95 (N) | no line/no line/no line |
| gjFont06 | FONT06 | 29/64/128 | 38/79/155 | 27/60/121 | 256x256/512x512/1024x1024 | 0,0/0,0/2,2 | 93 (C) | 29/29/30 |
| gjFont07 | FONT07 | 30/64/128 | 35/73/146 | 31/66/131 | 256x256/512x512/1024x1024 | 0,0/1,1/2,2 | 93 (C) | 1627/1627/1627 |
| gjFont08 | FONT08 | 21/44/88 | 30/59/116 | 21/45/90 | 256x256/512x512/1024x1024 | 0,0/1,1/2,2 | 93 (M) | 6/6/6 |
| gjFont09 | FONT09 | 24/52/104 | 38/82/163 | 30/66/132 | 256x256/512x512/1024x1024 | 0,0/0,0/2,2 | 87 (J) | no line/no line/no line |
| gjFont10 | FONT10 | 31/62/124 | 39/75/147 | 23/46/93 | 256x256/512x512/1024x1024 | 1,1/1,1/2,2 | 69 (E) | 1/1/1 |
| gjFont11 | FONT11 | 29/57/114 | 33/90/129 | 25/57/98 | 256x256/512x512/1024x1024 | 1,1/0,0/2,2 | 80 (H) | 87/no line/87 |
| gjFont12 | Gargle | 30/60/120 | 38/72/144 | 28/56/113 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 83/83/83 |
| gjFont13 | Amatic | 33/66/132 | 40/77/151 | 33/66/132 | 256x256/512x512/1024x1024 | 0,0/0,0/1,1 | 96 (A) | 0/0/0 |
| gjFont14 | Cartwheel | 33/66/132 | 36/69/135 | 25/50/99 | 256x256/512x512/1024x1024 | 0,0/0,0/1,1 | 70 (B) | 61/181/290 |
| gjFont15 | MothproofScript | 28/57/114 | 41/83/165 | 31/63/126 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont16 | LEMON MILK | 29/58/116 | 40/77/154 | 32/64/128 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont17 | LEMON MILK | 29/58/116 | 40/77/154 | 32/64/128 | 256x256/512x512/1024x1024 | 0,0/0,0/1,1 | 70 (B) | 0/0/0 |
| gjFont18 | Minecraft | 30/60/120 | 38/72/141 | 25/50/101 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont19 | OptimusPrincepsSemiBold | 31/62/124 | 38/73/143 | 30/60/121 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 95 (O) | 1180/1522/1522 |
| gjFont20 | Autolova | 116/58/116 | 165/83/165 | 118/59/118 | 1024x1024/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 313/313/313 |
| gjFont21 | Karate | 114/57/114 | 141/72/141 | 92/46/92 | 1024x1024/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont22 | a Annyeong Haseyo | 34/68/136 | 42/81/159 | 26/52/104 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont23 | Ausweis Hollow | 35/70/140 | 39/75/148 | 26/52/105 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont24 | Gypsy Curse | 34/69/138 | 50/98/193 | 27/54/108 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont25 | Magic School Two | 34/69/138 | 50/101/203 | 35/72/144 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont26 | Old English Five | 23/46/92 | 39/79/158 | 34/69/138 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont27 | Yeah Papa | 40/80/160 | 45/87/171 | 30/60/120 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 69 (F) | 0/0/0 |
| gjFont28 | Ninja Naruto | 120/60/120 | 152/77/152 | 105/53/105 | 1024x1024/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont29 | Metal Lord | 35/70/140 | 45/86/169 | 33/65/130 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 299/299/299 |
| gjFont30 | Drip Drop | 33/67/134 | 41/80/158 | 31/63/127 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont31 | Electroharmonix | 136/68/136 | 163/82/163 | 131/65/131 | 1024x1024/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 212/192/212 |
| gjFont32 | Aladin | 136/68/136 | 167/83/167 | 123/62/123 | 1024x1024/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont33 | Creepster | 32/64/128 | 37/75/150 | 30/61/122 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 29/44/92 |
| gjFont34 | Call Of Ops Duty | 136/68/136 | 149/76/149 | 109/54/109 | 1024x1024/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | no line/no line/no line |
| gjFont35 | BlocParty | 45/90/180 | 40/77/151 | 28/56/112 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont36 | Astron Boy | 35/71/142 | 40/78/154 | 28/57/114 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont37 | Osaka-Sans Serif | 39/78/156 | 41/79/156 | 34/68/137 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont38 | Some Time Later | 33/67/134 | 54/109/218 | 44/89/178 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont39 | Fatboy Slim BLTC BRK | 29/58/116 | 37/73/147 | 29/59/117 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont40 | Moria Citadel | 30/61/122 | 39/76/152 | 31/64/127 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont41 | Rise of Kingdom | 33/66/132 | 38/73/144 | 25/50/99 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont42 | FantaisieArtistique | 34/68/136 | 39/74/145 | 29/58/117 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont43 | Edge of the Galaxy | 31/63/126 | 41/79/156 | 27/54/108 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont44 | Wash Your Hand | 34/68/136 | 36/68/133 | 28/57/113 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 13/13/13 |
| gjFont45 | Bitwise | 32/64/128 | 40/76/149 | 24/49/98 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont46 | Foul Fiend | 21/42/84 | 46/88/173 | 31/63/126 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont47 | Nandaka Western | 30/60/120 | 36/68/134 | 26/52/103 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont48 | Evil Empire | 34/68/136 | 39/75/148 | 32/64/129 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 69 (G) | 0/0/0 |
| gjFont49 | Comical Cartoon | 15/30/60 | 37/70/138 | 21/42/84 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 3645/4325/4496 |
| gjFont50 | Carton Six | 34/68/136 | 41/79/155 | 33/65/130 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont51 | aAssassinNinja | 28/56/112 | 38/72/142 | 24/48/97 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont52 | Public Pixel | 23/46/92 | 28/52/102 | 23/46/92 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont53 | New Walt Disney UI | 34/68/136 | 36/70/141 | 30/59/118 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 70 (B) | 0/0/0 |
| gjFont54 | Random 5 | 29/59/118 | 35/67/132 | 23/47/94 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont55 | Crafting Lesson | 34/68/136 | 39/75/148 | 36/72/144 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont56 | Game Of Squids | 28/56/112 | 41/78/154 | 39/79/157 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 2284/2424/2680 |
| gjFont57 | Monster Game | 30/60/120 | 40/77/151 | 22/45/90 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 199/230/232 |
| gjFont58 | Lo-Sumires | 39/78/156 | 37/70/138 | 30/61/121 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |
| gjFont59 | Gewtymol | 36/72/144 | 37/72/144 | 29/58/115 | 256x256/512x512/1024x1024 | 0,0/0,0/0,0 | 96 (A) | 0/0/0 |

## 2. What the tool makes

Code: `src-tauri/src/core/font_maker/`. Commands: `src-tauri/src/font_maker_commands.rs`. Desktop only ([[004-menu-maker-desktop-only-engine]]): the engine draws with `resvg`, `usvg` and `fontdb`, the crates Menu Maker's labels use. No crate was added for it.

### 2.1 A session

A session is the game fonts that are made together. A new one has `bigFont`, `goldFont` and `chatFont`, each with its starter preset. A level font (`gjFont01` to `gjFont59`) is in a session only when the user adds it, and only the fonts of the session are ever written.

Each font of a session (`FontEntry` in `config.rs`) has:

| Field | Meaning | Range |
|---|---|---|
| `slot` | The game font it becomes | The 62 names of 1.1, each at most once |
| `font` | Family, weight (100 to 900) and italic of a font installed on the computer | Never a path |
| `size` | Font size at UHD in pixels. HD is half, SD a quarter | 8 to 512 |
| `color` | The letters before any effect | RGB |
| `preset` | The starter preset it was last set to, if any | |
| `style` | The effects: a Mass FX style, in UHD pixels | What Mass FX accepts (`normalize_options`) |
| `sampleText` | The text of the Sample view | 300 characters, 6 lines |
| `letterSpacing` | Added to every advance, UHD pixels | -200 to 200 |
| `lineHeight` | The line as a percentage of the size, to a tenth | 50 to 300 |
| `baselineShift` | Moves the letters down in their line, UHD pixels | -300 to 300 |
| `extraCharacters` | Characters besides those of the slot | 2000 characters |

### 2.2 From a font to a game font

1. **The font** (`face.rs`): the list of installed families is Menu Maker's (`fontdb` reads the system's font folders). A family offers the weights and slants it has; a variable font offers the hundreds of its `wght` axis. The chosen face is drawn alone: `usvg` would fill in a character the face lacks from another font, so a character the font lacks is left out of the files and reported (`missing`) instead. There is no made-up bold or italic.
2. **The shapes** (`glyphs.rs`): the font is read once at 1000 units to the size. Each character gets its outline, its advance and its ink box. Kerning is measured for every pair of the characters 33 to 126: the width of the pair set together less the two advances; a pair that moves by less than a thousandth of the size is dropped. The shapes of the last eight fonts are kept in memory.
3. **The characters** (`slots.rs`, `charsets.rs`): a slot gets the characters the game's own file of that slot has (1.8), plus `extraCharacters`. Control characters, the line and paragraph separators, the byte order mark and code points above 65533 are not taken: the game reads text as 16-bit units.
4. **One quality** (`build.rs`): every character is drawn at the quality's size on a picture of its own, and the style is applied to it by `mass_fx::render::apply_style` with `pixel_scale` 1, 0.5 or 0.25, as Mass FX does for a sprite. The picture is then cut to what is not clear.
5. **The page** (`pack.rs`): one page, the smallest with power-of-two sides from 64 to 4096 that holds every picture in rows, tallest first, 2 clear pixels between them. A font that does not fit 4096 x 4096 is refused with a sentence that says so; there is never a second page (1.3).
6. **The `.fnt`** (`fnt.rs`): the fields, their order and their columns are those of the game's files (1.2), with `padding=0,0,0,0`, `spacing=2,2`, `pages=1`, `letter` on every character, LF line ends and one final newline. `face` is the family, `bold` is 1 from weight 600. Characters are in rising order of id. `bigFont` and `chatFont` end with the advance-only ids 127 and 30 (1.6), as wide for the size as the game's.

### 2.3 Metrics

All at the quality's pixels; `scale` is 1, 0.5 or 0.25.

| Value | How it is set |
|---|---|
| `size` | `size` of the font x `scale`, rounded |
| `lineHeight` | size x `lineHeight` % / 100, rounded. A preset's percentage gives the game's own line: 101.6 % of 128 is 130 (`bigFont`), 108.3 % of 96 is 104, 116.1 % of 56 is 65, 117.2 % of 128 is 150 (the median level font) |
| Baseline | `lineHeight` x the slot's capital middle + half the font's capital height + `baselineShift` x `scale`. The capital middle is measured on the game's font of the slot (73/130 for `bigFont`, 61/104 for `goldFont`, 36/65 for `chatFont`, 0.49 for a level font). The capital height is that of the first of `H I E X T Z` the font has. So the capitals of any font are centred where the game's are |
| `base` | The baseline. The game does not read it |
| `xadvance` | The font's advance + twice the widest outside stroke + `letterSpacing` x `scale`, rounded, never below 0. A centred stroke counts half, an inside one not at all. Shadows and glows add nothing: they fall over the next character, as in the game's fonts |
| `xoffset` | Where the picture's left edge is from the pen. The outline begins at the pen, so the letter is moved right by the stroke |
| `yoffset` | From the top of the line to the picture's top edge. It is negative when an effect or an accent reaches above the line |
| Kerning | The measured amount x the size, rounded; pairs that round to 0 are left out, so SD has fewer pairs than UHD, as in the game's files |

SD and HD are drawn from the same shapes as UHD and not scaled down from its page.

### 2.4 Starter presets

`presets.rs`. Numbers only: no font and no picture of the game. A preset sets size, letter color, line height and effects, and leaves the chosen font alone. That is why the presets are not saved styles: a saved style is effects only, belongs to the user and can be deleted (4.4). The effects of a preset become one with Save Style.

| Preset | Slot | Size | Line | Effects |
|---|---|---|---|---|
| `big` | `bigFont` | 128 | 101.6 % | Stroke: black, 5, outside. Drop shadow: black, 40 %, angle 135, distance 8, spread 56 %, size 9 |
| `gold` | `goldFont` | 96 | 108.3 % | Stroke: black, 3, outside. Gradient overlay: `#FD9F0A` at the top to `#FFE348` at the bottom, aligned with the layer. Drop shadow: black, 29 %, angle 135, distance 5, spread 43 %, size 7 |
| `chat` | `chatFont` | 56 | 116.1 % | None |
| `level` | every `gjFontNN` | 128 | 117.2 % | As `big` |

A layer style casts its shadow from the letter without the stroke. The presets therefore grow the shadow by the stroke's thickness first (spread = stroke / size) and blur only the rest (4 pixels), which is what makes it show past the outline the way the game's does. `build.rs` has a test that draws a letter with each preset and measures the shadow on both sides.

A new session sets `bigFont`, `goldFont` and level fonts in the first installed family of a list of heavy, rounded ones and `chatFont` in the first of a list of plain ones (`TITLE_FAMILIES`, `CHAT_FAMILIES`), or in the first installed family when none of them is there.

### 2.5 Writing the files

`generate.rs`. One run writes, for every font of the session, `<slot>.fnt`, `<slot>.png`, `<slot>-hd.fnt`, `<slot>-hd.png`, `<slot>-uhd.fnt`, `<slot>-uhd.png`: 18 files for a new session, 6 more for each level font added. Beside them goes `font-maker-provenance.json`.

- **Where**: a folder the user chooses, or without one a new folder `{game-files}/font-maker/output/<config name>-<date and time>`. The tool never writes into the game: a folder that is the Geometry Dash folder or its `Resources`, holds one of them or is inside one, is refused, and so are the app's own folders (the game files folder, `font-maker/` itself, `menu-maker/`).
- **All or nothing** (`menu_maker::staging`, shared with Menu Maker): every font is read first, so a font that is not installed stops the run before anything is written. The files are drawn into a hidden folder inside the output folder and moved in at the end. A cancelled or failed run leaves the folder as it was.
- **What is replaced**: only files an earlier run of the same session (`id`) wrote there, and only while they still are as that run wrote them (hashes in the record). Any other file of the same name stops the run before it starts.
- **The record**: the app's version, the time, the session's id, each font's slot, family, weight, slant, character count, missing characters and page sizes, the hash of every file, and a note that whoever shares the files answers for the license of the fonts. It holds no path.
- **Progress**: `font-maker-progress` with `{ done, total, file }` after each font file; `total` is fonts x 3. UHD is drawn first, so a font too large for one page says so at once.

### 2.6 Previews

`preview.rs`. A preview is drawn by the code that writes the files: the Sample view sets the sample text from the built characters with the reader's rules of 1.3, the Atlas view is the page itself (shown at half size when a side is over 2048). Each answers with the numbers of the font at that quality: size, line height, base, character and kerning counts, missing characters, the page's file name and size, and effects left out because their custom pattern is gone. A newer request for the same place of the screen stops the one before it.

### 2.7 Not done

- One page only. A font that needs more than 4096 x 4096 is refused.
- Color fonts and bitmap fonts are drawn as their plain outlines, or not at all when they have none.
- Kerning comes from the font. A font with few kerning pairs gives few; the game's `bigFont` has 506.
- SD and HD line heights are exact quarters and halves of UHD. The game's own are a little higher (35 and 67 against 33 and 65 for `bigFont`), because its outline does not shrink with the size (1.4).
- `GJ_FontSheet`, the thumbnails of the editor's font picker, is not written (1.1).
- What ids 30 and 127 are for is not known; they are written as the game has them.

## 3. The config file

A session is saved as one JSON file that ends in `.tm2font` (`CONFIG_EXTENSION` in `config.rs`, the only place the ending is written). It is what Hiero's `.hiero` settings file is: what to make, not what was made. It holds no font file, no picture and no path, so it opens on another computer.

```json
{
  "format": "tm2-font-maker",
  "schema": 1,
  "id": "fonts-1a2b3c4d",
  "fonts": [
    {
      "slot": "bigFont",
      "font": { "family": "Lilita One", "weight": 700, "italic": false },
      "size": 128,
      "color": [255, 255, 255],
      "preset": "big",
      "style": { "effects": [] },
      "sampleText": "LEVEL COMPLETE",
      "letterSpacing": 0,
      "lineHeight": 101.6,
      "baselineShift": 0,
      "extraCharacters": ""
    }
  ]
}
```

- `style` is a Mass FX style as Mass FX and Menu FX store it. A saved style that is applied is copied into it; the config names no style of the library, so it opens on a computer that has none of them.
- **Opening** (`store.rs`, `config.rs`): a file over 4 MiB, a file that is not this format, a `schema` above the app's, a slot that is not a font of the game, a slot twice, or a value out of range is refused with a sentence that says which. Weights are brought into 100 to 900, the effects through Mass FX's own check, and the fonts into the game's order.
- **A font that is not installed** opens all the same. The screen asks for a replacement for each such font, and nothing is generated while one is missing (4.4).
- **Saving** writes the whole file or nothing. A file that is already there is replaced only when the request says so (`replace`): saving the open config replaces its own file, Save As under a name that exists asks first. A config is never saved into the game.
- **Recent configs**: `{game-files}/font-maker/recent.json` lists the last 12 that were opened or saved, with their fonts' slots. It holds paths and is not needed to open a file. New configs are offered `{game-files}/font-maker/configs`, or the folder of the config used last.
- Generate does not save the config, and saving does not generate.

## 4. The screen

Files: `src/components/tools/FontMakerToolPanel.tsx`, `src/components/tools/fontMaker/`, `src/domain/fontMaker.ts`, `src/services/tauriFontMaker.ts`, `src/hooks/useFontMakerSession.ts`, `src/hooks/useFontMakerLeaveGuard.ts`, `src/styles/tool-page-font-maker.css`. Texts: `src/i18n/locales/<language>/toolsFontMaker.ts`, ten languages.

### 4.1 Layout

One screen, no steps, after the locked design "F2 Preview Stage".

- **Header**: the tool's name, and at the right a pill with the config's name and whether it is saved (`FontMakerConfigPill`, through the optional `aside` of `ToolTop`).
- **Toolbar**: New, Open…, Save, Save As…, undo and redo, and Generate Fonts… at the right.
- **Left pane, Font** (`FontPane.tsx`), three sections. *Font*: the installed font (a window with a search field and every family set in the sample text), the style (the weights and slants the family has), the size at UHD with the SD and HD sizes beside it, and the game font it becomes with its number of characters. *Starter presets*: each drawn by the engine in the chosen font. *Letters*: color, letter spacing, line height, baseline shift and extra characters; the characters the font lacks are listed here, with a note on the font's license.
- **Middle, the stage** (`StagePane.tsx`): the session strip with one chip per font (a level font's chip has a remove button) and "Add font slot…", the tabs **Sample** and **Atlas**, the quality switch UHD / HD / SD, and the picture. Sample has the text field under it. Atlas shows the page with its file name and size.
- **Right pane, Effects** (`EffectsPane.tsx`): the effects of the font being edited. The rows and editors are those of Mass FX (`EffectEditor`, `BlendingEditor`), so the effects are the existing set and nothing else. **Saved Styles…** at its top opens the library Mass FX, Icon FX and Menu Maker share (4.4).
- **Under the picture and the panes**: the Atlas view has the page's number, the character and kerning counts, the line height, and the page's file name and size. The status line says how many fonts the session has and which is being edited.

### 4.2 State

- `App.tsx` holds the session with its undo and redo steps (`useFontMakerSession`, reducer `fontMakerHistoryReducer`, 100 steps), as it does for Menu Maker, so going to another tool and back loses nothing.
- `studio.tsx` holds what is picked (font, view, quality), the open window, the engine's answers and the previews. A preview is asked for 90 ms after the last change, and an answer that is not for the newest request is dropped.
- Editing one font changes that font's entry only (`updateFontMakerEntry`).
- Shortcuts: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y, Ctrl/Cmd+S.

### 4.3 Commands

Dedicated invokes ([[003-batch-vs-dedicated-invokes]]), one wrapper each in `tauriFontMaker.ts`; every wrapper answers `{ ok, value }` or `{ ok: false, unavailable, error }`.

| Command | What it does |
|---|---|
| `font_maker_info` | Installed families with their styles, the 62 slots with their character counts and presets, the presets, the config ending, the ranges of the fields |
| `font_maker_new_session` | A new session: the three main fonts |
| `font_maker_slot_entry` | A slot as it joins a session |
| `font_maker_preview` | A Sample or Atlas picture of one font at one quality, for a named place of the screen |
| `font_maker_recent_configs` | The recent list and the folder offered for a new config |
| `font_maker_forget_recent` | Takes a config out of the recent list; its file stays |
| `font_maker_open_config` | Reads a config file |
| `font_maker_save_config` | Writes a config file (`replace` as in part 3) |
| `font_maker_generate` | Writes the fonts; one run at a time; `font-maker-progress` |
| `font_maker_cancel` | Stops the run |

On Android every command answers that the tool is desktop only, and the tool is not in the navigation.

The saved styles are not among these. They are Menu Maker's commands (`menu_maker_styles_list`, `_style_save`, `_style_delete`, `_style_export`, `_style_import`) through `tauriMenuMaker.ts`, the same ones Mass FX and Icon FX call; Font Maker has no command and no file of its own for a style.

### 4.4 Windows and guards

- **Open** lists the recent configs (with a button that takes one out of the list) and has Choose File….
- **Save As** has a name and a folder, and asks before it replaces a file.
- **Add font slot** lists the level fonts that are not in the session yet.
- **A font that is not installed**: after Open, each such font is named with a replacement to choose. Only the font changes; size, preset, effects and sample text stay as saved. Until it has one the font's chip is marked and its stage says why with a Replace… button. The Generate window then names each such font and its Generate button stays off: a run writes every font of the session or none.
- **Saved Styles** (`FontStylesDialog.tsx`) is the window of Mass FX and Icon FX (`massFx/SavedStylesDialog.tsx`, with the list `menuMaker/SavedStylesPanel.tsx`) over the one library in `{game-files}/menu-maker/styles` ([[architecture]]). Save Style saves the effects of the font being edited; it is off while that font has none. Apply copies a style into that font and into no other, as one undo step; font, size, letter color, spacing and sample text stay. Nothing of a style is lowered: a font takes what Mass FX takes. Export, import and delete work as in the other tools. `SavedStylesDialog` takes an optional `subtitle` and `accent` for this, and is as before without them.
- **Generate** lists the files before it writes, offers "A new folder" or "A folder I choose", shows progress with Cancel, and ends with the files, the pages' sizes, missing characters and Open Folder.
- **Unsaved changes** (`useFontMakerLeaveGuard.ts`): New, Open, closing the window and an update that restarts the app ask first: Cancel, Don't Save, Save, in Menu Maker's window and with its way of holding the step back until the answer. The question says which fonts have changes; Save on a session that never had a file opens Save As. Closing the window asks Menu Maker's question first when both tools have unsaved work (`useMenuMakerLeaveGuard` takes the other tool's guard as an optional third argument; without it it behaves as before).
- **Texts of the engine**: `messages.ts` gives an engine refusal its translated text by its sentence (`FONT_MAKER_ERROR_KEYS`); `messages.test.ts` checks each sentence against the Rust source.

### 4.5 In a browser

There is no engine in a browser and the screen says so. A development build opened with `?fontMakerMock` reads a stand-in engine (`src/dev/fontMakerMock/`, through `src/services/fontMakerDevMock.ts`): a few families drawn with the browser's own fonts, the same slots, presets and limits, pages and samples drawn on a canvas. Its pictures are a sketch, not the engine's. It is not in a production build and is never asked for inside the app; `fontMakerDevMock.test.ts` holds both. The saved styles are answered by Menu Maker's stand-in, so a browser has them only when the page is opened with `?menuMakerMock` as well; without it the window says they need the app. The Playwright specs `e2e/font-maker.spec.ts` and `e2e/font-maker.screenshots.spec.ts` use it ([[run-test-lint]]).

### 4.6 Tests that read outside the repository

All return at once without their variable; the folders are only read.

| Variable | Test |
|---|---|
| `TM2_GD_VANILLA_FONTS` | `font_maker::generate_tests` generates the three main fonts and compares sizes, line heights, pages, character sets and counts with the game's own files in that folder. With `TM2_FONT_MAKER_COMPARISON=<file>` the numbers are also written to that file |
| `TM2_FONT_MAKER_SAMPLES_DIR` | Writes a new session's 18 files and a sample picture of each font into that folder, for a look by eye. `TM2_FONT_MAKER_SAMPLE_FONT=<family>` sets all three in that family |
