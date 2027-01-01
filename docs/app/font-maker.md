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
| Shadow, to the lower right | black at 40 %, seen for 8 to 9 pixels past the outline, soft edge | black at 29 %, seen for 6 pixels, soft edge | none | as `bigFont` |
| Line height / capital height | 1.67 | 1.65 | 1.59 | |
| Middle of a capital, from the top of the line | 56 % | 58 % | 56 % | |

The last two rows are what keeps text where the game's layouts expect it: the line is about 1.6 times as high as a capital, and a capital sits a little below the middle of the line.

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
