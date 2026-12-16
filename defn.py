"""
defn.py
-------
Everything needed to let an administrator edit a paper type safely.

A paper type's editable description ("definition") is:  {"header": {...}, "sections": [...]}

  * snapshot()          the complete, current definition of a paper type (built from the code defaults + legacy sections)
  * clean_definition()  validates whatever the editor sends and returns a safe, normalised copy (or raises ValueError)

Every saved change becomes a new immutable *version*. A paper remembers the version it was started on, so reading,
editing, signing and downloading an existing paper always shows the wording it was filled in with.
"""
import copy
import hashlib
import json
import re

import schema

ID_RE = re.compile(r"^[a-z][a-z0-9_]{0,23}$")
MAX_SECTIONS = 60
MAX_FIELDS = 40
MAX_COLS = 12
MAX_ITEMS = 60
HEADER_KEYS = (("orgline", 120), ("confline", 200), ("title", 160), ("subtitle", 160), ("purpose", 900), ("footer", 200), ("ref_hint", 30))
SLOT_KEYS = ["prepared", "review1", "review2"]
STATUS = [{"v": "approved", "label": "Approved"}, {"v": "approved_comments", "label": "Approved with comments"},
          {"v": "requires_review", "label": "Requires further review"}]
REQUIRED_HEAD = ["entity", "engagement_title", "wp_ref"]  # the app identifies every paper by these three fields


def canonical(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def def_hash(d):
    return hashlib.sha256(canonical(d).encode("utf-8")).hexdigest()


def _t(v, n):
    return v.strip()[:n] if isinstance(v, str) else ""


def _opts(v, limit=20):
    out = []
    for x in (v if isinstance(v, list) else []):
        t = _t(x, 60)
        if t and t not in out:
            out.append(t)
    return out[:limit]


# ---------------------------------------------------------------------------
# Snapshot of the current definition (used to create version 1 and to reset built-in types to their original wording)
# ---------------------------------------------------------------------------
def header_from_meta(meta):
    return {k: meta.get(k) for k, _ in HEADER_KEYS if meta.get(k) is not None} | {"appendix": copy.deepcopy(meta.get("appendix"))}


def snapshot(tid, row=None, custom_rows=()):
    meta = schema.template_meta(tid, row or {"id": tid, "name": tid, "description": "", "active": 1})
    return {"header": header_from_meta(meta), "sections": schema.all_sections(tid, list(custom_rows))}


def original(tid):
    """The built-in definition exactly as shipped (None for paper types that were created by an administrator)."""
    return snapshot(tid) if tid in schema.TEMPLATES else None


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------
class _Keys:
    """Hands out unique internal names; existing valid names are kept so saved answers stay attached to their field."""

    def __init__(self):
        self.used = set()
        self.n = 0

    def take(self, raw, prefix="n"):
        k = raw if isinstance(raw, str) and ID_RE.match(raw) and raw not in self.used else None
        while k is None:
            self.n += 1
            cand = f"{prefix}{self.n}"
            if cand not in self.used:
                k = cand
        self.used.add(k)
        return k


def _field(f, keys, kind):
    if not isinstance(f, dict):
        raise ValueError("A field is malformed.")
    out = {"k": keys.take(f.get("k")), "label": _t(f.get("label"), 120) or "Field", "ph": _t(f.get("ph"), 160)}
    if f.get("type") in ("daterange", "checks", "date"):
        out["type"] = f["type"]
    if out.get("type") == "checks":
        o = _opts(f.get("options"))
        if o:
            out["options"] = o
        else:
            out.pop("type")
    elif kind == "findings" and _opts(f.get("options")):
        out["options"] = _opts(f.get("options"))
    for flag in ("req", "optional_end", "line", "with_text"):
        if f.get(flag):
            out[flag] = True
    if f.get("hint"):
        out["hint"] = _t(f["hint"], 200)
    lst = _opts(f.get("list"), 10)
    if lst:
        out["list"] = lst
    if isinstance(f.get("pattern"), str) and f["pattern"]:
        try:
            re.compile(f["pattern"])
            out["pattern"] = f["pattern"][:120]
        except re.error:
            pass
    return out


def _col(c, keys):
    if not isinstance(c, dict):
        raise ValueError("A column is malformed.")
    k = keys.take(c.get("k"), "c")
    out = {"k": k, "label": _t(c.get("label"), 100) or "Column", "ph": _t(c.get("ph"), 120)}
    if isinstance(c.get("w"), int) and 1 <= c["w"] <= 30:
        out["w"] = c["w"]
    opts = _opts(c.get("options"))
    if k != "ref" and opts:
        out["options"] = opts
        if c.get("tone"):
            out["tone"] = True
    elif k != "ref" and c.get("type") in ("date", "number"):
        out["type"] = c["type"]
    if "area" in c and k != "ref":
        out["area"] = bool(c["area"])
    return out


def _section(raw, keys_sec):
    t = raw.get("type") if isinstance(raw, dict) else None
    if t not in ("grid", "sheet", "table", "findings", "conclusion", "checklist", "signoff", "extra"):
        raise ValueError("A section has an unknown layout.")
    sid = keys_sec.take(raw.get("id"), "n")
    title = _t(raw.get("title"), 140).upper() or "UNTITLED SECTION"
    s = {"id": sid, "no": _t(raw.get("no"), 8), "title": title, "short": _t(raw.get("short"), 60) or title.capitalize()[:60], "type": t}
    for key, n in (("note", 800), ("foot", 800)):
        if raw.get(key):
            s[key] = _t(raw[key], n)
    if isinstance(raw.get("part"), dict) and _t(raw["part"].get("title"), 140):
        s["part"] = {"title": _t(raw["part"]["title"], 140), "note": _t(raw["part"].get("note"), 800)}
    if isinstance(raw.get("show_if"), dict) and isinstance(raw["show_if"].get("path"), list) and len(raw["show_if"]["path"]) == 2:
        s["show_if"] = {"path": [str(x)[:24] for x in raw["show_if"]["path"]], "any": _opts(raw["show_if"].get("any"), 10)}
    kk = _Keys()
    if t in ("grid", "sheet", "findings"):
        fl = raw.get("fields") if isinstance(raw.get("fields"), list) else []
        if not fl:
            raise ValueError(f"“{s['short']}” needs at least one line.")
        s["fields"] = [_field(f, kk, t) for f in fl[:MAX_FIELDS]]
        if t != "grid":
            h = raw.get("head") if isinstance(raw.get("head"), list) else []
            s["head"] = [_t(h[0], 80) if len(h) > 0 else "Item", _t(h[1], 80) if len(h) > 1 else "Response"]
    elif t == "table":
        cl = raw.get("cols") if isinstance(raw.get("cols"), list) else []
        if not cl:
            raise ValueError(f"“{s['short']}” needs at least one column.")
        s["cols"] = [_col(c, kk) for c in cl[:MAX_COLS]]
        s["seed"] = max(1, min(20, int(raw.get("seed") or 3)))
        s["prefix"] = _t(raw.get("prefix"), 8)
        if raw.get("plain"):
            s["plain"] = True
        if raw.get("wide"):
            s["wide"] = True
    elif t == "conclusion":
        il = raw.get("items") if isinstance(raw.get("items"), list) else []
        if not il:
            raise ValueError(f"“{s['short']}” needs at least one question.")
        s["items"] = []
        for it in il[:MAX_ITEMS]:
            it = it if isinstance(it, dict) else {}
            row = {"k": kk.take(it.get("k"), "q"), "label": _t(it.get("label"), 200) or "Question", "ph": _t(it.get("ph"), 160)}
            if _opts(it.get("options")):
                row["options"] = _opts(it.get("options"))
            if it.get("tall"):
                row["tall"] = True
            s["items"].append(row)
        h = raw.get("head") if isinstance(raw.get("head"), list) else []
        s["head"] = [_t(h[0], 80) if len(h) > 0 else "Question", _t(h[1], 80) if len(h) > 1 else "Answer"]
    elif t == "checklist":
        il = raw.get("items") if isinstance(raw.get("items"), list) else []
        if not il:
            raise ValueError(f"“{s['short']}” needs at least one item.")
        s["items"] = [{"k": kk.take((it or {}).get("k") if isinstance(it, dict) else None, "c"),
                       "label": _t((it or {}).get("label") if isinstance(it, dict) else "", 200) or "Item"} for it in il[:MAX_ITEMS]]
        s["options"] = _opts(raw.get("options")) or ["Yes", "No", "N/A"]
        h = raw.get("head") if isinstance(raw.get("head"), list) else []
        s["head"] = [(_t(h[i], 80) if len(h) > i else d) for i, d in enumerate(["Requirement", "Yes / No / N/A", "Note / reference"])]
    elif t == "signoff":
        by = {x.get("k"): x for x in (raw.get("slots") or []) if isinstance(x, dict)}
        s["slots"] = []
        for k, dl in zip(SLOT_KEYS, ["Prepared by", "Reviewed by 1", "Reviewed by 2"]):
            x = by.get(k, {})
            s["slots"].append({"k": k, "label": _t(x.get("label"), 60) or dl, "name": _t(x.get("name"), 100), "designation": _t(x.get("designation"), 120)})
        s["status_options"] = copy.deepcopy(STATUS)
    return s


def clean_definition(d):
    """Validate an edited definition. Returns a safe copy or raises ValueError with a message an administrator can act on."""
    if not isinstance(d, dict):
        raise ValueError("The form is malformed. Reload the page and try again.")
    h = d.get("header") if isinstance(d.get("header"), dict) else {}
    header = {k: _t(h.get(k), n) for k, n in HEADER_KEYS}
    if not header["title"]:
        raise ValueError("Give the paper a heading (title).")
    ap = h.get("appendix")
    if isinstance(ap, dict) and ap.get("mode") in ("naming", "lines") and _t(ap.get("title"), 140):
        header["appendix"] = {"mode": ap["mode"], "title": _t(ap["title"], 140)}
        if ap["mode"] == "lines":
            header["appendix"]["lines"] = [_t(x, 300) for x in (ap.get("lines") or []) if _t(x, 300)][:12]
    else:
        header["appendix"] = None
    raw = d.get("sections") if isinstance(d.get("sections"), list) else []
    if not raw:
        raise ValueError("A paper needs at least one section.")
    if len(raw) > MAX_SECTIONS:
        raise ValueError(f"A paper can have at most {MAX_SECTIONS} sections.")
    ks = _Keys()
    sections = [_section(r, ks) for r in raw]
    # --- rules the rest of the app depends on
    head = next((s for s in sections if s["id"] == "s1"), None)
    if not head or head["type"] != "grid":
        raise ValueError("The first section (document details) must stay: it holds the WP reference, entity and title of every paper.")
    for k in REQUIRED_HEAD:
        f = next((f for f in head["fields"] if f["k"] == k), None)
        if not f:
            raise ValueError("The document details must keep “Entity / auditee”, “Engagement title” and “WP reference”.")
        f["req"] = True
    if sections[0]["id"] != "s1":
        sections.insert(0, sections.pop(sections.index(head)))
    sign = [s for s in sections if s["type"] == "signoff"]
    if not sign:
        raise ValueError("The sign-off section must stay, because signatures depend on it.")
    for extra in sign[1:]:
        sections.remove(extra)
    ex = [s for s in sections if s["type"] == "extra"]
    for e in ex[1:]:
        sections.remove(e)
    fields = {s["id"]: {f["k"]: f for f in s.get("fields", [])} for s in sections if s["type"] in ("grid", "sheet")}
    for s in sections:  # a condition must point at a tick-box field that still exists
        c = s.get("show_if")
        if c:
            f = fields.get(c["path"][0], {}).get(c["path"][1])
            if not f or f.get("type") != "checks" or not c["any"]:
                s.pop("show_if")
    return {"header": header, "sections": sections}
