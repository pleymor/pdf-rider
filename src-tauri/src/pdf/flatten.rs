//! Flattening: burn every annotation and filled form field into the page
//! content, so that nothing is left to edit. See `commands::pdf::flatten_pdf`.

use std::collections::HashMap;

use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};

use super::models::Annotation;
use super::writer::{self, FormFieldValue};

/// Font resource name for generated field text (unlikely to clash with the page's own).
const FIELD_FONT: &str = "PRFlatHelv";

/// Flatten `doc` in memory:
/// 1. PDF Rider annotations are drawn into the page content (as on save) and
///    their editable copy (`CCAnnot`) is dropped;
/// 2. form fields get the values the user typed, are drawn with them (text,
///    choices) or with their appearance (check boxes, radios, buttons), and
///    the form (AcroForm, widgets) is removed;
/// 3. other annotations (notes, highlights, stamps... from other tools) are
///    drawn from their appearance and removed; links stay, popups go.
pub fn flatten_document(
    doc: &mut Document,
    annotations: &[Annotation],
    rotation_delta: i64,
    form_fields: &[FormFieldValue],
) -> Result<(), String> {
    let pages: Vec<(u32, ObjectId)> = doc.get_pages().into_iter().collect();

    if rotation_delta != 0 {
        for &(_, page_id) in &pages {
            if let Ok(Object::Dictionary(d)) = doc.get_object_mut(page_id) {
                let cur = d.get(b"Rotate").ok().and_then(|o| o.as_i64().ok()).unwrap_or(0);
                d.set("Rotate", Object::Integer((cur + rotation_delta).rem_euclid(360)));
            }
        }
    }

    // The previous burn streams of PDF Rider annotations are emptied: the
    // annotations are drawn again below, from the current list.
    let meta = writer::load_meta(doc);
    for arr in meta.stream_ids.values() {
        if let Ok(Object::Stream(s)) = doc.get_object_mut((arr[0], arr[1] as u16)) {
            s.set_plain_content(vec![]);
        }
    }

    writer::write_form_fields(doc, form_fields)?;
    let acro = acroform(doc);

    let mut by_page: HashMap<u32, Vec<Annotation>> = HashMap::new();
    for a in annotations {
        by_page.entry(a.page()).or_default().push(a.clone());
    }

    for &(page_num, page_id) in &pages {
        inline_resources(doc, page_id)?;
        // Whatever state the page content leaves behind (an unbalanced q, a
        // transform), what is drawn on top starts from the page's own space.
        isolate_page_content(doc, page_id)?;

        if let Some(anns) = by_page.get(&page_num) {
            writer::write_annotations_for_page(doc, page_id, anns, None)?;
        }

        let mut ops = String::new();
        let mut keep: Vec<Object> = Vec::new();
        let annots: Vec<Object> = doc
            .get_object(page_id).ok()
            .and_then(|o| o.as_dict().ok())
            .and_then(|d| d.get(b"Annots").ok())
            .and_then(|a| match a {
                Object::Array(arr) => Some(arr.clone()),
                Object::Reference(r) => doc.get_object(*r).ok().and_then(|o| o.as_array().ok()).cloned(),
                _ => None,
            })
            .unwrap_or_default();
        let mut font_needed = false;
        for (n, entry) in annots.iter().enumerate() {
            let dict = match entry {
                Object::Reference(r) => match doc.get_object(*r).ok().and_then(|o| o.as_dict().ok()) {
                    Some(d) => d.clone(),
                    None => continue,
                },
                Object::Dictionary(d) => d.clone(),
                _ => continue,
            };
            let subtype = name_of(dict.get(b"Subtype").ok()).unwrap_or_default();
            if subtype == "Link" {
                keep.push(entry.clone());
                continue;
            }
            let flags = dict.get(b"F").ok().and_then(|o| o.as_i64().ok()).unwrap_or(0);
            let hidden = flags & 0b10 != 0 || flags & 0b10_0000 != 0; // Hidden, NoView
            if subtype == "Popup" || hidden {
                continue;
            }
            let Some(rect) = rect_of(doc, &dict) else { continue };

            if subtype == "Widget" && matches!(inherited(doc, &dict, b"FT").as_ref().and_then(|o| name_of(Some(o))).as_deref(), Some("Tx") | Some("Ch")) {
                font_needed |= draw_field_text(doc, &dict, &acro, rect, &mut ops);
                continue;
            }
            if let Some(ap) = appearance(doc, &dict) {
                let xname = format!("PRFlat{n}");
                place_appearance(doc, page_id, ap, &xname, rect, &mut ops)?;
            }
        }
        if font_needed {
            writer::add_font_to_page(doc, page_id, FIELD_FONT, "Helvetica")?;
        }
        if let Ok(Object::Dictionary(d)) = doc.get_object_mut(page_id) {
            if keep.is_empty() { d.remove(b"Annots"); } else { d.set("Annots", Object::Array(keep)); }
        }
        if !ops.is_empty() {
            writer::append_content_stream(doc, page_id, ops.into_bytes())?;
        }
    }

    // No form and no editable annotations left.
    let cat_id = writer::catalog_id(doc)?;
    if let Ok(Object::Dictionary(cat)) = doc.get_object_mut(cat_id) {
        cat.remove(b"AcroForm");
        cat.remove(b"CCAnnot");
    }
    Ok(())
}

/// Write `doc` to `path` as a complete new file: no incremental history (in
/// which the annotations would still be editable), unreferenced objects
/// dropped, streams compressed.
pub fn save_flattened(doc: &mut Document, path: &std::path::Path) -> Result<(), String> {
    doc.prune_objects();
    // Indirect /Length objects (Acrobat, iLovePDF) may sit in object streams
    // that this rewrite drops: give every stream its length directly.
    for obj in doc.objects.values_mut() {
        if let Object::Stream(s) = obj {
            let len = s.content.len() as i64;
            s.dict.set("Length", Object::Integer(len));
        }
    }
    doc.compress();
    doc.save(path).map_err(|e| e.to_string())?;
    Ok(())
}

// ── Helpers ───────────────────────────────────────────────────────────────────

fn name_of(o: Option<&Object>) -> Option<String> {
    match o { Some(Object::Name(n)) => String::from_utf8(n.clone()).ok(), _ => None }
}

fn num(o: &Object) -> Option<f64> {
    match o { Object::Integer(i) => Some(*i as f64), Object::Real(r) => Some(*r as f64), _ => None }
}

fn deref<'a>(doc: &'a Document, o: &'a Object) -> &'a Object {
    match o { Object::Reference(r) => doc.get_object(*r).unwrap_or(o), _ => o }
}

/// Normalised [x0, y0, x1, y1] of an annotation's /Rect.
fn rect_of(doc: &Document, d: &Dictionary) -> Option<[f64; 4]> {
    let arr = deref(doc, d.get(b"Rect").ok()?).as_array().ok()?;
    let v: Vec<f64> = arr.iter().filter_map(|o| num(deref(doc, o))).collect();
    if v.len() != 4 { return None; }
    Some([v[0].min(v[2]), v[1].min(v[3]), v[0].max(v[2]), v[1].max(v[3])])
}

/// A field attribute, inherited through /Parent when the widget lacks it.
fn inherited(doc: &Document, d: &Dictionary, key: &[u8]) -> Option<Object> {
    let mut cur = d.clone();
    for _ in 0..32 {
        if let Ok(v) = cur.get(key) { return Some(deref(doc, v).clone()); }
        let parent = cur.get(b"Parent").ok()?.as_reference().ok()?;
        cur = doc.get_object(parent).ok()?.as_dict().ok()?.clone();
    }
    None
}

fn acroform(doc: &Document) -> Dictionary {
    writer::catalog_id(doc).ok()
        .and_then(|c| doc.get_object(c).ok())
        .and_then(|o| o.as_dict().ok())
        .and_then(|d| d.get(b"AcroForm").ok())
        .and_then(|o| deref(doc, o).as_dict().ok())
        .cloned()
        .unwrap_or_default()
}

/// The normal appearance stream to draw: /AP /N, or its /AS state.
fn appearance(doc: &Document, d: &Dictionary) -> Option<ObjectId> {
    let ap = deref(doc, d.get(b"AP").ok()?).as_dict().ok()?;
    match ap.get(b"N").ok()? {
        Object::Reference(r) => match doc.get_object(*r).ok()? {
            Object::Stream(_) => Some(*r),
            Object::Dictionary(states) => state_stream(d, states),
            _ => None,
        },
        Object::Dictionary(states) => state_stream(d, states),
        _ => None,
    }
}

fn state_stream(d: &Dictionary, states: &Dictionary) -> Option<ObjectId> {
    let state = name_of(d.get(b"AS").ok())?;
    if state == "Off" { return None; }
    states.get(state.as_bytes()).ok()?.as_reference().ok()
}

/// Draw an appearance stream (a form XObject) into `rect`, as viewers do:
/// its /BBox, transformed by its /Matrix, is mapped onto the rectangle.
fn place_appearance(doc: &mut Document, page_id: ObjectId, ap: ObjectId, xname: &str, rect: [f64; 4], ops: &mut String) -> Result<(), String> {
    let (bbox, m) = {
        let Ok(Object::Stream(s)) = doc.get_object(ap) else { return Ok(()) };
        let bbox: Vec<f64> = s.dict.get(b"BBox").ok().and_then(|o| o.as_array().ok())
            .map(|a| a.iter().filter_map(num).collect()).unwrap_or_default();
        let m: Vec<f64> = s.dict.get(b"Matrix").ok().and_then(|o| o.as_array().ok())
            .map(|a| a.iter().filter_map(num).collect()).unwrap_or_else(|| vec![1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        (bbox, m)
    };
    if bbox.len() != 4 || m.len() != 6 { return Ok(()); }
    // Transformed bounding box of the BBox corners.
    let corners = [(bbox[0], bbox[1]), (bbox[2], bbox[1]), (bbox[0], bbox[3]), (bbox[2], bbox[3])];
    let t: Vec<(f64, f64)> = corners.iter().map(|&(x, y)| (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])).collect();
    let (minx, maxx) = t.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.0), b.max(p.0)));
    let (miny, maxy) = t.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.1), b.max(p.1)));
    if maxx - minx <= 0.0 || maxy - miny <= 0.0 { return Ok(()); }
    let sx = (rect[2] - rect[0]) / (maxx - minx);
    let sy = (rect[3] - rect[1]) / (maxy - miny);
    if let Ok(Object::Stream(s)) = doc.get_object_mut(ap) {
        s.dict.set("Type", "XObject");
        s.dict.set("Subtype", "Form");
    }
    writer::add_xobject_to_page(doc, page_id, xname, ap)?;
    ops.push_str(&format!(
        "q\n{sx:.4} 0 0 {sy:.4} {:.4} {:.4} cm\n/{xname} Do\nQ\n",
        rect[0] - minx * sx, rect[1] - miny * sy,
    ));
    Ok(())
}

/// Draw a text or choice field's value in its rectangle, in the size and
/// colour of its /DA (default appearance). Returns whether text was drawn.
fn draw_field_text(doc: &Document, d: &Dictionary, acro: &Dictionary, rect: [f64; 4], ops: &mut String) -> bool {
    let text = match inherited(doc, d, b"V") {
        Some(Object::String(s, _)) => pdf_string(&s),
        Some(Object::Array(a)) => a.iter().filter_map(|o| match deref(doc, o) { Object::String(s, _) => Some(pdf_string(s)), _ => None }).collect::<Vec<_>>().join(", "),
        Some(Object::Name(n)) => String::from_utf8_lossy(&n).into_owned(),
        _ => String::new(),
    };
    if text.is_empty() { return false; }
    let da = inherited(doc, d, b"DA")
        .or_else(|| acro.get(b"DA").ok().cloned())
        .and_then(|o| match o { Object::String(s, _) => Some(String::from_utf8_lossy(&s).into_owned()), _ => None })
        .unwrap_or_default();
    let (w, h) = (rect[2] - rect[0], rect[3] - rect[1]);
    let mut size = da_font_size(&da).unwrap_or(0.0);
    let multiline = inherited(doc, d, b"Ff").and_then(|o| o.as_i64().ok()).unwrap_or(0) & (1 << 12) != 0;
    if size <= 0.0 { size = if multiline { 10.0 } else { (h * 0.7).clamp(4.0, 12.0) }; }
    let align = inherited(doc, d, b"Q").and_then(|o| o.as_i64().ok()).unwrap_or(0);
    let colour = da_colour(&da).unwrap_or_else(|| "0 g".into());
    let char_w = size * 0.5;
    let lines = if multiline { writer::wrap_text(&text, (w - 4.0).max(1.0), char_w) } else { vec![text] };

    ops.push_str(&format!("q\n{:.4} {:.4} {:.4} {:.4} re W n\n{colour}\nBT\n/{FIELD_FONT} {size:.2} Tf\n", rect[0], rect[1], w, h));
    for (i, line) in lines.iter().enumerate() {
        let line_w = line.chars().count() as f64 * char_w;
        let x = match align { 1 => rect[0] + (w - line_w) / 2.0, 2 => rect[2] - 2.0 - line_w, _ => rect[0] + 2.0 };
        let y = if multiline { rect[3] - 2.0 - size * (i as f64 + 1.0) } else { rect[1] + (h - size) / 2.0 + size * 0.22 };
        ops.push_str(&format!("1 0 0 1 {x:.4} {y:.4} Tm\n({}) Tj\n", writer::pdf_escape(line)));
    }
    ops.push_str("ET\nQ\n");
    true
}

/// Font size of a /DA string ("/Helv 10 Tf 0 g").
fn da_font_size(da: &str) -> Option<f64> {
    let t: Vec<&str> = da.split_whitespace().collect();
    let i = t.iter().position(|&w| w == "Tf")?;
    t.get(i.checked_sub(1)?)?.parse().ok()
}

/// Fill colour of a /DA string, as normalised operators.
fn da_colour(da: &str) -> Option<String> {
    let t: Vec<&str> = da.split_whitespace().collect();
    for (i, &w) in t.iter().enumerate() {
        let n = match w { "g" => 1, "rg" => 3, "k" => 4, _ => continue };
        if i < n { continue; }
        let v: Option<Vec<f64>> = t[i - n..i].iter().map(|s| s.parse().ok()).collect();
        let v = v?;
        return Some(format!("{} {w}", v.iter().map(|x| format!("{x:.4}")).collect::<Vec<_>>().join(" ")));
    }
    None
}

/// A PDF text string (PDFDocEncoding or UTF-16BE) as Rust text.
fn pdf_string(b: &[u8]) -> String {
    writer::pdf_text_to_string(b).unwrap_or_default()
}

/// Make the page's /Resources (and its /Font and /XObject) direct
/// dictionaries on the page, copying inherited or referenced ones, so that
/// resources can be added without touching other pages.
fn inline_resources(doc: &mut Document, page_id: ObjectId) -> Result<(), String> {
    let res = inherited_resources(doc, page_id).unwrap_or_default();
    let mut res = res;
    for key in [b"Font".as_slice(), b"XObject".as_slice()] {
        if let Ok(Object::Reference(r)) = res.get(key) {
            let sub = doc.get_object(*r).ok().and_then(|o| o.as_dict().ok()).cloned().unwrap_or_default();
            res.set(key.to_vec(), Object::Dictionary(sub));
        }
    }
    if let Ok(Object::Dictionary(p)) = doc.get_object_mut(page_id) {
        p.set("Resources", Object::Dictionary(res));
    }
    Ok(())
}

fn inherited_resources(doc: &Document, page_id: ObjectId) -> Option<Dictionary> {
    let mut cur = doc.get_object(page_id).ok()?.as_dict().ok()?.clone();
    for _ in 0..32 {
        if let Ok(r) = cur.get(b"Resources") {
            return deref(doc, r).as_dict().ok().cloned();
        }
        let parent = cur.get(b"Parent").ok()?.as_reference().ok()?;
        cur = doc.get_object(parent).ok()?.as_dict().ok()?.clone();
    }
    None
}

/// Wrap the page's existing content in q … Q.
fn isolate_page_content(doc: &mut Document, page_id: ObjectId) -> Result<(), String> {
    let contents: Vec<Object> = match doc.get_object(page_id).ok().and_then(|o| o.as_dict().ok()).and_then(|d| d.get(b"Contents").ok()) {
        Some(Object::Reference(r)) => match doc.get_object(*r) {
            Ok(Object::Array(a)) => a.clone(),
            _ => vec![Object::Reference(*r)],
        },
        Some(Object::Array(a)) => a.clone(),
        _ => return Ok(()),
    };
    let open = doc.add_object(Stream::new(dictionary! {}, b"q\n".to_vec()));
    let close = doc.add_object(Stream::new(dictionary! {}, b"\nQ\n".to_vec()));
    let mut all = vec![Object::Reference(open)];
    all.extend(contents);
    all.push(Object::Reference(close));
    if let Ok(Object::Dictionary(p)) = doc.get_object_mut(page_id) {
        p.set("Contents", Object::Array(all));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pdf::models::{RectAnnotation, RgbColor};
    use crate::pdf::writer;
    use lopdf::{dictionary, Object, ObjectId, Stream, StringFormat};

    /// One-page document (612 × 792) whose content draws a marker, optionally with a form.
    fn base_doc() -> (Document, ObjectId) {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let content = doc.add_object(Stream::new(dictionary! {}, b"BT /F1 12 Tf 72 700 Td (ORIGINAL) Tj ET".to_vec()));
        let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
            "Contents" => content,
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => font } },
        });
        doc.objects.insert(pages_id, Object::Dictionary(dictionary! {
            "Type" => "Pages", "Kids" => vec![page_id.into()], "Count" => 1,
        }));
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", cat);
        (doc, page_id)
    }

    fn catalog(doc: &Document) -> &lopdf::Dictionary {
        let id = doc.trailer.get(b"Root").unwrap().as_reference().unwrap();
        doc.get_object(id).unwrap().as_dict().unwrap()
    }

    /// All content of page 1, decoded and concatenated.
    fn page_ops(doc: &Document) -> String {
        let page_id = *doc.get_pages().get(&1).unwrap();
        String::from_utf8_lossy(&doc.get_page_content(page_id).unwrap()).into_owned()
    }

    fn add_annot(doc: &mut Document, page_id: ObjectId, annot: lopdf::Dictionary) -> ObjectId {
        let id = doc.add_object(annot);
        let page = doc.get_object_mut(page_id).unwrap().as_dict_mut().unwrap();
        let mut arr = page.get(b"Annots").ok().and_then(|o| o.as_array().ok()).cloned().unwrap_or_default();
        arr.push(Object::Reference(id));
        page.set("Annots", arr);
        id
    }

    fn rect_ann() -> Annotation {
        Annotation::Rect(RectAnnotation {
            page: 1, x: 100.0, y: 100.0, width: 50.0, height: 30.0,
            color: RgbColor { r: 255, g: 0, b: 0 }, stroke_width: 2.0,
        })
    }

    fn tmp(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("pdf-rider-flatten-{name}-{}.pdf", std::process::id()))
    }

    #[test]
    fn burns_pdf_rider_annotations_and_drops_their_editable_copy() {
        let (mut doc, page_id) = base_doc();
        // As if it had been saved by PDF Rider before: editable meta + burn stream.
        let sid = writer::write_annotations_for_page(&mut doc, page_id, &[rect_ann()], None).unwrap().unwrap();
        let mut meta = writer::load_meta(&doc);
        meta.annotations = vec![rect_ann()];
        meta.stream_ids.insert(1, [sid.0, sid.1 as u32]);
        writer::save_meta(&mut doc, &meta).unwrap();

        flatten_document(&mut doc, &[rect_ann()], 0, &[]).unwrap();
        let out = tmp("annots");
        save_flattened(&mut doc, &out).unwrap();
        let bytes = std::fs::read(&out).unwrap();
        let saved = Document::load(&out).unwrap();
        let _ = std::fs::remove_file(&out);

        assert!(!catalog(&saved).has(b"CCAnnot"), "PDF Rider no longer sees editable annotations");
        assert!(!bytes.windows(7).any(|w| w == b"CCAnnot"), "and the editable copy is gone from the file");
        assert!(writer::load_meta(&saved).annotations.is_empty());
        let ops = page_ops(&saved);
        assert!(ops.contains("(ORIGINAL) Tj"), "page content kept");
        assert_eq!(ops.matches(" re\n").count(), 1, "the rectangle is drawn once: {ops}");
    }

    #[test]
    fn draws_filled_text_fields_and_removes_the_form() {
        let (mut doc, page_id) = base_doc();
        let field = add_annot(&mut doc, page_id, dictionary! {
            "Type" => "Annot", "Subtype" => "Widget", "FT" => "Tx",
            "T" => Object::String(b"name".to_vec(), StringFormat::Literal),
            "Rect" => vec![100.into(), 600.into(), 300.into(), 620.into()],
            "DA" => Object::String(b"/Helv 10 Tf 0 0 1 rg".to_vec(), StringFormat::Literal),
            "P" => page_id,
        });
        let acro = doc.add_object(dictionary! { "Fields" => vec![field.into()] });
        let cat_id = doc.trailer.get(b"Root").unwrap().as_reference().unwrap();
        doc.get_object_mut(cat_id).unwrap().as_dict_mut().unwrap().set("AcroForm", acro);

        let fields = [FormFieldValue { name: "name".into(), value: "Ada Lovelace".into() }];
        flatten_document(&mut doc, &[], 0, &fields).unwrap();
        let out = tmp("text");
        save_flattened(&mut doc, &out).unwrap();
        let saved = Document::load(&out).unwrap();
        let _ = std::fs::remove_file(&out);

        let ops = page_ops(&saved);
        assert!(ops.contains("(Ada Lovelace) Tj"), "the value is drawn on the page: {ops}");
        assert!(ops.contains("0.0000 0.0000 1.0000 rg"), "in the field's colour");
        assert!(!catalog(&saved).has(b"AcroForm"), "no form left");
        let page = saved.get_object(*saved.get_pages().get(&1).unwrap()).unwrap().as_dict().unwrap();
        assert!(!page.has(b"Annots"), "no widget left");
    }

    #[test]
    fn draws_checked_boxes_from_their_appearance() {
        let (mut doc, page_id) = base_doc();
        let on = doc.add_object(Stream::new(dictionary! {
            "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 12.into(), 12.into()],
        }, b"0 g 2 2 8 8 re f".to_vec()));
        let off = doc.add_object(Stream::new(dictionary! {
            "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 12.into(), 12.into()],
        }, b"".to_vec()));
        let cb = add_annot(&mut doc, page_id, dictionary! {
            "Type" => "Annot", "Subtype" => "Widget", "FT" => "Btn",
            "T" => Object::String(b"agree".to_vec(), StringFormat::Literal),
            "Rect" => vec![50.into(), 500.into(), 62.into(), 512.into()],
            "AS" => "Off", "V" => "Off",
            "AP" => dictionary! { "N" => dictionary! { "Yes" => on, "Off" => off } },
        });
        let acro = doc.add_object(dictionary! { "Fields" => vec![cb.into()] });
        let cat_id = doc.trailer.get(b"Root").unwrap().as_reference().unwrap();
        doc.get_object_mut(cat_id).unwrap().as_dict_mut().unwrap().set("AcroForm", acro);

        flatten_document(&mut doc, &[], 0, &[FormFieldValue { name: "agree".into(), value: "true".into() }]).unwrap();
        let out = tmp("checkbox");
        save_flattened(&mut doc, &out).unwrap();
        let saved = Document::load(&out).unwrap();
        let _ = std::fs::remove_file(&out);

        let ops = page_ops(&saved);
        assert!(ops.contains("50.0000 500.0000 cm"), "the 'Yes' appearance is placed on the box: {ops}");
        assert!(ops.contains(" Do"), "drawn as a form XObject");
        assert!(!catalog(&saved).has(b"AcroForm"));
    }

    #[test]
    fn flattens_other_annotations_but_keeps_links() {
        let (mut doc, page_id) = base_doc();
        let ap = doc.add_object(Stream::new(dictionary! {
            "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 40.into(), 20.into()],
        }, b"1 1 0 rg 0 0 40 20 re f".to_vec()));
        add_annot(&mut doc, page_id, dictionary! {
            "Type" => "Annot", "Subtype" => "Highlight",
            "Rect" => vec![200.into(), 400.into(), 240.into(), 420.into()],
            "AP" => dictionary! { "N" => ap },
        });
        let link = add_annot(&mut doc, page_id, dictionary! {
            "Type" => "Annot", "Subtype" => "Link",
            "Rect" => vec![10.into(), 10.into(), 60.into(), 30.into()],
        });

        flatten_document(&mut doc, &[], 0, &[]).unwrap();
        let ops = page_ops(&doc);
        assert!(ops.contains("200.0000 400.0000 cm"), "the highlight is burned in: {ops}");
        let page = doc.get_object(page_id).unwrap().as_dict().unwrap();
        let annots = page.get(b"Annots").unwrap().as_array().unwrap();
        assert_eq!(annots, &vec![Object::Reference(link)], "only the link stays");
    }

    #[test]
    fn rewrites_files_with_object_streams_and_indirect_lengths() {
        // Acrobat / iLovePDF style input: object streams, indirect /Length.
        let (mut doc, page_id) = base_doc();
        let content_ops = b"0 0 1 rg 300 300 100 100 re f".to_vec();
        let len_id = doc.add_object(Object::Integer(content_ops.len() as i64));
        let content = doc.add_object(Stream::new(dictionary! { "Length" => len_id }, content_ops));
        doc.get_object_mut(page_id).unwrap().as_dict_mut().unwrap().set("Contents", content);
        let input = tmp("objstm-in");
        let mut f = std::fs::File::create(&input).unwrap();
        doc.save_modern(&mut f).unwrap();
        drop(f);

        let mut loaded = Document::load(&input).unwrap();
        flatten_document(&mut loaded, &[rect_ann()], 0, &[]).unwrap();
        let out = tmp("objstm-out");
        save_flattened(&mut loaded, &out).unwrap();
        let saved = Document::load(&out).unwrap();
        let _ = std::fs::remove_file(&input);
        let _ = std::fs::remove_file(&out);

        let ops = page_ops(&saved);
        assert!(ops.contains("300 300 100 100 re"), "original content intact: {ops}");
        assert!(ops.contains(" re\n"), "annotation burned in");
    }
}
