//! The edited rule: whether an edit changes its photo, and whether it has a
//! film look on.
//!
//! An edit changes its photo when it names something that always shows (a
//! camera profile, masks, AI patches, an off-centre crop, a turn, a flip, a
//! reshape, a lens correction, Lens Blur, Relight or Fog), or else when the values a renderer is given
//! for it differ from those given for an empty edit, compared bit for bit as
//! 32-bit floats and integers.

use serde::Deserialize;
use serde_json::Value;

use crate::Kind;
use crate::read::Facts;

/// The mark an edit gets. `is_raw`: whether its photo is a RAW file.
pub(crate) fn kind(edit: &Facts, is_raw: bool) -> Kind {
    if !edit.object {
        return Kind::None;
    }
    let eyes = Eyes::of(edit);
    let edited = shows_directly(edit, &eyes) || Rendered::of(edit, &eyes, is_raw) != untouched(is_raw);
    match edited {
        false => Kind::None,
        true if film_look(edit) => Kind::Film,
        true => Kind::Edit,
    }
}

/// What a renderer is given for an empty edit.
fn untouched(is_raw: bool) -> Rendered {
    let empty = Facts { object: true, ..Facts::default() };
    Rendered::of(&empty, &Eyes::of(&empty), is_raw)
}

// ---------------------------------------------------------------------------
// Reading values

/// `v` as a number, or `default` when it is not one.
fn number(v: &Value, default: f64) -> f64 {
    v.as_f64().unwrap_or(default)
}

/// `v` as a number, or `default`, as a 32-bit float.
fn float(v: &Value, default: f64) -> f32 {
    number(v, default) as f32
}

/// Whether `v` is the boolean `true`.
fn is_true(v: &Value) -> bool {
    v.as_bool() == Some(true)
}

/// The editor's sections, each with an eye that hides its values.
#[derive(Clone, Copy)]
enum Section {
    Basic,
    Color,
    Curves,
    Details,
    Effects,
    Lens,
}

/// Which sections are shown. Only an explicit `false` hides one.
struct Eyes([bool; 6]);

impl Eyes {
    fn of(edit: &Facts) -> Self {
        let v = edit.get("sectionVisibility");
        let shown = |name: &str| v[name].as_bool() != Some(false);
        Eyes([shown("basic"), shown("color"), shown("curves"), shown("details"), shown("effects"), shown("lens")])
    }

    fn shown(&self, section: Section) -> bool {
        self.0[section as usize]
    }
}

// ---------------------------------------------------------------------------
// What always shows

/// Keys whose value, as a 32-bit float, reshapes the picture unless it is 0.
const RESHAPES: [&str; 7] = [
    "transformDistortion",
    "transformVertical",
    "transformHorizontal",
    "transformRotate",
    "transformAspect",
    "transformXOffset",
    "transformYOffset",
];

/// A lens profile correction: its switch, its amount, and its parameters in
/// `lensDistortionParams`, with the value each one rests at.
struct LensPart {
    switch: &'static str,
    amount: &'static str,
    params: &'static [&'static str],
    rest: f32,
}

const LENS_PARTS: [LensPart; 3] = [
    LensPart {
        switch: "lensDistortionEnabled",
        amount: "lensDistortionAmount",
        params: &["k1", "k2", "k3"],
        rest: 0.0,
    },
    LensPart { switch: "lensTcaEnabled", amount: "lensTcaAmount", params: &["tca_vr", "tca_vb"], rest: 1.0 },
    LensPart {
        switch: "lensVignetteEnabled",
        amount: "lensVignetteAmount",
        params: &["vig_k1", "vig_k2", "vig_k3"],
        rest: 0.0,
    },
];

/// Whether the edit names something that changes the photo whatever its values.
fn shows_directly(edit: &Facts, eyes: &Eyes) -> bool {
    edit.get("cameraProfile").as_str().is_some_and(|p| !p.trim().is_empty())
        || edit.ai_patches
        || edit.masks
        || crops_off_centre(edit.get("crop"))
        || edit.get("orientationSteps").as_u64().is_some_and(|n| n != 0)
        || number(edit.get("rotation"), 0.0).abs() > 0.001
        || is_true(edit.get("flipHorizontal"))
        || is_true(edit.get("flipVertical"))
        || guides_perspective(edit.get("guidedPerspective"))
        || RESHAPES.iter().any(|key| float(edit.get(key), 0.0) != 0.0)
        || float(edit.get("transformScale"), 100.0) != 100.0
        || corrects_built_in_lens(edit, eyes)
        || LENS_PARTS.iter().any(|part| corrects_lens_part(edit, eyes, part))
        || draws_effect(edit, eyes)
}

/// Effects switched on with the boolean `true`; the Effects eye hides them.
const EFFECT_SWITCHES: [&str; 3] = ["lensBlurEnabled", "relightEnabled", "fogEnabled"];

/// Whether Lens Blur, Relight or Fog is on and shown.
fn draws_effect(edit: &Facts, eyes: &Eyes) -> bool {
    eyes.shown(Section::Effects) && EFFECT_SWITCHES.iter().any(|key| is_true(edit.get(key)))
}

fn crops_off_centre(crop: &Value) -> bool {
    !crop.is_null() && shape::Rect::deserialize(crop).is_ok_and(|r| r.x.abs() > 0.1 || r.y.abs() > 0.1)
}

fn guides_perspective(guided: &Value) -> bool {
    is_true(&guided["enabled"]) && Vec::<shape::GuideLine>::deserialize(&guided["lines"]).is_ok_and(|l| l.len() >= 2)
}

fn corrects_built_in_lens(edit: &Facts, eyes: &Eyes) -> bool {
    eyes.shown(Section::Lens)
        && is_true(edit.get("lensBuiltin"))
        && shape::LensTable::deserialize(edit.get("lensBuiltinParams")).is_ok_and(|t| t.has_part() && t.is_valid())
}

fn corrects_lens_part(edit: &Facts, eyes: &Eyes, part: &LensPart) -> bool {
    let on = eyes.shown(Section::Lens) && edit.get(part.switch).as_bool().unwrap_or(true);
    if !on {
        return false;
    }
    let amount = float(edit.get(part.amount), 100.0) / 100.0;
    let neutral = (amount - 1.0).abs() < 1e-4;
    let params = edit.get("lensDistortionParams");
    let at_rest = part.params.iter().all(|key| (float(&params[*key], f64::from(part.rest)) - part.rest).abs() < 1e-6);
    !(neutral && at_rest)
}

// ---------------------------------------------------------------------------
// What the renderer is given

/// The sliders: section, key, divisor, default.
const SLIDERS: [(Section, &str, f32, f64); 32] = [
    (Section::Basic, "exposure", 0.8, 0.0),
    (Section::Basic, "brightness", 0.8, 0.0),
    (Section::Basic, "contrast", 100.0, 0.0),
    (Section::Basic, "highlights", 120.0, 0.0),
    (Section::Basic, "shadows", 120.0, 0.0),
    (Section::Basic, "whites", 40.0, 0.0),
    (Section::Basic, "blacks", 40.0, 0.0),
    (Section::Basic, "saturation", 100.0, 0.0),
    (Section::Basic, "vibrance", 100.0, 0.0),
    (Section::Basic, "centréX", 1.0, 0.5),
    (Section::Basic, "centréY", 1.0, 0.5),
    (Section::Basic, "clarity", 125.0, 0.0),
    (Section::Basic, "dehaze", 750.0, 0.0),
    (Section::Basic, "structure", 125.0, 0.0),
    (Section::Basic, "centré", 250.0, 0.0),
    (Section::Color, "hue", 1.0, 0.0),
    (Section::Details, "sharpness", 50.0, 0.0),
    (Section::Details, "lumaNoiseReduction", 100.0, 0.0),
    (Section::Details, "colorNoiseReduction", 100.0, 0.0),
    (Section::Details, "sharpnessThreshold", 100.0, 15.0),
    (Section::Effects, "vignetteAmount", 100.0, 0.0),
    (Section::Effects, "vignetteMidpoint", 100.0, 50.0),
    (Section::Effects, "vignetteRoundness", 100.0, 0.0),
    (Section::Effects, "vignetteFeather", 100.0, 50.0),
    (Section::Effects, "vignetteCenterX", 1.0, 0.5),
    (Section::Effects, "vignetteCenterY", 1.0, 0.5),
    (Section::Effects, "grainAmount", 200.0, 0.0),
    (Section::Effects, "grainSize", 50.0, 25.0),
    (Section::Effects, "grainRoughness", 100.0, 50.0),
    (Section::Effects, "glowAmount", 100.0, 0.0),
    (Section::Effects, "halationAmount", 100.0, 0.0),
    (Section::Effects, "flareAmount", 100.0, 0.0),
];

/// Colour calibration, in `colorCalibration`: key and divisor.
const CALIBRATION: [(&str, f32); 7] = [
    ("shadowsTint", 400.0),
    ("redHue", 400.0),
    ("redSaturation", 120.0),
    ("greenHue", 400.0),
    ("greenSaturation", 120.0),
    ("blueHue", 400.0),
    ("blueSaturation", 120.0),
];

const GRADING_REGIONS: [&str; 4] = ["shadows", "midtones", "highlights", "global"];

const HSL_BANDS: [&str; 8] = ["reds", "oranges", "yellows", "greens", "aquas", "blues", "purples", "magentas"];

const CURVE_CHANNELS: [&str; 4] = ["luma", "red", "green", "blue"];

/// A white balance as temperature and tint.
#[derive(Deserialize)]
struct White {
    temperature: f64,
    tint: f64,
}

/// The white an edit without one is given.
const REFERENCE_WHITE: White =
    White { temperature: f64::from_bits(0x40b967b4ffe0ce15), tint: f64::from_bits(0x40238a3ab86d4e98) };

/// The DNG Standard rendering, as tone renderings are numbered.
const DNG_STANDARD: u32 = 3;

/// The curve a RAW photo in DNG Standard gets when its edit has none: the bits
/// of each point's x and y.
const DNG_STANDARD_CURVE: [[u32; 2]; 16] = [
    [0x00000000, 0x00000000],
    [0x40f16b49, 0x40dcb582],
    [0x41949c62, 0x4186b4f5],
    [0x41fbbff5, 0x4201e06b],
    [0x4236f621, 0x425a9f49],
    [0x4274892f, 0x42a1143e],
    [0x429af85f, 0x42da48e8],
    [0x42bd5b21, 0x430c04f7],
    [0x42e14080, 0x43281f23],
    [0x430342e7, 0x433fbec7],
    [0x4316878c, 0x4352ef25],
    [0x432a62a1, 0x43624383],
    [0x433eca6b, 0x436e1940],
    [0x4353b694, 0x43765fb6],
    [0x43691fe2, 0x437bcf9f],
    [0x437f0000, 0x437effff],
];

/// The number shared by the camera's own look (`cameraLook`) and the Fuji-ish
/// looks (`fujiLook:` and a look's name).
const CAMERA_LOOK: u32 = 5;

/// The prefix of a Fuji-ish look's rendering name.
const FUJI_LOOK: &str = "fujiLook:";

/// The Fuji-ish looks that ship, by the name after `fujiLook:`.
const SHIPPED_LOOKS: [&str; 20] = [
    "Provia-ish",
    "Velvia-ish",
    "Astia-ish",
    "Classic Chrome-ish",
    "Pro Neg Hi-ish",
    "Pro Neg Std-ish",
    "Monochrome-ish",
    "Monochrome +Ye-ish",
    "Monochrome +R-ish",
    "Monochrome +G-ish",
    "Acros-ish",
    "Acros +Ye-ish",
    "Acros +R-ish",
    "Acros +G-ish",
    "Sepia-ish",
    "Classic Neg-ish",
    "Eterna-ish",
    "Eterna Bleach Bypass-ish",
    "Nostalgic Neg-ish",
    "Reala Ace-ish",
];

/// A tone rendering's number; 0 for a name that is none. Every `fujiLook:`
/// name numbers as the camera look, whether or not such a look ships.
fn rendering(name: &str) -> u32 {
    match name {
        "baseCurve" => 1,
        "autoMatched" => 2,
        "dngStandard" => DNG_STANDARD,
        "linear" => 4,
        "cameraLook" => CAMERA_LOOK,
        _ if name.starts_with(FUJI_LOOK) => CAMERA_LOOK,
        _ => 0,
    }
}

/// The tone rendering a RAW photo's edit names (DNG Standard unless it names
/// one), none for any other photo.
fn named_rendering(edit: &Facts, is_raw: bool) -> u32 {
    if !is_raw {
        return 0;
    }
    edit.get("rawToneRendering").as_str().map_or(DNG_STANDARD, rendering)
}

/// Whether `name` is a Fuji-ish look that ships, which a renderer can draw
/// without knowing the photo.
fn is_shipped_look(name: &str) -> bool {
    name.strip_prefix(FUJI_LOOK).is_some_and(|look| SHIPPED_LOOKS.contains(&look))
}

/// The tone rendering a renderer is given for a RAW photo, and whether it may
/// use the edit's own `rawToneCurve`. `named`: the rendering the edit names.
///
/// A shipped Fuji-ish look is drawn as itself. The camera's own look, or a
/// Fuji-ish look that does not ship, needs the photo to be drawn; without it
/// the renderer is given DNG Standard with no curve of the edit's own.
fn drawn_rendering(edit: &Facts, named: u32) -> (u32, bool) {
    let drawable = edit.get("rawToneRendering").as_str().is_some_and(is_shipped_look);
    match named {
        CAMERA_LOOK if !drawable => (DNG_STANDARD, false),
        _ => (named, true),
    }
}

/// A curve as a renderer holds it: its points, thinned to at most 16, (0, 0)
/// where a point is not two numbers, and how many points it kept.
struct Curve {
    slots: [[f32; 2]; 16],
    len: usize,
}

impl Curve {
    /// The curve a channel without one gets: a straight line.
    const STRAIGHT: Curve = {
        let mut slots = [[0.0; 2]; 16];
        slots[1] = [255.0, 255.0];
        Curve { slots, len: 2 }
    };

    fn of(points: &[Value]) -> Self {
        let kept: Vec<&Value> = if points.len() > MAX_POINTS {
            let at: Vec<[f64; 2]> = points.iter().map(point).collect();
            thin(&at).into_iter().map(|i| &points[i]).collect()
        } else {
            points.iter().collect()
        };
        let mut slots = [[0.0; 2]; 16];
        for (slot, point) in slots.iter_mut().zip(&kept) {
            if let (Some(x), Some(y)) = (point["x"].as_f64(), point["y"].as_f64()) {
                *slot = [x as f32, y as f32];
            }
        }
        Curve { slots, len: kept.len() }
    }

    /// Whether the curve leaves tones as they are: a diagonal from (0, 0) to
    /// (255, 255).
    fn is_straight(&self) -> bool {
        if self.len < 2 {
            return false;
        }
        let points = &self.slots[..self.len];
        let [x0, y0] = points[0];
        let [xn, yn] = points[self.len - 1];
        points.iter().all(|[x, y]| (x - y).abs() <= 0.5)
            && x0.abs() < 0.1
            && y0.abs() < 0.1
            && (xn - 255.0).abs() < 0.1
            && (yn - 255.0).abs() < 0.1
    }
}

// ---------------------------------------------------------------------------
// Thinning a curve

/// The most points a renderer holds of a curve.
const MAX_POINTS: usize = 16;

/// The most points a curve is thinned from; a longer one is first spread
/// down to this many.
const SPREAD: usize = 64;

/// The last of the samples a curve is measured at, a quarter step apart from
/// 0 to 255.
const LAST_SAMPLE: usize = 1020;

/// A curve point's x and y, (0, 0) when it is not two numbers.
fn point(v: &Value) -> [f64; 2] {
    match (v["x"].as_f64(), v["y"].as_f64()) {
        (Some(x), Some(y)) => [x, y],
        _ => [0.0, 0.0],
    }
}

/// The points to keep of a curve of more than 16, as places in `points`, in
/// order: at most 16 of them, chosen so the curve drawn through them stays as
/// close as it can to the curve drawn through all.
///
/// A curve of more than 64 points is first spread down to 64 evenly placed
/// ones. Then, while more than 16 are kept, the inner point whose removal
/// moves the drawn curve least is removed, the earliest on a tie. A removal is
/// measured against the original drawn curve, at the quarter-step samples
/// between the points two before and two after it.
///
/// A point whose x lies past the last sample (255.25 or more) measures from
/// the last sample; such curves are never written by the editor.
fn thin(points: &[[f64; 2]]) -> Vec<usize> {
    let spread = spread(points.len());
    let p: Vec<[f64; 2]> = spread.iter().map(|&i| points[i]).collect();
    let original: Vec<f64> = (0..=LAST_SAMPLE).map(|k| drawn(&p, sample(k))).collect();

    let mut kept: Vec<usize> = (0..p.len()).collect();
    while kept.len() > MAX_POINTS {
        let mut best: Option<(usize, f64)> = None;
        for at in 1..kept.len() - 1 {
            let error = removal_error(&p, &kept, at, &original);
            if best.is_none_or(|(_, least)| error < least) {
                best = Some((at, error));
            }
        }
        let (at, _) = best.expect("a curve of more than 16 points has inner points");
        kept.remove(at);
    }
    kept.into_iter().map(|i| spread[i]).collect()
}

/// The x of sample `k`: a quarter step for each.
fn sample(k: usize) -> f64 {
    k as f64 / 4.0
}

/// How far the curve drawn through the `kept` points of `p` moves from the
/// `original` samples when its `at`-th kept point is removed: the largest
/// distance at the samples from the kept point two before it to the one two
/// after (or the ends), a distance that is not a number aside.
fn removal_error(p: &[[f64; 2]], kept: &[usize], at: usize, original: &[f64]) -> f64 {
    let start = p[kept[at.saturating_sub(2)]][0];
    let end = p[kept[(at + 2).min(kept.len() - 1)]][0];
    let last = LAST_SAMPLE as i64;
    let lo = ((start * 4.0).floor() as i64).clamp(0, last);
    let hi = ((end * 4.0).ceil() as i64).min(last).max(lo);
    let without: Vec<[f64; 2]> = kept.iter().enumerate().filter(|&(i, _)| i != at).map(|(_, &j)| p[j]).collect();
    (lo as usize..=hi as usize)
        .map(|k| (drawn(&without, sample(k)) - original[k]).abs())
        .filter(|off| !off.is_nan())
        .fold(0.0, f64::max)
}

/// The places of the points a curve of `n` points is thinned from: all of
/// them, or 64 spread evenly from the first to the last.
fn spread(n: usize) -> Vec<usize> {
    if n <= SPREAD {
        return (0..n).collect();
    }
    (0..SPREAD).map(|i| (i * (n - 1) + (SPREAD - 1) / 2) / (SPREAD - 1)).collect()
}

/// The curve through `q` as the editor draws it, at `x`: a smooth curve
/// through the points, level where they turn back, flat beyond the first and
/// last, kept to 0..=255.
fn drawn(q: &[[f64; 2]], x: f64) -> f64 {
    let m = q.len();
    if m < 2 {
        return x;
    }
    if x <= q[0][0] {
        return q[0][1];
    }
    if x >= q[m - 1][0] {
        return q[m - 1][1];
    }
    let Some(j) = (0..m - 1).find(|&j| x <= q[j + 1][0]) else {
        return q[m - 1][1];
    };
    let a = q[j.saturating_sub(1)];
    let b = q[j];
    let d = q[j + 1];
    let e = q[(j + 2).min(m - 1)];
    let slope = |from: [f64; 2], to: [f64; 2]| (to[1] - from[1]) / (to[0] - from[0]).max(0.001);
    let (s0, s1, s2) = (slope(a, b), slope(b, d), slope(d, e));

    let mut tb = if j == 0 {
        s1
    } else if s0 * s1 <= 0.0 {
        0.0
    } else {
        (s0 + s1) / 2.0
    };
    let mut td = if j + 1 == m - 1 {
        s1
    } else if s1 * s2 <= 0.0 {
        0.0
    } else {
        (s1 + s2) / 2.0
    };
    if s1 != 0.0 {
        let (ra, rb) = (tb / s1, td / s1);
        let size = ra * ra + rb * rb;
        if size > 9.0 {
            let scale = 3.0 / size.sqrt();
            tb *= scale;
            td *= scale;
        }
    }

    let h = d[0] - b[0];
    if h <= 0.0 {
        return b[1];
    }
    let t = (x - b[0]) / h;
    let (t2, t3) = (t * t, t * t * t);
    let value = (2.0 * t3 - 3.0 * t2 + 1.0) * b[1]
        + (t3 - 2.0 * t2 + t) * tb * h
        + (-2.0 * t3 + 3.0 * t2) * d[1]
        + (t3 - t2) * td * h;
    value.clamp(0.0, 255.0)
}

/// `v` as an array, empty when it is not one.
fn items(v: &Value) -> &[Value] {
    v.as_array().map_or(&[][..], Vec::as_slice)
}

/// How many words `Rendered` holds.
const WORDS: usize = 264;

/// What a renderer is given for an edit: each value's bits, in a fixed order.
#[derive(PartialEq, Eq)]
struct Rendered {
    words: [u32; WORDS],
    len: usize,
}

impl Rendered {
    fn of(edit: &Facts, eyes: &Eyes, is_raw: bool) -> Self {
        let mut r = Rendered { words: [0; WORDS], len: 0 };
        r.sliders(edit, eyes);
        r.ungated(edit);
        r.flag(eyes.shown(Section::Basic) && white_balance_moved(edit));
        r.colour(edit, eyes);
        r.curves(edit, eyes);
        let named = named_rendering(edit, is_raw);
        r.raw_tone(edit, named);
        r.sharpening(edit, eyes, is_raw, named);
        r.flag(eyes.shown(Section::Color) && is_true(&edit.get("agBlackWhite")["enabled"]));
        debug_assert_eq!(r.len, WORDS);
        r
    }

    fn word(&mut self, word: u32) {
        self.words[self.len] = word;
        self.len += 1;
    }

    fn float(&mut self, v: f32) {
        self.word(v.to_bits());
    }

    fn flag(&mut self, on: bool) {
        self.word(u32::from(on));
    }

    fn sliders(&mut self, edit: &Facts, eyes: &Eyes) {
        for (section, key, divisor, default) in SLIDERS {
            let v = if eyes.shown(section) { float(edit.get(key), default) } else { default as f32 };
            self.float(v / divisor);
        }
    }

    /// Values no eye hides.
    fn ungated(&mut self, edit: &Facts) {
        self.float(float(edit.get("chromaticAberrationRedCyan"), 0.0) / 10000.0);
        self.float(float(edit.get("chromaticAberrationBlueYellow"), 0.0) / 10000.0);
        let clipping = edit.get("showClipping");
        self.word(match clipping.as_u64() {
            Some(n) if n <= 9 => n as u32,
            Some(_) => 0,
            None => u32::from(is_true(clipping)),
        });
        let lut = edit.get("lutPath");
        self.flag(lut.is_string());
        self.float(float(edit.get("lutIntensity"), 100.0) / 100.0);
        self.flag(is_true(edit.get("lutIsSceneReferred")));
        self.flag(edit.get("toneMapper").as_str() == Some("agx"));
        self.flag(is_true(edit.get("agLutDeclaredInput")) || lut.as_str() == Some("preview"));
        self.flag(edit.get("colorGrading")["agLightroom"].as_f64() == Some(1.0));
    }

    /// Calibration, grading and the HSL table, all behind the colour eye.
    fn colour(&mut self, edit: &Facts, eyes: &Eyes) {
        let shown = eyes.shown(Section::Color);

        let calibration = edit.get("colorCalibration");
        for (key, divisor) in CALIBRATION {
            self.float(if shown { float(&calibration[key], 0.0) / divisor } else { 0.0 });
        }

        let grading = edit.get("colorGrading");
        for region in GRADING_REGIONS {
            let r = &grading[region];
            if shown && !r.is_null() {
                self.float(float(&r["hue"], 0.0));
                self.float(float(&r["saturation"], 0.0) / 500.0);
                self.float(float(&r["luminance"], 0.0) / 500.0);
            } else {
                self.zeros(3);
            }
        }
        self.float(if shown { float(&grading["blending"], 50.0) / 100.0 } else { 0.5 });
        self.float(if shown { float(&grading["balance"], 0.0) / 200.0 } else { 0.0 });

        let hsl = edit.get("hsl").as_object();
        for band in HSL_BANDS {
            match hsl.and_then(|m| m.get(band)) {
                Some(b) if shown => {
                    self.float(float(&b["hue"], 0.0) * 0.3);
                    self.float(float(&b["saturation"], 0.0) / 100.0);
                    self.float(float(&b["luminance"], 0.0) / 100.0);
                }
                _ => self.zeros(3),
            }
        }
    }

    fn curves(&mut self, edit: &Facts, eyes: &Eyes) {
        let curves = edit.get("curves").as_object();
        for channel in CURVE_CHANNELS {
            let curve = match curves.and_then(|m| m.get(channel)) {
                _ if !eyes.shown(Section::Curves) => Curve::of(&[]),
                Some(points) => Curve::of(items(points)),
                None => Curve::STRAIGHT,
            };
            self.points(&curve.slots);
            self.word(if curve.is_straight() { 0 } else { curve.len as u32 });
        }
    }

    /// The RAW tone rendering drawn for the `named` one, and its curve: the
    /// edit's own `rawToneCurve` when its `rawToneCurveMode` is not a name or
    /// names the drawn rendering, else none (DNG Standard then has its own).
    fn raw_tone(&mut self, edit: &Facts, named: u32) {
        let (mode, own_curve) = drawn_rendering(edit, named);
        let points: &[Value] = match edit.get("rawToneCurveMode").as_str() {
            _ if !own_curve => &[],
            Some(name) if rendering(name) != mode => &[],
            _ => items(edit.get("rawToneCurve")),
        };
        self.word(mode);
        if mode == DNG_STANDARD && points.len() < 2 {
            self.word(16);
            for [x, y] in DNG_STANDARD_CURVE {
                self.word(x);
                self.word(y);
            }
        } else {
            let curve = Curve::of(points);
            self.word(if mode == 0 { 0 } else { curve.len as u32 });
            self.points(&curve.slots);
        }
    }

    /// Sharpening (`agSharpen`), behind the details eye. `named`: the RAW
    /// tone rendering the edit names; a RAW in a Camera Raw style one (DNG
    /// Standard, Linear, or a camera or Fuji-ish look) gets Camera Raw's
    /// default sharpening.
    fn sharpening(&mut self, edit: &Facts, eyes: &Eyes, is_raw: bool, named: u32) {
        let s = edit.get("agSharpen");
        let num =
            |key: &str, default: f32| s[key].as_f64().map(|v| v as f32).filter(|v| v.is_finite()).unwrap_or(default);
        let flag = |key: &str, default: bool| s[key].as_bool().unwrap_or(default);
        if !eyes.shown(Section::Details) || !flag("enabled", true) {
            self.zeros(10);
            return;
        }
        let restored =
            edit.get("agRestore")["captureRadius"].as_f64().map(|v| v as f32).filter(|v| v.is_finite() && *v > 0.0);
        let raw_like = is_raw || restored.is_some();
        let capture = raw_like && flag("capture", true);
        let camera_raw = is_raw && matches!(named, DNG_STANDARD | 4 | CAMERA_LOOK);
        let (amount, usm_radius) = if camera_raw { (25.0, 1.0) } else { (0.0, 2.0) };

        self.float(if capture { (num("captureAmount", 100.0) / 100.0).clamp(0.0, 1.0) } else { 0.0 });
        self.float(if flag("autoRadius", true) {
            restored.unwrap_or(0.75)
        } else {
            num("radius", 0.75).clamp(0.4, 2.0)
        });
        self.float(num("cornerBoost", 0.0).clamp(-0.5, 0.5));
        self.word(num("iterations", 20.0).clamp(1.0, 100.0) as u32);
        self.float((num("amount", amount) / 100.0).clamp(0.0, 2.0));
        self.float(num("usmRadius", usm_radius).clamp(0.1, 8.0));
        self.float(num("threshold", 0.5).clamp(0.0, 100.0));
        self.float(num("contrast", 10.0).clamp(0.0, 200.0));
        let mut flags = 0;
        if flag("autoContrast", true) {
            flags += 1;
        }
        if flag("iterCheck", true) {
            flags += 2;
        }
        if !raw_like || flag("usmOwnMask", false) {
            flags += 4;
            if flag("usmAutoContrast", true) {
                flags += 8;
            }
        }
        self.word(flags);
        self.float(num("usmContrast", 10.0).clamp(0.0, 200.0));
    }

    fn points(&mut self, slots: &[[f32; 2]; 16]) {
        for [x, y] in slots {
            self.float(*x);
            self.float(*y);
        }
    }

    fn zeros(&mut self, n: usize) {
        for _ in 0..n {
            self.word(0);
        }
    }
}

/// Whether the white balance ends somewhere other than the reference white.
fn white_balance_moved(edit: &Facts) -> bool {
    let base = White::deserialize(edit.get("whiteBalance")).unwrap_or(REFERENCE_WHITE);
    let t = number(edit.get("temperature"), 0.0);
    let n = number(edit.get("tint"), 0.0);
    let target = if t == 0.0 && n == 0.0 {
        base
    } else {
        let mired = 1_000_000.0 / base.temperature - 1.5 * t;
        White {
            temperature: (1_000_000.0 / mired.max(20.0)).clamp(2000.0, 50000.0),
            tint: (base.tint + 1.5 * n).clamp(-150.0, 150.0),
        }
    };
    target.temperature != REFERENCE_WHITE.temperature || target.tint != REFERENCE_WHITE.tint
}

// ---------------------------------------------------------------------------
// Film look

/// Whether the edit has a provider's film look on.
fn film_look(edit: &Facts) -> bool {
    edit.get("lutPath").as_str() == Some("provider-look")
        && shape::Look::deserialize(edit.get("agProviderLook")).is_ok()
}

/// Shapes a value must read as for the rule to count it. Most fields are only
/// checked by reading them, never used.
///
/// Each shape also reads from an array of its fields in order. There a field
/// with `#[serde(default)]` (one that may be absent) may be missing from the
/// end, while a plain `Option` (may be null, not absent) must be there.
#[allow(dead_code)]
mod shape {
    use std::collections::HashMap;

    use serde::Deserialize;

    /// The crop.
    #[derive(Deserialize)]
    pub struct Rect {
        pub x: f64,
        pub y: f64,
        width: f64,
        height: f64,
    }

    #[derive(Deserialize)]
    struct Point {
        x: f64,
        y: f64,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "lowercase")]
    enum Direction {
        Vertical,
        Horizontal,
    }

    /// A guide line of guided perspective.
    #[derive(Deserialize)]
    pub struct GuideLine {
        id: String,
        #[serde(rename = "type")]
        direction: Direction,
        p1: Point,
        p2: Point,
    }

    /// A camera's built-in lens correction.
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    pub struct LensTable {
        source: String,
        #[serde(default)]
        default_on: bool,
        vignetting: Option<LensCurve>,
        distortion: Option<LensCurve>,
        chromatic: Option<[LensCurve; 2]>,
        #[serde(default)]
        always: Option<Always>,
        #[serde(default)]
        centre: Option<[f32; 2]>,
    }

    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Always {
        distortion: bool,
        chromatic: bool,
        vignetting: bool,
    }

    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct LensCurve {
        knots: Vec<f32>,
        values: Vec<f32>,
    }

    impl LensTable {
        /// Whether it corrects anything.
        pub fn has_part(&self) -> bool {
            self.vignetting.is_some() || self.distortion.is_some() || self.chromatic.is_some()
        }

        /// Whether a renderer accepts it.
        pub fn is_valid(&self) -> bool {
            self.centre.is_none_or(|c| c.iter().all(|v| (0.0..=1.0).contains(v)))
                && self
                    .vignetting
                    .iter()
                    .chain(&self.distortion)
                    .chain(self.chromatic.iter().flatten())
                    .all(LensCurve::is_valid)
        }
    }

    impl LensCurve {
        fn is_valid(&self) -> bool {
            let (knots, values) = (&self.knots, &self.values);
            (2..=64).contains(&knots.len())
                && values.len() == knots.len()
                && knots.iter().chain(values).all(|v| v.is_finite())
                && knots[0] >= 0.0
                && knots.windows(2).all(|w| w[0] < w[1])
                && values.iter().all(|v| (0.2..=5.0).contains(v))
        }
    }

    /// A provider's film look (`agProviderLook`).
    #[derive(Deserialize)]
    pub struct Look {
        camera: String,
        look: String,
        #[serde(default)]
        options: HashMap<String, bool>,
        #[serde(default, rename = "ownWb")]
        own_wb: Option<OwnWhite>,
        #[serde(default)]
        grain: Option<Grain>,
        #[serde(default)]
        before: Before,
    }

    /// The look's grain: whether it is on, and how much.
    #[derive(Deserialize)]
    struct Grain {
        on: bool,
        amount: f64,
    }

    #[derive(Deserialize)]
    struct OwnWhite {
        option: String,
        // May be left out of an object, but not of an array (measured).
        wb: Option<WhiteInts>,
    }

    #[derive(Deserialize)]
    struct WhiteInts {
        temperature: i32,
        tint: i32,
    }

    /// The tone rendering the edit had before the look.
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct Before {
        #[serde(rename = "rawToneRendering")]
        rendering: Option<String>,
        #[serde(rename = "rawToneCurve")]
        curve: Option<Vec<Point32>>,
        #[serde(rename = "rawToneCurveMode")]
        curve_mode: Option<String>,
    }

    #[derive(Deserialize)]
    struct Point32 {
        x: f32,
        y: f32,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use serde_json::json;

    #[test]
    fn an_empty_edit_renders_as_untouched() {
        let empty = Facts { object: true, ..Facts::default() };
        for is_raw in [false, true] {
            assert_eq!(kind(&empty, is_raw), Kind::None);
        }
    }

    /// The mark of a sidecar holding only the edit `edit`.
    fn mark(edit: Value, is_raw: bool) -> Kind {
        let sidecar = json!({ "adjustments": edit }).to_string();
        crate::status(sidecar.as_bytes(), is_raw).expect("reads").kind
    }

    #[test]
    fn lens_blur_relight_and_fog_are_edits_while_effects_show() {
        for key in EFFECT_SWITCHES {
            for is_raw in [false, true] {
                assert_eq!(mark(json!({ key: true }), is_raw), Kind::Edit, "{key}");
                let hidden = json!({ key: true, "sectionVisibility": { "effects": false } });
                assert_eq!(mark(hidden, is_raw), Kind::None, "{key}");
                let other_eye = json!({ key: true, "sectionVisibility": { "effects": "false", "basic": false } });
                assert_eq!(mark(other_eye, is_raw), Kind::Edit, "{key}");
                for off in [json!(false), json!(null), json!(1), json!("true")] {
                    assert_eq!(mark(json!({ key: off }), is_raw), Kind::None, "{key}: {off}");
                }
            }
        }
    }

    #[test]
    fn lens_blur_with_a_provider_look_is_film() {
        let edit = json!({
            "lensBlurEnabled": true,
            "lutPath": "provider-look",
            "agProviderLook": { "camera": "cam1", "look": "abc" },
        });
        assert_eq!(mark(edit, true), Kind::Film);
    }

    #[test]
    fn a_provider_look_reads_only_with_a_grain_that_reads() {
        let look = |grain: Value| {
            let record = json!({ "camera": "cam1", "look": "abc", "grain": grain });
            mark(json!({ "lutPath": "provider-look", "agProviderLook": record }), true)
        };
        // Without one: as before.
        let without = json!({ "camera": "cam1", "look": "abc" });
        assert_eq!(mark(json!({ "lutPath": "provider-look", "agProviderLook": without }), true), Kind::Film);
        let film = [
            json!(null),
            json!({ "on": true, "amount": 30 }),
            json!({ "on": false, "amount": -1.5e300, "size": "big" }),
            json!([true, 0]),
        ];
        for grain in film {
            assert_eq!(look(grain.clone()), Kind::Film, "{grain}");
        }
        let not_read = [
            json!("on"),
            json!(30),
            json!(true),
            json!([]),
            json!([true]),
            json!([true, 1, 2]),
            json!([1, true]),
            json!({ "on": 1, "amount": 30 }),
            json!({ "on": true }),
            json!({ "on": true, "amount": null }),
            json!({ "on": true, "amount": "30" }),
        ];
        for grain in not_read {
            assert_eq!(look(grain.clone()), Kind::Edit, "{grain}");
        }

        let array = |record: Value| mark(json!({ "lutPath": "provider-look", "agProviderLook": record }), true);
        assert_eq!(array(json!(["c", "l", {}, null, null])), Kind::Film);
        assert_eq!(array(json!(["c", "l", {}, null, [true, 1], {}])), Kind::Film);
        assert_eq!(array(json!(["c", "l", {}, null, [null, null, null]])), Kind::Edit);
        assert_eq!(array(json!(["c", "l", {}, null, []])), Kind::Edit);
        assert_eq!(array(json!(["c", "l", {}, null, null, {}, null])), Kind::Edit);
    }

    #[test]
    fn rendering_names_number_as_before_plus_the_camera_looks() {
        assert_eq!(rendering("baseCurve"), 1);
        assert_eq!(rendering("linear"), 4);
        assert_eq!(rendering("cameraLook"), CAMERA_LOOK);
        assert_eq!(rendering("fujiLook:"), CAMERA_LOOK);
        assert_eq!(rendering("fujiLook:Nope"), CAMERA_LOOK);
        assert_eq!(rendering("fujiLook:Provia-ish"), CAMERA_LOOK);
        assert_eq!(rendering("FujiLook:Provia-ish"), 0);
        assert_eq!(rendering("CameraLook"), 0);
        assert_eq!(rendering("default"), 0);
    }

    #[test]
    fn the_camera_look_on_a_raw_draws_as_dng_standard_without_the_edits_curve() {
        let curve = json!([{ "x": 0, "y": 20 }, { "x": 255, "y": 230 }]);
        for name in ["cameraLook", "fujiLook:Nope", "fujiLook:", "fujiLook:provia-ish"] {
            assert_eq!(mark(json!({ "rawToneRendering": name }), true), Kind::None, "{name}");
            for mode in [json!(null), json!(name), json!("dngStandard")] {
                let edit = json!({ "rawToneRendering": name, "rawToneCurve": curve, "rawToneCurveMode": mode });
                assert_eq!(mark(edit, true), Kind::None, "{name}, mode {mode}");
            }
            // Everything else in the edit still counts.
            assert_eq!(mark(json!({ "rawToneRendering": name, "exposure": 0.5 }), true), Kind::Edit, "{name}");
        }
    }

    #[test]
    fn a_shipped_fuji_look_on_a_raw_is_an_edit() {
        for look in SHIPPED_LOOKS {
            let name = format!("{FUJI_LOOK}{look}");
            assert_eq!(mark(json!({ "rawToneRendering": name }), true), Kind::Edit, "{name}");
            assert_eq!(mark(json!({ "rawToneRendering": name }), false), Kind::None, "{name}");
        }
        assert_eq!(mark(json!({ "rawToneRendering": "fujiLook:Classic Chrome-ish" }), true), Kind::Edit);
        assert_eq!(mark(json!({ "rawToneRendering": "fujiLook:Classic Chrome-ish" }), false), Kind::None);
    }

    #[test]
    fn a_curve_mode_naming_a_camera_look_drops_the_curve_elsewhere() {
        let curve = json!([{ "x": 0, "y": 20 }, { "x": 255, "y": 230 }]);
        assert_eq!(mark(json!({ "rawToneCurve": curve }), false), Kind::Edit);
        for mode in ["cameraLook", "fujiLook:Provia-ish", "fujiLook:Nope"] {
            let edit = json!({ "rawToneCurve": curve, "rawToneCurveMode": mode });
            assert_eq!(mark(edit.clone(), false), Kind::None, "{mode}");
            // A RAW in an unknown rendering is edited anyway; the curve adds nothing.
            let without = json!({ "rawToneRendering": "default" });
            let with = json!({ "rawToneCurve": curve, "rawToneCurveMode": mode, "rawToneRendering": "default" });
            assert!(renders(with, true) == renders(without, true), "{mode}");
        }
    }

    /// What a renderer is given for the edit `edit`.
    fn renders(edit: Value, is_raw: bool) -> Rendered {
        let sidecar = json!({ "adjustments": edit }).to_string();
        let facts = crate::read::edit(sidecar.as_bytes()).expect("reads").facts;
        Rendered::of(&facts, &Eyes::of(&facts), is_raw)
    }

    #[test]
    fn camera_raw_sharpening_follows_the_named_rendering() {
        // Drawn as DNG Standard, so only the default sharpening could tell
        // these from an empty edit: they get Camera Raw's, as it does.
        for name in ["cameraLook", "fujiLook:Nope"] {
            let sidecar = json!({ "adjustments": { "rawToneRendering": name } }).to_string();
            let facts = crate::read::edit(sidecar.as_bytes()).expect("reads").facts;
            let mut sharpening = Rendered { words: [0; WORDS], len: 0 };
            sharpening.sharpening(&facts, &Eyes::of(&facts), true, named_rendering(&facts, true));
            let mut camera_raw = Rendered { words: [0; WORDS], len: 0 };
            camera_raw.sharpening(&facts, &Eyes::of(&facts), true, DNG_STANDARD);
            assert!(sharpening == camera_raw, "{name}");
        }
    }

    /// A zigzag of 16 points across the whole range.
    fn zigzag() -> Vec<[f64; 2]> {
        (0..16).map(|i| [f64::from(i) * 17.0, if i % 2 == 0 { 60.0 } else { 200.0 }]).collect()
    }

    #[test]
    fn a_point_on_the_drawn_curve_is_the_one_thinned_away() {
        let mut points = zigzag();
        let x = 5.5 * 17.0;
        points.insert(6, [x, drawn(&zigzag(), x)]);
        let kept = thin(&points);
        assert_eq!(kept, (0..17).filter(|&i| i != 6).collect::<Vec<_>>());

        let json: Vec<Value> = points.iter().map(|[x, y]| json!({ "x": x, "y": y })).collect();
        let thinned = Curve::of(&json);
        let original: Vec<Value> = zigzag().iter().map(|[x, y]| json!({ "x": x, "y": y })).collect();
        let sixteen = Curve::of(&original);
        assert_eq!((thinned.len, thinned.slots), (sixteen.len, sixteen.slots));
    }

    #[test]
    fn a_long_curve_is_spread_to_64_then_thinned_to_16() {
        let spread = spread(100);
        assert_eq!(spread.len(), SPREAD);
        assert_eq!((spread[0], spread[1], spread[63]), (0, 2, 99));
        assert!(spread.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(super::spread(40), (0..40).collect::<Vec<_>>());

        let points: Vec<[f64; 2]> =
            (0..100).map(|i| f64::from(i) * 255.0 / 99.0).map(|x| [x, 255.0 * (x / 255.0).powf(0.6)]).collect();
        let kept = thin(&points);
        assert_eq!(kept.len(), MAX_POINTS);
        assert_eq!((kept[0], kept[15]), (0, 99));
        assert!(kept.windows(2).all(|w| w[0] < w[1]));
    }

    #[test]
    fn a_short_curve_is_kept_whole() {
        let json: Vec<Value> = zigzag().iter().map(|[x, y]| json!({ "x": x, "y": y })).collect();
        let curve = Curve::of(&json);
        assert_eq!(curve.len, 16);
        assert_eq!(curve.slots[15], [255.0, 200.0]);
    }

    #[test]
    fn a_damaged_curve_past_the_last_sample_does_not_panic() {
        let points: Vec<[f64; 2]> = (0..20).map(|i| [300.0 + f64::from(i), 10.0]).collect();
        assert_eq!(thin(&points).len(), MAX_POINTS);
        let mixed: Vec<[f64; 2]> = (0..30).map(|i| [if i % 3 == 0 { 1e300 } else { -5.0 }, f64::from(i)]).collect();
        assert_eq!(thin(&mixed).len(), MAX_POINTS);
        let edit = json!({ "curves": { "luma": (0..40).map(|i| json!({ "x": 255.25 + f64::from(i), "y": 1 })).collect::<Vec<_>>() } });
        assert_eq!(mark(edit, true), Kind::Edit);
    }

    #[test]
    fn the_drawn_curve_passes_through_its_points_and_is_flat_beyond() {
        let points = zigzag();
        for [x, y] in &points {
            assert!((drawn(&points, *x) - y).abs() < 1e-9);
        }
        assert_eq!(drawn(&points, -3.0), 60.0);
        assert_eq!(drawn(&points[..1], 7.0), 7.0);
        let line = [[0.0, 0.0], [255.0, 255.0]];
        assert!((drawn(&line, 100.0) - 100.0).abs() < 1e-9);
    }
}
