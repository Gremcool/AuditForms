"""
app.py
------
DARC Standard Compliance Audit Working Paper: online form.

Run locally:   python app.py            (then open http://localhost:8000)
Production:    gunicorn app:app         (see Procfile; set DATABASE_PATH to a persistent volume)
"""
import base64
import json
import os
import re
import secrets
import time
from datetime import datetime, timedelta
from functools import wraps

from flask import Flask, jsonify, request, send_file, send_from_directory, session
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

import db
import export
import schema

db.init()

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
app.config.update(
    SECRET_KEY=os.getenv("SECRET_KEY") or db.set_meta_if_absent("secret_key", secrets.token_hex(32)),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.getenv("COOKIE_SECURE", "1") != "0",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    MAX_CONTENT_LENGTH=4 * 1024 * 1024,
)

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_fails = {}  # (ip, username) -> [timestamps]


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def current_sections():
    with db.read() as c:
        rows = c.execute("SELECT id, no, title, note, kind, cols, active FROM custom_sections ORDER BY no").fetchall()
    return schema.all_sections([dict(r) for r in rows])


def err(msg, code=400, **extra):
    return jsonify({"error": msg, **extra}), code


def ip():
    return request.access_route[0] if request.access_route else request.remote_addr


def current_user():
    uid = session.get("uid")
    if not uid:
        return None
    with db.read() as c:
        u = c.execute("SELECT * FROM users WHERE id=? AND active=1", (uid,)).fetchone()
    return u


def public_user(u):
    return {
        "id": u["id"], "username": u["username"], "name": u["display_name"], "designation": u["designation"],
        "role": u["role"], "slot": u["sign_slot"], "must_change": False,
    }


def login_required(fn=None, admin=False, allow_pending=False):
    def deco(f):
        @wraps(f)
        def wrapper(*a, **kw):
            u = current_user()
            if not u:
                return err("Please sign in.", 401)
            if admin and u["role"] != "admin":
                return err("Only an administrator can do this.", 403)
            return f(u, *a, **kw)
        return wrapper
    return deco(fn) if fn else deco


@app.before_request
def csrf_guard():
    if request.path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
        if request.headers.get("X-Requested-With") != "darc":
            return err("Request blocked.", 403)


@app.after_request
def headers(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "same-origin"
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
        "font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    )
    if request.path.startswith("/api/") or request.path == "/":
        resp.headers["Cache-Control"] = "no-store"
    return resp


@app.errorhandler(413)
def too_big(_):
    return err("That is too large to save.", 413)


# ---------------------------------------------------------------------------
# pages
# ---------------------------------------------------------------------------
@app.get("/")
def index():
    return send_from_directory("static", "index.html")


@app.get("/healthz")
def healthz():
    return "ok"


@app.get("/api/schema")
@login_required
def get_schema(u):
    return jsonify({"sections": current_sections()})


# ---------------------------------------------------------------------------
# auth
# ---------------------------------------------------------------------------
@app.get("/api/me")
def me():
    u = current_user()
    return jsonify({"user": public_user(u) if u else None})


@app.post("/api/login")
def login():
    b = request.get_json(silent=True) or {}
    username = str(b.get("username", "")).strip().lower()
    key = (ip(), username)
    now = time.time()
    recent = [t for t in _fails.get(key, []) if now - t < 300]
    if len(recent) >= 5:
        return err("Too many attempts. Wait five minutes and try again.", 429)
    with db.read() as c:
        u = c.execute("SELECT * FROM users WHERE username=? AND active=1", (username,)).fetchone()
    if not u or not check_password_hash(u["pw_hash"], str(b.get("password", ""))):
        recent.append(now)
        _fails[key] = recent
        with db.tx() as c:
            db.audit(c, username or "unknown", None, None, "login_failed", {}, ip())
        return err("Username or password is not correct.", 401)
    _fails.pop(key, None)
    session.clear()
    session.permanent = True
    session["uid"] = u["id"]
    with db.tx() as c:
        db.audit(c, u["display_name"], None, None, "login", {}, ip())
    return jsonify({"user": public_user(u)})


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify({"ok": True})


def _check_new_password(pw, old):
    if len(pw) < 10:
        return "Use at least 10 characters."
    if pw == old:
        return "Choose a password different from the current one."
    if pw.lower() in ("password123", "1234567890"):
        return "That password is too easy to guess."
    return None


@app.post("/api/change-password")
@login_required(allow_pending=True)
def change_password(u):
    b = request.get_json(silent=True) or {}
    old, new = str(b.get("old", "")), str(b.get("new", ""))
    if not check_password_hash(u["pw_hash"], old):
        return err("Current password is not correct.", 400)
    msg = _check_new_password(new, old)
    if msg:
        return err(msg)
    with db.tx() as c:
        c.execute("UPDATE users SET pw_hash=?, must_change=0 WHERE id=?", (generate_password_hash(new), u["id"]))
        db.audit(c, u["display_name"], None, None, "password_changed", {}, ip())
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# submissions
# ---------------------------------------------------------------------------
def _sig_summary(sigs, latest_hash):
    """slot -> {'state': 'valid'|'stale', ...} using the latest signature per slot."""
    out = {}
    for s in sigs:
        out[s["slot"]] = s  # later rows override earlier ones (ordered by id)
    return {k: ("valid" if v["content_hash"] == latest_hash else "stale") for k, v in out.items()}


@app.get("/api/papers")
@login_required
def list_papers(u):
    q = (request.args.get("q") or "").strip().lower()
    with db.read() as c:
        rows = c.execute(
            "SELECT p.id, p.created_at, p.created_by, r.rev_no, r.data, r.content_hash, r.saved_at, r.saved_by "
            "FROM papers p JOIN revisions r ON r.paper_id = p.id "
            "AND r.rev_no = (SELECT MAX(rev_no) FROM revisions WHERE paper_id = p.id) "
            "ORDER BY p.id DESC"
        ).fetchall()
        sigs = c.execute("SELECT paper_id, slot, content_hash FROM signatures ORDER BY id").fetchall()
    by_paper = {}
    for s in sigs:
        by_paper.setdefault(s["paper_id"], []).append(s)
    out = []
    for r in rows:
        d = json.loads(r["data"])
        s1 = d.get("s1", {})
        item = {
            "id": r["id"], "wp_ref": s1.get("wp_ref", ""), "title": s1.get("engagement_title", ""),
            "entity": s1.get("entity", ""), "form_date": (d.get("_meta") or {}).get("form_date", ""),
            "created_at": r["created_at"], "created_by": r["created_by"], "rev_no": r["rev_no"],
            "saved_at": r["saved_at"], "saved_by": r["saved_by"],
            "review_status": (d.get("s11") or {}).get("review_status", ""),
            "signatures": _sig_summary(by_paper.get(r["id"], []), r["content_hash"]),
        }
        hay = " ".join([item["wp_ref"], item["title"], item["entity"], item["created_by"], item["form_date"], str(item["id"])]).lower()
        if not q or q in hay:
            out.append(item)
    return jsonify({"papers": out[:500]})


def _validate_head(data):
    s1 = data["s1"]
    for k, label in (("wp_ref", "WP reference"), ("entity", "Entity / auditee"), ("engagement_title", "Engagement title")):
        if not s1.get(k):
            return f"{label} is required."
    if not DATE_RE.match(data["_meta"]["form_date"]):
        return "Choose the date this form is for."
    return None


@app.post("/api/papers")
@login_required
def create_paper(u):
    b = request.get_json(silent=True) or {}
    secs = current_sections()
    try:
        data = schema.normalize(b.get("data"), secs)
    except ValueError as e:
        return err(str(e))
    msg = _validate_head(data)
    if msg:
        return err(msg)
    text = db.canonical(data)
    h = db.sha(text)
    with db.tx() as c:
        pid = c.execute(
            "INSERT INTO papers(created_by_id, created_by, created_at) VALUES (?,?,?)", (u["id"], u["display_name"], db.now_iso())
        ).lastrowid
        c.execute(
            "INSERT INTO revisions(paper_id, rev_no, data, content_hash, saved_by_id, saved_by, saved_at, reason) VALUES (?,?,?,?,?,?,?,?)",
            (pid, 1, text, h, u["id"], u["display_name"], db.now_iso(), "Initial submission"),
        )
        db.audit(c, u["display_name"], pid, 1, "created",
                 {"wp_ref": data["s1"]["wp_ref"], "form_date": data["_meta"]["form_date"], "hash": h}, ip())
    return jsonify({"id": pid, "rev_no": 1})


def _load_paper(c, pid):
    p = c.execute("SELECT * FROM papers WHERE id=?", (pid,)).fetchone()
    if not p:
        return None, None
    revs = c.execute(
        "SELECT rev_no, content_hash, saved_by, saved_at, reason FROM revisions WHERE paper_id=? ORDER BY rev_no", (pid,)
    ).fetchall()
    return p, [dict(r) for r in revs]


@app.get("/api/papers/<int:pid>")
@login_required
def get_paper(u, pid):
    with db.read() as c:
        p, revs = _load_paper(c, pid)
        if not p:
            return err("Submission not found.", 404)
        latest = revs[-1]["rev_no"]
        want = request.args.get("rev", type=int) or latest
        r = c.execute("SELECT data, content_hash FROM revisions WHERE paper_id=? AND rev_no=?", (pid, want)).fetchone()
        if not r:
            return err("Revision not found.", 404)
        sigs = c.execute(
            "SELECT id, rev_no, slot, name, designation, image, signed_at, content_hash FROM signatures WHERE paper_id=? ORDER BY id", (pid,)
        ).fetchall()
    return jsonify({
        "id": pid, "created_at": p["created_at"], "created_by": p["created_by"],
        "latest_rev": latest, "rev_no": want, "content_hash": r["content_hash"],
        "data": json.loads(r["data"]), "revisions": revs, "signatures": [dict(s) for s in sigs],
    })


@app.put("/api/papers/<int:pid>")
@login_required
def revise_paper(u, pid):
    b = request.get_json(silent=True) or {}
    reason = str(b.get("reason", "")).strip()
    if len(reason) < 3:
        return err("Say why you are changing this submission (it is kept in the audit trail).")
    secs = current_sections()
    try:
        data = schema.normalize(b.get("data"), secs)
    except ValueError as e:
        return err(str(e))
    msg = _validate_head(data)
    if msg:
        return err(msg)
    text = db.canonical(data)
    h = db.sha(text)
    with db.tx() as c:
        last = c.execute("SELECT rev_no, data, content_hash FROM revisions WHERE paper_id=? ORDER BY rev_no DESC LIMIT 1", (pid,)).fetchone()
        if not last:
            return err("Submission not found.", 404)
        if int(b.get("base_rev") or 0) != last["rev_no"]:
            return err(f"Someone saved revision {last['rev_no']} while you were editing. Open the latest version and apply your changes again.", 409,
                       latest_rev=last["rev_no"])
        if h == last["content_hash"]:
            return jsonify({"unchanged": True, "rev_no": last["rev_no"]})
        changes = schema.diff(json.loads(last["data"]), data, secs)
        n = last["rev_no"] + 1
        c.execute(
            "INSERT INTO revisions(paper_id, rev_no, data, content_hash, saved_by_id, saved_by, saved_at, reason) VALUES (?,?,?,?,?,?,?,?)",
            (pid, n, text, h, u["id"], u["display_name"], db.now_iso(), reason[:500]),
        )
        db.audit(c, u["display_name"], pid, n, "revised",
                 {"reason": reason[:500], "hash": h, "n_changes": len(changes), "changes": changes[:400]}, ip())
    return jsonify({"id": pid, "rev_no": n})


@app.get("/api/papers/<int:pid>/download")
@login_required
def download(u, pid):
    want = request.args.get("rev", type=int)
    with db.tx() as c:
        p = c.execute("SELECT * FROM papers WHERE id=?", (pid,)).fetchone()
        if not p:
            return err("Submission not found.", 404)
        latest = c.execute("SELECT MAX(rev_no) FROM revisions WHERE paper_id=?", (pid,)).fetchone()[0]
        n = want or latest
        r = c.execute("SELECT * FROM revisions WHERE paper_id=? AND rev_no=?", (pid, n)).fetchone()
        if not r:
            return err("Revision not found.", 404)
        first = c.execute("SELECT saved_at, saved_by FROM revisions WHERE paper_id=? AND rev_no=1", (pid,)).fetchone()
        sigs = [dict(s) for s in c.execute(
            "SELECT slot, name, designation, image, signed_at, content_hash FROM signatures WHERE paper_id=? ORDER BY id", (pid,))]
        db.audit(c, u["display_name"], pid, n, "downloaded", {"format": "docx", "hash": r["content_hash"]}, ip())
    data = json.loads(r["data"])
    meta = {"id": pid, "rev_no": n, "latest_rev": latest, "content_hash": r["content_hash"], "created_at": p["created_at"],
            "created_by": p["created_by"], "saved_at": r["saved_at"], "saved_by": r["saved_by"]}
    buf = export.build_docx(data, meta, sigs, current_sections())
    ref = re.sub(r"[^A-Za-z0-9._-]", "_", data["s1"].get("wp_ref") or f"submission-{pid}")
    return send_file(buf, as_attachment=True, download_name=f"{ref}_rev{n}.docx",
                     mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document")


@app.get("/api/papers/<int:pid>/audit")
@login_required
def paper_audit(u, pid):
    with db.read() as c:
        if not c.execute("SELECT 1 FROM papers WHERE id=?", (pid,)).fetchone():
            return err("Submission not found.", 404)
        rows = c.execute("SELECT id, ts, user, rev_no, action, detail, ip FROM audit_log WHERE paper_id=? ORDER BY id", (pid,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["detail"] = json.loads(r["detail"])
        out.append(d)
    return jsonify({"entries": out})


@app.get("/api/verify")
@login_required
def verify(u):
    return jsonify(db.verify())


# ---------------------------------------------------------------------------
# signing
# ---------------------------------------------------------------------------
def _valid_png(data_url):
    pre = "data:image/png;base64,"
    if not isinstance(data_url, str) or not data_url.startswith(pre) or len(data_url) > 300_000:
        return False
    try:
        raw = base64.b64decode(data_url[len(pre):], validate=True)
    except Exception:
        return False
    return raw[:8] == b"\x89PNG\r\n\x1a\n"


@app.post("/api/papers/<int:pid>/sign")
@login_required
def sign(u, pid):
    b = request.get_json(silent=True) or {}
    slot = b.get("slot")
    if slot not in schema.SLOTS:
        return err("Unknown sign-off line.")
    if u["sign_slot"] != slot:
        return err(f"Your account signs the '{schema.SLOT_LABEL.get(u['sign_slot'], 'n/a')}' line only.", 403)
    if not check_password_hash(u["pw_hash"], str(b.get("password", ""))):
        return err("Password is not correct.", 403)
    if not _valid_png(b.get("image")):
        return err("Add your signature first.")
    with db.tx() as c:
        last = c.execute("SELECT rev_no, data, content_hash FROM revisions WHERE paper_id=? ORDER BY rev_no DESC LIMIT 1", (pid,)).fetchone()
        if not last:
            return err("Submission not found.", 404)
        if int(b.get("rev_no") or 0) != last["rev_no"]:
            return err("This submission changed. Reload it and review the latest revision before signing.", 409)
        dup = c.execute("SELECT 1 FROM signatures WHERE paper_id=? AND slot=? AND content_hash=?", (pid, slot, last["content_hash"])).fetchone()
        if dup:
            return err("This line is already signed on the current revision.", 409)
        data = json.loads(last["data"])
        desig = ((data.get("s11") or {}).get(slot) or {}).get("designation") or u["designation"] or ""
        c.execute(
            "INSERT INTO signatures(paper_id, rev_no, slot, user_id, name, designation, image, signed_at, content_hash, ip) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (pid, last["rev_no"], slot, u["id"], u["display_name"], desig, b["image"], db.now_iso(), last["content_hash"], ip()),
        )
        db.audit(c, u["display_name"], pid, last["rev_no"], "signed",
                 {"slot": slot, "label": schema.SLOT_LABEL[slot], "hash": last["content_hash"]}, ip())
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# administration (people)
# ---------------------------------------------------------------------------
def _clean_username(raw):
    return re.sub(r"[^a-z0-9._-]", "", str(raw or "").lower())[:40]


@app.get("/api/users")
@login_required(admin=True)
def users(u):
    with db.read() as c:
        rows = c.execute("SELECT id, username, display_name, designation, role, sign_slot, active FROM users ORDER BY id").fetchall()
    return jsonify({"users": [dict(r) for r in rows], "slots": [{"k": k, "label": schema.SLOT_LABEL[k]} for k in schema.SLOTS]})


@app.post("/api/users")
@login_required(admin=True)
def add_user(u):
    b = request.get_json(silent=True) or {}
    name = str(b.get("name", "")).strip()[:100]
    username = _clean_username(b.get("username")) or _clean_username(name.split(" ")[0] if name else "")
    if not username or not name:
        return err("Enter the person's full name.")
    password = str(b.get("password") or "").strip() or secrets.token_urlsafe(9)
    if len(password) < 8:
        return err("The password needs at least 8 characters.")
    slot = b.get("slot") if b.get("slot") in schema.SLOTS else None
    role = "admin" if b.get("role") == "admin" else "user"
    with db.tx() as c:
        if c.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            return err(f"The username '{username}' is already taken. Change it and try again.", 409)
        c.execute(
            "INSERT INTO users(username, display_name, designation, role, sign_slot, pw_hash, must_change, created_at) VALUES (?,?,?,?,?,?,0,?)",
            (username, name, str(b.get("designation", "")).strip()[:150], role, slot, generate_password_hash(password), db.now_iso()),
        )
        db.audit(c, u["display_name"], None, None, "user_created", {"username": username, "role": role, "slot": slot}, ip())
    return jsonify({"username": username, "name": name, "password": password})


@app.post("/api/users/<int:uid>/update")
@login_required(admin=True)
def update_user(u, uid):
    b = request.get_json(silent=True) or {}
    slot = b.get("slot") if b.get("slot") in schema.SLOTS else None
    role = "admin" if b.get("role") == "admin" else "user"
    if uid == u["id"] and role != "admin":
        return err("You cannot remove your own administrator access.")
    with db.tx() as c:
        t = c.execute("SELECT username FROM users WHERE id=?", (uid,)).fetchone()
        if not t:
            return err("User not found.", 404)
        c.execute("UPDATE users SET sign_slot=?, role=? WHERE id=?", (slot, role, uid))
        db.audit(c, u["display_name"], None, None, "user_updated", {"username": t["username"], "role": role, "slot": slot}, ip())
    return jsonify({"ok": True})


@app.post("/api/users/<int:uid>/reset")
@login_required(admin=True)
def reset_user(u, uid):
    b = request.get_json(silent=True) or {}
    password = str(b.get("password") or "").strip() or secrets.token_urlsafe(9)
    if len(password) < 8:
        return err("The password needs at least 8 characters.")
    with db.tx() as c:
        t = c.execute("SELECT username, display_name FROM users WHERE id=?", (uid,)).fetchone()
        if not t:
            return err("User not found.", 404)
        c.execute("UPDATE users SET pw_hash=?, must_change=0 WHERE id=?", (generate_password_hash(password), uid))
        db.audit(c, u["display_name"], None, None, "password_reset", {"username": t["username"]}, ip())
    return jsonify({"username": t["username"], "name": t["display_name"], "password": password})


@app.post("/api/users/<int:uid>/active")
@login_required(admin=True)
def set_active(u, uid):
    on = 1 if (request.get_json(silent=True) or {}).get("active") else 0
    if uid == u["id"] and not on:
        return err("You cannot deactivate your own account.")
    with db.tx() as c:
        t = c.execute("SELECT username FROM users WHERE id=?", (uid,)).fetchone()
        if not t:
            return err("User not found.", 404)
        c.execute("UPDATE users SET active=? WHERE id=?", (on, uid))
        db.audit(c, u["display_name"], None, None, "user_active" if on else "user_deactivated", {"username": t["username"]}, ip())
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# administration (form sections)
# ---------------------------------------------------------------------------
@app.get("/api/form-sections")
@login_required(admin=True)
def list_form_sections(u):
    with db.read() as c:
        rows = c.execute("SELECT id, no, title, note, kind, cols, active FROM custom_sections ORDER BY no").fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["cols"] = json.loads(d["cols"])
        out.append(d)
    return jsonify({"sections": out, "next_no": 13 + len(out)})


@app.post("/api/form-sections")
@login_required(admin=True)
def add_form_section(u):
    b = request.get_json(silent=True) or {}
    title = str(b.get("title", "")).strip()[:80]
    note = str(b.get("note", "")).strip()[:500]
    kind = "table" if b.get("kind") == "table" else "questions"
    cols = [str(x).strip()[:60] for x in (b.get("columns") or []) if str(x).strip()][:8]
    if len(title) < 2:
        return err("Give the section a title.")
    if not cols:
        return err("Add at least one column or question.")
    with db.tx() as c:
        n = c.execute("SELECT COUNT(*) FROM custom_sections").fetchone()[0]
        sid, no = f"x{n + 1}", 13 + n
        c.execute(
            "INSERT INTO custom_sections(id, no, title, note, kind, cols, active, created_by, created_at) VALUES (?,?,?,?,?,?,1,?,?)",
            (sid, no, title, note, kind, json.dumps(cols), u["display_name"], db.now_iso()),
        )
        db.audit(c, u["display_name"], None, None, "section_added", {"id": sid, "no": no, "title": title, "kind": kind, "columns": cols}, ip())
    return jsonify({"id": sid, "no": no})


@app.post("/api/form-sections/<sid>/active")
@login_required(admin=True)
def set_form_section_active(u, sid):
    on = 1 if (request.get_json(silent=True) or {}).get("active") else 0
    with db.tx() as c:
        t = c.execute("SELECT title FROM custom_sections WHERE id=?", (sid,)).fetchone()
        if not t:
            return err("Section not found.", 404)
        c.execute("UPDATE custom_sections SET active=? WHERE id=?", (on, sid))
        db.audit(c, u["display_name"], None, None, "section_restored" if on else "section_archived", {"id": sid, "title": t["title"]}, ip())
    return jsonify({"ok": True})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "8000")), debug=False)
