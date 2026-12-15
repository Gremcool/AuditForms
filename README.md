# DARC Standard Compliance Audit Working Paper (online form)

An online version of the paper template: fill it on any date, submit it, review earlier
submissions, edit with a full edit trail, and sign. Flask + SQLite, no external services.

## Run locally
    python -m pip install -r requirements.txt
    COOKIE_SECURE=0 python app.py        # http://localhost:8000

On the **first start** the console prints a one-time temporary password for each account
(emmanuel, eugenie, karangwa). Nobody is forced to change it; anyone can change their own password later from their name menu.
Set `INITIAL_PASSWORD` to give all three the same temporary password instead.

## Deploy on Railway (same way as the OAG tracker)
1. Push this folder to a GitHub repo and create a Railway project from it (the `Procfile` is included).
2. Add a **Volume** (e.g. mounted at `/data`) and set these variables:
   - `DATABASE_PATH=/data/darc_forms.db`   <- without a volume, data is lost on every redeploy
   - `SECRET_KEY=<long random string>`     (optional; one is generated and stored if omitted)
3. After the first deploy, open the service **Logs** and copy the starting passwords.
   They are shown once. If you miss them, delete the database file on the volume and restart,
   or set `INITIAL_PASSWORD` before the first start.
4. Back up the single `.db` file to back up everything (papers, revisions, signatures, audit log).

## How it behaves
- Main screens: sign-in, the form, the list of submissions (plus People for administrators).
- **New working paper** is filled in like a survey: one section per step with Back / Next and a progress bar
  (12 steps). Step 1 must have WP reference, entity and engagement title before Next works.
- **New working paper** is always blank after you submit. A link above the form opens the
  list of previous submissions so you can look before starting a new one.
- **Form date** is chosen by the person; the server also logs the exact submit time (Kigali time).
- **Editing** a submission needs a reason and creates a new revision. Earlier revisions stay readable.
  The **History and changes** section under each submission lists every create, edit (before/after text) and signature.
- **Signing**: each account signs its own line (Prepared by / Reviewed by 1 / Reviewed by 2),
  confirmed with the password. Any later edit marks existing signatures "out of date" until re-signed.
- **Integrity**: saved revisions, signatures and audit entries cannot be changed or deleted
  (database triggers), and audit entries are hash-chained. The "Check record integrity" button in the History section verifies it.
- **Download Word** (button on every submission) gives a .docx laid out like the paper, with signatures.
  Each download is recorded in the history. **Print or save as PDF** uses the browser print dialog.
- A draft of an unsent new form is kept on the person's own device only (browser storage).

## More pages, whenever you need them
- **Extra pages inside a paper:** the last step, "Additional pages", lets anyone add as many pages as they like.
  Each page has a title, notes and an optional table (add or remove columns and rows). They can be added later by
  editing the paper, and they are included in the Word download.
- **New standard sections:** administrators open **Form sections**, type a title and the column headings (or
  questions) and press **Add section**. It appears as step 13, 14, ... in every *new* paper. Archiving a section hides
  it from new papers; papers that already contain it keep their answers and still show it.
- **Papers:** there is no limit on how many you submit.
- **How it works:** an animated guide opens on each person's first sign-in and from the "How it works" button.

## Locked out? Reset the administrator password
In Railway > Variables add `RESET_ADMIN_PASSWORD` with a new password (8+ characters). On the next start the
`karangwa` account takes that password (use `RESET_ADMIN_USER` to name a different account). Papers are untouched.
Sign in, then **delete the variable** and change the password from the menu. Administrators can reset
everyone else from the People tab.

## People (administrator)
Administrators see a **People** tab. Type the person's name and press **Add person**: the username is
made from the name, a password is suggested, and the login details appear ready to copy and send.
From the same page you can change someone's role or sign-off line, reset a password, or deactivate an account.
A user can sign a line only if "Signs as" is set for them.

## Changing the form
Edit `schema.py` (sections, labels, columns, checklist lines). Older submissions keep the
data they were saved with.

## Files
- `app.py` server and API   - `db.py` storage, append-only rules, audit chain   - `export.py` Word download
- `schema.py` the form as data   - `static/` front end (index.html, app.js, style.css, fonts)
