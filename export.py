"""
export.py
---------
Builds a Word (.docx) copy of one revision of a working paper, laid out like the paper template:
navy table headers, the same section titles and wording, signatures embedded.
"""
import base64
import io
from datetime import datetime
from zoneinfo import ZoneInfo

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

import schema

NAVY = "1F4E79"
FONT = "Arial"
TZ = ZoneInfo("Africa/Kigali")


def _fmt_date(s):
    try:
        return datetime.strptime(s, "%Y-%m-%d").strftime("%-d %b %Y")
    except Exception:
        return s or ""


def _fmt_stamp(iso):
    try:
        d = datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=ZoneInfo("UTC")).astimezone(TZ)
        return d.strftime("%-d %b %Y, %H:%M")
    except Exception:
        return iso or ""


def _shade(cell, hex_fill):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_fill)
    tcPr.append(shd)


def _run(p, text, size=8.5, bold=False, italic=False, color=None):
    r = p.add_run(text)
    r.font.name = FONT
    r.font.size = Pt(size)
    r.bold = bold
    r.italic = italic
    if color:
        r.font.color.rgb = RGBColor.from_string(color)
    return r


def _cell_text(cell, text, size=8.5, bold=False, color=None, italic=False):
    cell.text = ""
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.space_before = Pt(0)
    parts = str(text or "").split("\n")
    for i, part in enumerate(parts):
        if i:
            p = cell.add_paragraph()
            p.paragraph_format.space_after = Pt(0)
        _run(p, part, size, bold, italic, color)


def _table(doc, headers, rows, widths=None, label_first=False):
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    for i, h in enumerate(headers):
        c = t.rows[0].cells[i]
        _shade(c, NAVY)
        _cell_text(c, h, 8.5, True, "FFFFFF")
    # repeat header row on each page
    trPr = t.rows[0]._tr.get_or_add_trPr()
    th = OxmlElement("w:tblHeader")
    th.set(qn("w:val"), "true")
    trPr.append(th)
    for row in rows:
        cells = t.add_row().cells
        for i, v in enumerate(row):
            if isinstance(v, dict) and v.get("image"):
                cells[i].text = ""
                p = cells[i].paragraphs[0]
                try:
                    p.add_run().add_picture(io.BytesIO(v["image"]), width=Cm(3.4))
                except Exception:
                    _run(p, "[signature]", 8)
                if v.get("caption"):
                    cp = cells[i].add_paragraph()
                    _run(cp, v["caption"], 7.5, color="555555")
            else:
                is_label = label_first and i == 0
                _cell_text(cells[i], v, 8.5, False)
                if is_label:
                    _shade(cells[i], "EEF3F8")
    if widths:
        wcm = [Cm(w) for w in widths]
        for row in t.rows:
            cells = row.cells  # read once per row; asking for it repeatedly is what made large tables slow
            for i, w in enumerate(wcm):
                cells[i].width = w
    return t


def _heading(doc, text):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(14)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.keep_with_next = True
    _run(p, text, 11.5, True, color=NAVY)


def _note(doc, text):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.keep_with_next = True
    _run(p, text, 8.5, italic=True, color="555555")


def _has_data(s, d):
    def any_val(x):
        if isinstance(x, dict):
            return any(any_val(v) for k, v in x.items() if k != "_id")
        if isinstance(x, list):
            return any(any_val(v) for v in x)
        return bool(x)
    return any_val(d)


def build_docx(data, meta, sigs, sections=None, tmeta=None):
    """
    data  : normalised form data of the revision
    meta  : dict(id, rev_no, latest_rev, content_hash, created_at, created_by, saved_at, saved_by)
    sigs  : list of signature rows (dict with slot, name, designation, image data-url, signed_at, content_hash)
    """
    tmeta = tmeta or schema.template_meta("compliance")
    sections = sections or schema.all_sections("compliance")
    doc = Document()
    sec = doc.sections[0]
    sec.orientation = WD_ORIENT.PORTRAIT
    sec.page_width, sec.page_height = Cm(21), Cm(29.7)
    sec.left_margin = sec.right_margin = Cm(1.5)
    sec.top_margin, sec.bottom_margin = Cm(1.6), Cm(1.6)
    st = doc.styles["Normal"]
    st.font.name = FONT
    st.font.size = Pt(9)

    hp = sec.header.paragraphs[0]
    hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    _run(hp, tmeta["orgline"], 8, True, color="5A5A5A")
    if tmeta.get("confline"):
        hp2 = sec.header.add_paragraph()
        hp2.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        _run(hp2, tmeta["confline"], 7.5, color="888888")
    fp = sec.footer.paragraphs[0]
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _run(fp, tmeta["footer"], 8, color="888888")

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after = Pt(6)
    _run(p, tmeta["title"], 18, True, color=NAVY)
    if tmeta.get("subtitle"):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        _run(p, tmeta["subtitle"], 10, True)
    p = doc.add_paragraph()
    _run(p, tmeta["purpose"], 8.5, italic=True, color="555555")

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(6)
    _run(p, f"Form date: {_fmt_date(data['_meta']['form_date'])}", 9.5, True)
    _run(p, f"     Submission #{meta['id']}, revision {meta['rev_no']} of {meta['latest_rev']}", 9)
    p = doc.add_paragraph()
    _run(p, f"Submitted {_fmt_stamp(meta['created_at'])} by {meta['created_by']}. This revision saved {_fmt_stamp(meta['saved_at'])} "
            f"by {meta['saved_by']}. Fingerprint {meta['content_hash'][:12]}.", 8, color="666666")

    sig_by_slot = {}
    for s in sigs:
        sig_by_slot.setdefault(s["slot"], []).append(s)

    for s in sections:
        sid, t = s["id"], s["type"]
        d = data.get(sid)
        if d is None:  # paper saved before this section existed: treat it as blank
            d = [] if t in ("table", "findings", "extra") else {}
        if s.get("archived") and not _has_data(s, d):
            continue
        if t == "extra" and not d:
            continue
        if not schema.section_visible(s, data):
            continue
        if s.get("part"):
            pp = doc.add_paragraph()
            pp.paragraph_format.space_before = Pt(18)
            pp.paragraph_format.keep_with_next = True
            _run(pp, s["part"]["title"], 13, True, color=NAVY)
            _note(doc, s["part"]["note"])
        _heading(doc, (f"{s['no']}. " if s["no"] else "") + s["title"])
        if s.get("note"):
            _note(doc, s["note"])
        if t == "grid":
            rows = []
            f = s["fields"]
            for i in range(0, len(f), 2):
                left, right = f[i], f[i + 1] if i + 1 < len(f) else None

                def val(fd):
                    if not fd:
                        return ""
                    v = d.get(fd["k"], "")
                    if isinstance(v, list):
                        return ", ".join(v)
                    if isinstance(v, dict):
                        a, b = _fmt_date(v.get("from", "")), _fmt_date(v.get("to", ""))
                        return f"{a} to {b}" if (a and b) else (a or b)
                    return v
                rows.append([left["label"], val(left), right["label"] if right else "", val(right)])
            _table(doc, ["Field", "Details", "Field", "Details"], rows, [3.0, 5.8, 3.0, 5.7], label_first=True)
        elif t == "sheet":
            _table(doc, s["head"], [[fd["label"], d.get(fd["k"], "")] for fd in s["fields"]], [5.0, 13.0], label_first=True)
        elif t == "table":
            cols = s["cols"]
            rows = []
            for r in d:
                rows.append([_fmt_date(r.get(c["k"], "")) if c.get("type") == "date" else r.get(c["k"], "") for c in cols])
            n = len(cols)
            if cols[0]["k"] == "ref" and n > 1:
                ref_w = 1.5
                ws = [ref_w] + [(18.0 - ref_w) / (n - 1)] * (n - 1)
            else:
                ws = [18.0 / n] * n
            _table(doc, [c["label"] for c in cols], rows, ws)
        elif t == "findings":
            for i, f in enumerate(d):
                if len(d) > 1:
                    p = doc.add_paragraph()
                    p.paragraph_format.keep_with_next = True
                    _run(p, f"Finding {i + 1}", 9.5, True, color=NAVY)
                rows = []
                for fd in s["fields"]:
                    v = f.get(fd["k"], "")
                    if fd.get("with_text") and f.get(fd["k"] + "_text"):
                        v = (v + "\n" if v else "") + f[fd["k"] + "_text"]
                    rows.append([fd["label"], v])
                _table(doc, s["head"], rows, [5.0, 13.0], label_first=True)
                doc.add_paragraph().paragraph_format.space_after = Pt(2)
        elif t == "conclusion":
            rows = []
            for it in s["items"]:
                v = d.get(it["k"], {})
                txt = (v.get("answer", "") + ("\n" if v.get("answer") and v.get("text") else "") + v.get("text", ""))
                rows.append([it["label"], txt])
            _table(doc, s["head"], rows, [6.5, 11.5], label_first=True)
        elif t == "signoff":
            rows = []
            for sl in s["slots"]:
                v = d.get(sl["k"], {})
                valid = [x for x in sig_by_slot.get(sl["k"], []) if x["content_hash"] == meta["content_hash"]]
                if valid:
                    sg = valid[-1]
                    try:
                        img = base64.b64decode(sg["image"].split(",", 1)[1])
                    except Exception:
                        img = None
                    cell = {"image": img, "caption": sg["name"]} if img else "Signed"
                    date = _fmt_date(sg["signed_at"][:10])
                else:
                    cell, date = "", ""
                rows.append([sl["label"], v.get("name", ""), v.get("designation", ""), cell, date])
            _table(doc, ["Responsibility", "Name", "Designation", "Signature", "Date"], rows, [3.0, 3.8, 4.4, 4.8, 2.0], label_first=True)
            lab = {o["v"]: o["label"] for o in s["status_options"]}
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(6)
            _run(p, "Review status:  ", 9, True)
            for o in s["status_options"]:
                mark = "\u2612" if d.get("review_status") == o["v"] else "\u2610"
                _run(p, f"{mark} {o['label']}     ", 9)
        elif t == "extra":
            for i, pg in enumerate(d):
                p = doc.add_paragraph()
                p.paragraph_format.space_before = Pt(6)
                p.paragraph_format.keep_with_next = True
                _run(p, f"Page {i + 1}: {pg.get('title') or 'Untitled'}", 10, True, color=NAVY)
                if pg.get("text"):
                    tp = doc.add_paragraph()
                    _run(tp, pg["text"], 9)
                if pg.get("cols"):
                    cols = pg["cols"]
                    rows = [[r["cells"].get(c["_id"], "") for c in cols] for r in pg.get("rows", [])]
                    _table(doc, [c["name"] or " " for c in cols], rows, [18.0 / len(cols)] * len(cols))
        elif t == "checklist":
            rows = [[it["label"], d.get(it["k"], {}).get("answer", ""), d.get(it["k"], {}).get("note", "")] for it in s["items"]]
            _table(doc, s["head"], rows, [9.0, 2.6, 6.4], label_first=True)
        if s.get("foot"):
            _note(doc, s["foot"])

    ap = tmeta.get("appendix")
    if ap and ap["mode"] == "lines":
        _heading(doc, ap["title"])
        for line in ap["lines"]:
            p = doc.add_paragraph(style="List Bullet")
            p.paragraph_format.space_after = Pt(0)
            _run(p, line, 9)
    elif ap and ap["mode"] == "naming":
        ref = (data["s1"].get("wp_ref") or "CA-AREA-NN")
        _heading(doc, ap["title"])
        for label, suf in [("Working paper", ""), ("Criteria", "-CR01"), ("Risk", "-R01"), ("Test", "-T01"),
                           ("Evidence", "-E01"), ("Finding", "-F01"), ("Review note", "-RN01")]:
            p = doc.add_paragraph(style="List Bullet")
            p.paragraph_format.space_after = Pt(0)
            _run(p, f"{label}: ", 9)
            _run(p, ref + suf, 9, True)
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(8)
        _run(p, "Governance note: This is a DARC working-paper template, not a substitute for the approved audit methodology, engagement "
                "programme, applicable professional standards or legal advice. Adapt criteria and procedures to each engagement.",
             8.5, italic=True, color="555555")

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf
