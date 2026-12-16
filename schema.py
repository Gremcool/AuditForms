"""
schema.py
---------
The Standard Compliance Audit Working Paper, described as data.

This is the single source of truth. The browser builds the form from it
(served at /api/schema) and the server uses it to validate what is saved and to
write human-readable audit-trail entries ("Section 3 > CR-02 > Clause: old -> new").

To change the form later (add a field, rename a column, add a checklist line)
edit this file only. Older submissions keep the exact data they were saved with.
"""

# ---------------------------------------------------------------------------
# Section definitions
# ---------------------------------------------------------------------------
SECTIONS = [
    {
        "id": "s1", "no": "1", "title": "WORKING PAPER IDENTIFICATION AND CONTROL",
        "short": "Identification and control", "type": "grid",
        "fields": [
            {"k": "entity", "label": "Entity / auditee", "ph": "Legal entity / department", "req": True},
            {"k": "engagement_title", "label": "Engagement title", "ph": "Compliance audit title", "req": True},
            {"k": "process", "label": "Process / activity", "ph": "Process under review"},
            {"k": "location", "label": "Location / business unit", "ph": "Location"},
            {"k": "audit_period", "label": "Audit period", "type": "daterange", "ph": "Start date - end date"},
            {"k": "fieldwork", "label": "Fieldwork date", "type": "daterange", "ph": "Date(s)", "optional_end": True},
            {"k": "wp_ref", "label": "WP reference", "ph": "CA-PROC-01", "req": True, "pattern": r"^CA-[A-Z0-9]+-\d{2,}$",
             "hint": "Format CA-[AREA]-[NN], for example CA-PROC-01"},
            {"k": "programme_ref", "label": "Related audit programme ref.", "ph": "Reference"},
            {"k": "prepared_by", "label": "Prepared by", "ph": "Name / title / date"},
            {"k": "reviewed_1", "label": "Reviewed by 1", "ph": "Name / title / date"},
            {"k": "reviewed_2", "label": "Reviewed by 2", "ph": "Name / title / date"},
            {"k": "version_status", "label": "Version / status", "ph": "Version / draft / final",
             "list": ["Draft", "Draft v0.1", "Final", "Final v1.0"]},
        ],
    },
    {
        "id": "s2", "no": "2", "title": "AUDIT OBJECTIVE, SCOPE AND APPROACH",
        "short": "Objective, scope and approach", "type": "sheet",
        "head": ["Element", "Required documentation"],
        "fields": [
            {"k": "objective", "label": "Audit objective", "ph": "What compliance question will this working paper answer?"},
            {"k": "scope", "label": "Scope", "ph": "Processes, sites, systems, transactions, people and period covered"},
            {"k": "out_of_scope", "label": "Out of scope / limitations", "ph": "Exclusions, data constraints, access restrictions and their effect"},
            {"k": "risk_rationale", "label": "Risk rationale", "ph": "Why this area is material or risk-prone"},
            {"k": "approach", "label": "Audit approach", "ph": "Inspection, inquiry, observation, reperformance, confirmation, data analysis"},
        ],
    },
    {
        "id": "s3", "no": "3", "title": "COMPLIANCE CRITERIA REGISTER",
        "short": "Compliance criteria register", "type": "table",
        "note": "Criteria must be authoritative, applicable to the auditee and effective during the period tested. "
                "Quote the exact clause or paragraph where possible. Do not rely on an unverified summary of a law, policy or SOP.",
        "prefix": "CR-", "seed": 3,
        "cols": [
            {"k": "ref", "label": "Criteria ref.", "w": 8, "ph": "CR-01"},
            {"k": "source", "label": "Source / document title", "ph": "Law / regulation / contract / policy / SOP", "area": True},
            {"k": "clause", "label": "Clause / requirement", "ph": "Exact clause and requirement", "area": True},
            {"k": "version", "label": "Version / effective date", "ph": "Version / date"},
            {"k": "owner", "label": "Responsible owner", "ph": "Owner"},
            {"k": "evidence", "label": "Evidence of compliance expected", "ph": "What record demonstrates compliance?", "area": True},
        ],
    },
    {
        "id": "s4", "no": "4", "title": "RISK AND CONTROL ASSESSMENT",
        "short": "Risk and control assessment", "type": "table",
        "prefix": "R-", "seed": 2,
        "cols": [
            {"k": "ref", "label": "Risk ref.", "w": 7, "ph": "R-01"},
            {"k": "risk", "label": "Compliance risk statement", "ph": "What could fail and why?", "area": True},
            {"k": "inherent", "label": "Inherent risk rating", "ph": "High / Medium / Low", "options": ["High", "Medium", "Low"]},
            {"k": "control", "label": "Key control / control owner", "ph": "Control and owner", "area": True},
            {"k": "frequency", "label": "Control frequency", "ph": "Per transaction / monthly etc."},
            {"k": "evidence", "label": "Expected control evidence", "ph": "Evidence", "area": True},
            {"k": "residual", "label": "Residual risk / rationale", "ph": "Assessment", "area": True},
        ],
    },
    {
        "id": "s5", "no": "5", "title": "POPULATION, DATA RELIABILITY AND SAMPLE SELECTION",
        "short": "Population and sample", "type": "sheet",
        "head": ["Item", "Description / result"],
        "fields": [
            {"k": "population_def", "label": "Population definition and period", "ph": "Define the complete population and dates"},
            {"k": "population_src", "label": "Population source and owner", "ph": "System report / register / custodian"},
            {"k": "completeness", "label": "Completeness and accuracy checks", "ph": "Reconcile totals, sequence checks, filters, report parameters, duplicates"},
            {"k": "population_size", "label": "Population size / value", "ph": "Number of items and total value, where relevant"},
            {"k": "sampling_method", "label": "Sampling method and rationale", "ph": "Risk-based / judgmental / random / statistical; explain why"},
            {"k": "sample_size", "label": "Sample size and coverage", "ph": "Number selected, value coverage, locations / categories covered"},
            {"k": "limitations", "label": "Limitations", "ph": "Non-statistical sample, unavailable records, exclusions; no unsupported projection"},
        ],
    },
    {
        "id": "s6", "no": "6", "title": "COMPLIANCE TEST PROGRAM AND RESULTS",
        "short": "Test program and results", "type": "table",
        "note": "For each test, document the procedure actually performed, the evidence inspected, the sample item, the result "
                "and the evidence reference. Use Pass / Exception / Not applicable. Explain every exception and link it to Section 7.",
        "prefix": "T-", "seed": 3, "wide": True,
        "cols": [
            {"k": "ref", "label": "Test ref.", "w": 7, "ph": "T-01"},
            {"k": "criteria", "label": "Criteria / control tested", "ph": "CR-01 / control", "area": True},
            {"k": "procedure", "label": "Procedure performed", "ph": "Exact steps performed", "area": True},
            {"k": "item", "label": "Sample / item ID", "ph": "Item ID"},
            {"k": "evidence", "label": "Evidence ref.", "ph": "E-01"},
            {"k": "result", "label": "Result (P/E/NA)", "ph": "P/E/NA", "options": ["P", "E", "NA"], "tone": True},
            {"k": "exception", "label": "Exception ref.", "ph": "F-01 or N/A"},
            {"k": "auditor_date", "label": "Auditor / date", "ph": "Initials/date"},
        ],
    },
    {
        "id": "s7", "no": "7", "title": "EXCEPTION / NON-COMPLIANCE ANALYSIS",
        "short": "Exception analysis", "type": "findings",
        "note": "A defensible exception links condition to criteria and evidence. Separate confirmed facts from possible causes. "
                "Quantify extent and exposure where reliable information is available.",
        "head": ["Field", "Documented analysis"],
        "fields": [
            {"k": "title", "label": "Finding reference and title", "ph": "CA-AREA-F01 - concise title", "line": True},
            {"k": "criteria", "label": "Criteria - what should happen?", "ph": "Exact obligation and clause"},
            {"k": "condition", "label": "Condition - what was found?", "ph": "Factual description, dates, sample IDs and evidence refs."},
            {"k": "extent", "label": "Extent - how much / how often?", "ph": "Number tested, number failed, value, period, locations; explain limits"},
            {"k": "cause", "label": "Cause - why did it happen?", "ph": "Validated root cause; distinguish unconfirmed explanation"},
            {"k": "effect", "label": "Effect / risk - why does it matter?", "ph": "Actual or potential financial, operational, legal, regulatory, service or reputational impact"},
            {"k": "rating", "label": "Risk rating and rationale", "ph": "High / Medium / Low under approved DARC methodology",
             "options": ["High", "Medium", "Low"], "with_text": True},
            {"k": "mgmt_response", "label": "Management response", "ph": "Auditee response, factual explanation and disagreement if any"},
            {"k": "action", "label": "Recommended action", "ph": "Specific, practical action addressing the cause"},
            {"k": "owner_date", "label": "Action owner and target date", "ph": "Named accountable owner / agreed due date", "line": True},
        ],
    },
    {
        "id": "s8", "no": "8", "title": "EVIDENCE REGISTER AND CROSS-REFERENCING",
        "short": "Evidence register", "type": "table",
        "prefix": "E-", "seed": 3, "wide": True,
        "foot": "Evidence should be relevant, reliable, sufficient for the purpose and traceable to its source. Record whether evidence "
                "is original, system-generated, copied, externally obtained or based on inquiry. Corroborate inquiry where necessary.",
        "cols": [
            {"k": "ref", "label": "Evidence ref.", "w": 7, "ph": "E-01"},
            {"k": "desc", "label": "Document / record description", "ph": "Document name and description", "area": True},
            {"k": "source", "label": "Source / custodian", "ph": "Department / person"},
            {"k": "received", "label": "Date received", "ph": "Date", "type": "date"},
            {"k": "period", "label": "Period covered", "ph": "Period"},
            {"k": "linked", "label": "Test / finding linked", "ph": "T-01 / F-01"},
            {"k": "storage", "label": "Storage location / file name", "ph": "Folder / hyperlink", "area": True},
        ],
    },
    {
        "id": "s9", "no": "9", "title": "OVERALL WORKING PAPER CONCLUSION",
        "short": "Overall conclusion", "type": "conclusion",
        "head": ["Conclusion question", "Auditor conclusion / supporting reference"],
        "items": [
            {"k": "q1", "label": "Were the applicable criteria identified and verified?", "ph": "Yes / No / Partial; explain",
             "options": ["Yes", "No", "Partial"]},
            {"k": "q2", "label": "Did the tested controls / activities comply with criteria?",
             "ph": "Compliant / Partially compliant / Non-compliant / Unable to conclude; explain",
             "options": ["Compliant", "Partially compliant", "Non-compliant", "Unable to conclude"]},
            {"k": "q3", "label": "Are exceptions isolated or potentially systemic?", "ph": "Evidence-based assessment and limitation"},
            {"k": "q4", "label": "Is additional testing or escalation required?", "ph": "Yes / No; action and reason",
             "options": ["Yes", "No"]},
            {"k": "q5", "label": "Overall conclusion", "ph": "Concise conclusion directly answering the objective; cite test and evidence refs.", "tall": True},
        ],
    },
    {
        "id": "s10", "no": "10", "title": "REVIEW NOTES AND CLEARANCE",
        "short": "Review notes and clearance", "type": "table",
        "prefix": "RN-", "seed": 2,
        "cols": [
            {"k": "ref", "label": "Review note ref.", "w": 8, "ph": "RN-01"},
            {"k": "comment", "label": "Reviewer comment / question", "ph": "Reviewer note", "area": True},
            {"k": "response", "label": "Auditor response and action taken", "ph": "Response", "area": True},
            {"k": "evref", "label": "Evidence / WP ref.", "ph": "Reference"},
            {"k": "cleared", "label": "Cleared by / date", "ph": "Name / date"},
        ],
    },
    {
        "id": "s11", "no": "11", "title": "FORMAL PREPARATION AND REVIEW SIGN-OFF",
        "short": "Sign-off", "type": "signoff",
        "slots": [
            {"k": "prepared", "label": "Prepared by", "name": "Emmanuel Uwimana", "designation": ""},
            {"k": "review1", "label": "Reviewed by 1", "name": "Eugenie Nyiraneza", "designation": "Audit Rank (IAM)"},
            {"k": "review2", "label": "Reviewed by 2", "name": "Karangwa Faustin",
             "designation": "Director, Audit, Risk & Compliance (DARC)"},
        ],
        "status_options": [
            {"v": "approved", "label": "Approved"},
            {"v": "approved_comments", "label": "Approved with comments"},
            {"v": "requires_review", "label": "Requires further review"},
        ],
    },
    {
        "id": "s12", "no": "12", "title": "WORKING PAPER COMPLETION CHECKLIST",
        "short": "Completion checklist", "type": "checklist",
        "head": ["Completion requirement", "Yes / No / N/A", "Reviewer note / reference"],
        "items": [
            {"k": "c1", "label": "Objective, scope, period and WP reference are complete."},
            {"k": "c2", "label": "Criteria are authoritative, applicable and version-verified."},
            {"k": "c3", "label": "Risks and relevant controls are documented."},
            {"k": "c4", "label": "Population completeness and sample selection are supported."},
            {"k": "c5", "label": "Procedures are reproducible and results are recorded for each test."},
            {"k": "c6", "label": "Evidence is indexed, traceable and cross-referenced."},
            {"k": "c7", "label": "Exceptions link criteria, condition, cause, effect and evidence."},
            {"k": "c8", "label": "Management responses and action owners are recorded where applicable."},
            {"k": "c9", "label": "Conclusion is consistent with evidence and scope limitations."},
            {"k": "c10", "label": "Review notes are cleared and sign-offs are dated."},
        ],
        "options": ["Yes", "No", "N/A"],
    },
]

EXTRA_SECTION = {
    "id": "xp", "no": "", "title": "ADDITIONAL PAGES", "short": "Additional pages", "type": "extra",
    "note": "Need more room? Add as many extra pages as this audit needs. Each page has a title, notes and, if you want one, a table.",
}

# ---------------------------------------------------------------------------
# Helpers for writing a template compactly
# ---------------------------------------------------------------------------
PH = "Enter details"


def _table(sid, no, title, short, cols, seed, prefix="", plain=False, **kw):
    """A table section. A column given as {'ref': True, ...} is the numbered reference column."""
    out, i = [], 0
    for c in cols:
        c = dict(c)
        if c.pop("ref", False):
            c.update({"k": "ref", "w": 7})
            c.setdefault("ph", (prefix or "") + ("1" if plain else "01"))
        else:
            i += 1
            c["k"] = f"c{i}"
            c.setdefault("ph", PH)
            c.setdefault("area", "options" not in c and c.get("type") not in ("date", "number"))
        out.append(c)
    d = {"id": sid, "no": no, "title": title, "short": short, "type": "table", "cols": out, "seed": seed, "prefix": prefix}
    if plain:
        d["plain"] = True
    d.update(kw)
    return d


def _sheet(sid, no, title, short, head, rows, **kw):
    return {"id": sid, "no": no, "title": title, "short": short, "type": "sheet", "head": head,
            "fields": [{"k": f"f{i + 1}", "label": l, "ph": p} for i, (l, p) in enumerate(rows)], **kw}


def _concl(sid, no, title, short, head, rows, options, **kw):
    return {"id": sid, "no": no, "title": title, "short": short, "type": "conclusion", "head": head,
            "items": [{"k": f"q{i + 1}", "label": l, "ph": p, "options": options} for i, (l, p) in enumerate(rows)], **kw}


_SLOTS_BLANK = [
    {"k": "prepared", "label": "Prepared by", "name": "", "designation": ""},
    {"k": "review1", "label": "Reviewed by 1", "name": "", "designation": ""},
    {"k": "review2", "label": "Reviewed by 2", "name": "", "designation": ""},
]
_STATUS = [{"v": "approved", "label": "Approved"}, {"v": "approved_comments", "label": "Approved with comments"},
           {"v": "requires_review", "label": "Requires further review"}]
_CONCL_OPTS = ["Yes", "No", "N/A"]
_RES_OPTS = ["Pass", "Exception", "N/A"]

# ---------------------------------------------------------------------------
# Template 2: Financial and Compliance Audit Working Paper (from the PDF template)
# ---------------------------------------------------------------------------
FINCOMP_SECTIONS = [
    {"id": "s1", "no": "", "title": "DOCUMENT CONTROL", "short": "Document control", "type": "grid",
     "fields": [
         {"k": "entity", "label": "Entity / auditee", "ph": "Name", "req": True},
         {"k": "department", "label": "Department / location", "ph": "Name"},
         {"k": "engagement_title", "label": "Engagement title", "ph": "Title", "req": True},
         {"k": "audit_type", "label": "Audit type", "type": "checks", "options": ["Financial", "Compliance"], "req": True,
          "hint": "Tick one or both. The matching part of the paper (Part A and/or Part B) is then added as steps."},
         {"k": "audit_period", "label": "Audit period", "type": "daterange", "ph": "From - To"},
         {"k": "wp_ref", "label": "WP reference", "ph": "FA-01 or CA-01", "req": True, "pattern": r"^(FA|CA)-[A-Z0-9]*\d{2,}$",
          "hint": "For example FA-01 (financial) or CA-01 (compliance)"},
         {"k": "prepared_by", "label": "Prepared by", "ph": "Name / title / date"},
         {"k": "reviewed_by", "label": "Reviewed by", "ph": "Name / title / date"},
     ]},
    _sheet("f1", "1", "PURPOSE AND AUDIT OBJECTIVE", "Purpose and objective", ["Item", "Working paper documentation"], [
        ("Purpose", "Why this procedure is being performed"),
        ("Audit objective", "What the procedure is intended to establish"),
        ("Specific risks addressed", "Relevant financial / compliance risks"),
        ("Expected outcome", "Evidence or assurance expected")]),
    _table("f2", "2", "CRITERIA, ASSERTIONS AND RISK ASSESSMENT", "Criteria and risk", [
        {"label": "Criteria / source"}, {"label": "Relevant requirement or assertion"},
        {"label": "Risk if not met"}, {"label": "WP cross-reference"}], 4,
        foot="Financial audit examples: existence, completeness, accuracy, valuation, rights and obligations, cut-off, classification and "
             "presentation. Compliance examples: applicable law, regulation, contract, policy, SOP, approval authority and reporting obligation."),
    _sheet("f3", "3", "SCOPE AND METHODOLOGY", "Scope and methodology", ["Area", "Description"], [
        ("Period / dates covered", PH), ("Locations / systems / processes", PH), ("Population and data source", PH),
        ("Methodology (inspection, inquiry, observation, recalculation, confirmation, analytics)", PH),
        ("Scope limitations / exclusions", PH)]),
    _table("f4", "4", "SAMPLE SELECTION AND COVERAGE", "Sample selection", [
        {"label": "Population description"}, {"label": "Population size / value"}, {"label": "Sampling method"},
        {"label": "Sample size"}, {"label": "Selection rationale"}, {"label": "WP reference"}], 3, wide=True,
        foot="Document the population completeness check, sampling approach, selection basis, sample coverage and any deviations. Explain why the "
             "sample is sufficient for the procedure; do not imply statistical assurance unless statistical sampling was used."),
    _table("f5", "5", "AUDIT PROCEDURES AND TEST RESULTS", "Procedures and results", [
        {"label": "Step", "ref": True}, {"label": "Procedure performed"}, {"label": "Evidence examined / source"},
        {"label": "Sample / transaction ID"}, {"label": "Result (Pass / Exception / N/A)", "options": _RES_OPTS, "tone": True, "ph": "Select"},
        {"label": "Evidence ref."}, {"label": "Auditor initials"}], 5, plain=True, wide=True,
        foot="Record what was actually done, by whom and when. For each exception, identify the specific item, expected requirement, actual "
             "condition, amount or exposure (where applicable), and supporting evidence."),
    _table("f6", "6", "EXCEPTIONS / FINDINGS REGISTER", "Findings register", [
        {"label": "Finding ref.", "ref": True}, {"label": "Condition / exception"}, {"label": "Criteria breached"},
        {"label": "Cause (if established)"}, {"label": "Risk / effect / exposure"}, {"label": "Management response / action ref."}], 3,
        prefix="F-", wide=True),
    _sheet("f7", "7", "WORKING PAPER CONCLUSION", "Conclusion", ["Conclusion element", "Auditor assessment"], [
        ("Overall result against objective", "State conclusion, supported by evidence"),
        ("Exceptions and their significance", "State conclusion, supported by evidence"),
        ("Impact on audit opinion / compliance assessment (if applicable)", "State conclusion, supported by evidence"),
        ("Conclusion and any further work required", "State conclusion, supported by evidence")]),
    _table("f8", "8", "EVIDENCE INDEX AND CROSS-REFERENCES", "Evidence index", [
        {"label": "Evidence ref.", "ref": True}, {"label": "Document / record description"}, {"label": "Date / period"},
        {"label": "Source / custodian"}, {"label": "Relevant test step / finding"}, {"label": "File location / link"}], 4,
        prefix="E-", wide=True,
        foot="Use a consistent reference convention, for example FA-01-E01 or CA-01-E01. Ensure every material statement, exception and "
             "conclusion can be traced to indexed evidence."),
    _table("f9", "9", "REVIEW NOTES AND CLEARANCE", "Review notes", [
        {"label": "Review note ref.", "ref": True}, {"label": "Reviewer comment / query"}, {"label": "Response / action taken"},
        {"label": "Prepared by / date"}, {"label": "Reviewer clearance / date"}], 3, prefix="RN-"),
    {"id": "f10", "no": "10", "title": "FORMAL WORKING PAPER SIGN-OFF", "short": "Sign-off", "type": "signoff",
     "slots": [dict(x) for x in _SLOTS_BLANK], "status_options": [dict(x) for x in _STATUS],
     "foot": "Sign-off confirms review of the working paper and supporting evidence; it does not replace engagement-level approval where required."},
    # ---- Part A: financial audit
    _table("a1", "A1", "FINANCIAL STATEMENT AREA / ACCOUNT", "A1 Account", [
        {"label": "Financial statement line / account"}, {"label": "GL / SAP account code"}, {"label": "Period-end balance (FRW)", "type": "number"},
        {"label": "Lead schedule ref."}, {"label": "Materiality / performance materiality"}], 2,
        part={"title": "PART A - FINANCIAL AUDIT TESTING",
              "note": "Complete this part for financial statement balances, classes of transactions and disclosures. Tailor procedures to assessed "
                      "risks and the applicable financial reporting framework and auditing standards."},
        show_if={"path": ["s1", "audit_type"], "any": ["Financial"]}),
    _table("a2", "A2", "ASSERTION-BASED TEST PROGRAM", "A2 Assertion tests", [
        {"label": "Assertion", "options": ["Existence", "Completeness", "Accuracy", "Valuation / allocation", "Rights and obligations",
                                           "Cut-off", "Classification", "Presentation / disclosure"], "ph": "Select"},
        {"label": "Risk / control objective"}, {"label": "Procedure planned and performed"}, {"label": "Expected evidence"},
        {"label": "Result / exception ref."}], 6, wide=True,
        show_if={"path": ["s1", "audit_type"], "any": ["Financial"]},
        foot="Select relevant assertions: existence, completeness, accuracy, valuation/allocation, rights and obligations, cut-off, "
             "classification, and presentation/disclosure."),
    _table("a3", "A3", "RECONCILIATION / SUBSTANTIVE TEST DETAIL", "A3 Substantive tests", [
        {"label": "Item / transaction ID"}, {"label": "Book value (FRW)", "type": "number"}, {"label": "Independent support / recalculation"},
        {"label": "Difference (FRW)", "type": "number"}, {"label": "Explanation / disposition"}, {"label": "Evidence ref."}], 4, wide=True,
        show_if={"path": ["s1", "audit_type"], "any": ["Financial"]}),
    _table("a4", "A4", "CONTROL TESTING (WHERE APPLICABLE)", "A4 Control testing", [
        {"label": "Control description"}, {"label": "Frequency / owner"}, {"label": "Control evidence inspected"},
        {"label": "Sample tested"}, {"label": "Deviation noted"}, {"label": "Control conclusion"}], 3, wide=True,
        show_if={"path": ["s1", "audit_type"], "any": ["Financial"]}),
    _table("a5", "A5", "MISSTATEMENT SUMMARY", "A5 Misstatements", [
        {"label": "Misstatement ref.", "ref": True}, {"label": "Account / disclosure"},
        {"label": "Known or projected", "options": ["Known", "Projected"], "ph": "Select"}, {"label": "Gross amount (FRW)", "type": "number"},
        {"label": "Adjustment proposed / posted"}, {"label": "Unadjusted balance", "type": "number"}, {"label": "WP ref."}], 3, prefix="M-", wide=True,
        show_if={"path": ["s1", "audit_type"], "any": ["Financial"]},
        foot="Consider whether identified misstatements are factual, judgmental or projected; assess individually and in aggregate against "
             "materiality, including qualitative factors. Document management disposition."),
    _concl("a6", "A6", "FINANCIAL AUDIT CONCLUSION", "A6 Financial conclusion", ["Question", "Assessment / reference"], [
        ("Is the balance / transaction supported by sufficient appropriate evidence?", "Yes / No / N/A, explanation and WP reference"),
        ("Are relevant assertions fairly supported?", "Yes / No / N/A, explanation and WP reference"),
        ("Are identified misstatements corrected or evaluated?", "Yes / No / N/A, explanation and WP reference"),
        ("Does the work indicate a need for expanded procedures or escalation?", "Yes / No / N/A, explanation and WP reference")],
        _CONCL_OPTS, show_if={"path": ["s1", "audit_type"], "any": ["Financial"]}),
    # ---- Part B: compliance audit
    _table("b1", "B1", "COMPLIANCE OBLIGATION REGISTER", "B1 Obligations", [
        {"label": "Obligation / requirement"}, {"label": "Source and exact clause"}, {"label": "Effective date / version"},
        {"label": "Responsible owner"}, {"label": "Evidence of compliance expected"},
        {"label": "Risk rating", "options": ["High", "Medium", "Low"], "tone": True, "ph": "Select"}], 4, wide=True,
        part={"title": "PART B - COMPLIANCE AUDIT TESTING",
              "note": "Complete this part to assess adherence to applicable laws, regulations, contracts, policies, SOPs, delegated authorities and "
                      "internal requirements. Confirm the version and effective date of each criterion."},
        show_if={"path": ["s1", "audit_type"], "any": ["Compliance"]}),
    _table("b2", "B2", "COMPLIANCE TEST PROGRAM", "B2 Compliance tests", [
        {"label": "Requirement / control"}, {"label": "Test objective"}, {"label": "Procedure performed"},
        {"label": "Population / sample"}, {"label": "Evidence examined"},
        {"label": "Compliant? (Y/N/Partial)", "options": ["Y", "N", "Partial"], "tone": True, "ph": "Select"},
        {"label": "Exception ref."}], 5, wide=True, show_if={"path": ["s1", "audit_type"], "any": ["Compliance"]}),
    _table("b3", "B3", "NON-COMPLIANCE / DEVIATION DETAIL", "B3 Deviations", [
        {"label": "Exception ref.", "ref": True}, {"label": "Requirement / clause"}, {"label": "What should happen (criteria)"},
        {"label": "What happened (condition)"}, {"label": "Cause (validated / unconfirmed)"}, {"label": "Extent / frequency"},
        {"label": "Impact / risk"}, {"label": "Evidence ref."}], 3, prefix="EX-", wide=True,
        show_if={"path": ["s1", "audit_type"], "any": ["Compliance"]}),
    _sheet("b4", "B4", "COMPLIANCE IMPACT AND ESCALATION", "B4 Impact and escalation",
           ["Assessment area", "Auditor assessment / evidence reference"], [
               ("Nature and severity of breach", "Enter evidence-based assessment"),
               ("Duration and recurrence", "Enter evidence-based assessment"),
               ("People / locations / transactions affected", "Enter evidence-based assessment"),
               ("Financial, operational, legal or reputational exposure", "Enter evidence-based assessment"),
               ("Notification, escalation or remediation requirement", "Enter evidence-based assessment")],
           show_if={"path": ["s1", "audit_type"], "any": ["Compliance"]}),
    _concl("b5", "B5", "COMPLIANCE AUDIT CONCLUSION", "B5 Compliance conclusion", ["Conclusion question", "Assessment / reference"], [
        ("Is the requirement applicable and correctly interpreted?", "Yes / No / Partial / N/A, explanation and WP reference"),
        ("Was compliance demonstrated for the period and sample tested?", "Yes / No / Partial / N/A, explanation and WP reference"),
        ("Are deviations isolated or systemic, based on evidence?", "Yes / No / Partial / N/A, explanation and WP reference"),
        ("What corrective action or further investigation is required?", "Yes / No / Partial / N/A, explanation and WP reference")],
        ["Yes", "No", "Partial", "N/A"], show_if={"path": ["s1", "audit_type"], "any": ["Compliance"]}),
    {"id": "ck", "no": "", "title": "APPENDIX - COMPLETION AND QUALITY CHECKLIST", "short": "Completion checklist", "type": "checklist",
     "head": ["Completion requirement", "Yes / No / N/A", "Reference / reviewer note"],
     "items": [{"k": f"c{i + 1}", "label": t} for i, t in enumerate([
         "Objective, scope and criteria are clearly documented.",
         "Risk and relevant assertions / obligations are identified.",
         "Population completeness and sample selection are documented.",
         "Procedures performed are sufficiently detailed and reproducible.",
         "Evidence is relevant, reliable, indexed and cross-referenced.",
         "Exceptions are quantified / assessed where practicable and linked to evidence.",
         "Management explanations are corroborated where necessary.",
         "Conclusion is consistent with test results and evidence.",
         "Review notes are cleared or carried forward transparently.",
         "Working paper is signed and dated by preparer and reviewers."])],
     "options": ["Yes", "No", "N/A"]},
]

# ---------------------------------------------------------------------------
# Template registry
# ---------------------------------------------------------------------------
TEMPLATES = {
    "compliance": {
        "id": "compliance", "builtin": True, "name": "Standard Compliance Audit",
        "description": "The standard 12-section compliance audit working paper (DARC template).",
        "orgline": "RMS LTD  |  AUDIT, RISK & COMPLIANCE",
        "title": "STANDARD COMPLIANCE AUDIT WORKING PAPER", "subtitle": "DARC - STANDARD TEMPLATE / AUDIT TOOL",
        "purpose": "Purpose: provide a consistent record of compliance audit planning, criteria, testing, evidence, exceptions, conclusions and "
                   "review. Complete all relevant fields. Mark non-applicable fields N/A. The auditor must verify the applicable legal, regulatory, "
                   "contractual and internal criteria and their effective versions before testing.",
        "footer": "CONFIDENTIAL - CONTROLLED AUDIT DOCUMENT",
        "appendix": {"mode": "naming", "title": "APPENDIX: REFERENCE NAMING STANDARD"},
        "custom_start": 13, "custom_prefix": "", "ref_hint": "CA-PROC-01",
        "sections": SECTIONS,
    },
    "fincomp": {
        "id": "fincomp", "builtin": True, "name": "Financial and Compliance Audit",
        "description": "Combined financial and compliance working paper. Tick the audit type and Part A and/or Part B are added.",
        "orgline": "RMS LTD  |  INTERNAL AUDIT, RISK & COMPLIANCE",
        "confline": "CONFIDENTIAL - INTERNAL AUDIT WORKING PAPER  |  Controlled audit evidence",
        "title": "AUDIT WORKING PAPER", "subtitle": "FINANCIAL AUDIT  |  COMPLIANCE AUDIT",
        "purpose": "Reusable master template. Complete the relevant audit-type section and mark non-applicable fields as N/A. Replace all "
                   "prompts with verified information. Do not include unsupported conclusions.",
        "footer": "CONFIDENTIAL - INTERNAL AUDIT WORKING PAPER  |  Controlled audit evidence",
        "appendix": {"mode": "lines", "title": "REFERENCE CONVENTION (SUGGESTED)", "lines": [
            "Lead working paper: FA-01 (Financial Audit) / CA-01 (Compliance Audit).",
            "Evidence: FA-01-E01, FA-01-E02 / CA-01-E01, CA-01-E02.",
            "Finding: FA-01-F01 / CA-01-F01.",
            "Review note: FA-01-RN01 / CA-01-RN01.",
            "Use the same reference on the evidence file name, working paper and audit finding schedule."]},
        "custom_start": 1, "custom_prefix": "C", "ref_hint": "FA-01",
        "sections": FINCOMP_SECTIONS,
    },
}

# Base of an administrator-created template: a document-control page, the admin's own sections, then sign-off.
_CUSTOM_START = {"id": "s1", "no": "", "title": "DOCUMENT CONTROL", "short": "Document control", "type": "grid", "fields": [
    {"k": "entity", "label": "Entity / auditee", "ph": "Name", "req": True},
    {"k": "department", "label": "Department / location", "ph": "Name"},
    {"k": "engagement_title", "label": "Engagement title", "ph": "Title", "req": True},
    {"k": "process", "label": "Process / activity", "ph": "Process under review"},
    {"k": "audit_period", "label": "Audit period", "type": "daterange", "ph": "From - To"},
    {"k": "wp_ref", "label": "WP reference", "ph": "Reference", "req": True},
    {"k": "prepared_by", "label": "Prepared by", "ph": "Name / title / date"},
    {"k": "reviewed_by", "label": "Reviewed by", "ph": "Name / title / date"},
]}
_CUSTOM_SIGNOFF = {"id": "sg", "no": "", "title": "FORMAL WORKING PAPER SIGN-OFF", "short": "Sign-off", "type": "signoff",
                   "slots": [dict(x) for x in _SLOTS_BLANK], "status_options": [dict(x) for x in _STATUS]}


def template_meta(tpl_id, row=None):
    """Public description of a template (no sections)."""
    t = TEMPLATES.get(tpl_id)
    if t:
        return {k: v for k, v in t.items() if k != "sections"}
    if not row:
        return None
    return {"id": row["id"], "builtin": False, "name": row["name"], "description": row.get("description") or "",
            "orgline": "RMS LTD  |  AUDIT, RISK & COMPLIANCE", "title": row["name"].upper(), "subtitle": "",
            "purpose": "Complete all relevant fields. Mark non-applicable fields N/A.", "footer": "CONFIDENTIAL - CONTROLLED AUDIT DOCUMENT",
            "appendix": None, "custom_start": 1, "custom_prefix": "", "ref_hint": "REF-01", "active": bool(row.get("active", 1))}


def parse_col(line):
    """'Heading', 'Heading | date', or 'Heading | Pass, Fail, N/A' -> {'name', 'type'?, 'options'?}"""
    name, _, spec = str(line).partition("|")
    out = {"name": name.strip()}
    spec = spec.strip()
    if spec.lower() in ("date", "number"):
        out["type"] = spec.lower()
    elif spec:
        opts = [o.strip() for o in spec.split(",") if o.strip()]
        if opts:
            out["options"] = opts[:20]
    return out


def all_sections(template_id="compliance", custom_rows=()):
    """Sections of one template: its own sections, any added by an administrator, then the free 'Additional pages' step."""
    import json
    meta = template_meta(template_id, {"id": template_id, "name": template_id, "description": "", "active": 1})
    t = TEMPLATES.get(template_id)
    head = [dict(s) for s in t["sections"]] if t else [dict(_CUSTOM_START)]
    tail = [] if t else [dict(_CUSTOM_SIGNOFF)]
    extras = []
    for r in custom_rows:
        cols = json.loads(r["cols"]) if isinstance(r["cols"], str) else list(r["cols"])
        parsed = [parse_col(c) for c in cols]
        no = f"{meta['custom_prefix']}{r['no']}"
        base = {"id": r["id"], "no": no, "title": r["title"].upper(), "short": r["title"], "note": r["note"] or "",
                "archived": not r["active"], "custom": True}
        if r["kind"] == "table":
            cc = [{"k": "ref", "label": "Ref.", "w": 8, "ph": f"{no}-01"}]
            for i, p in enumerate(parsed):
                c = {"k": f"c{i + 1}", "label": p["name"], "ph": "", "area": "options" not in p and p.get("type") not in ("date", "number")}
                if p.get("options"):
                    c["options"] = p["options"]
                    c["ph"] = "Select"
                if p.get("type") in ("date", "number"):
                    c["type"] = p["type"]
                cc.append(c)
            base.update({"type": "table", "prefix": f"{no}-", "seed": 2, "cols": cc})
        else:
            base.update({"type": "sheet", "head": ["Item", "Response"],
                         "fields": [{"k": f"f{i + 1}", "label": p["name"], "ph": ""} for i, p in enumerate(parsed)]})
        extras.append(base)
    return head + extras + tail + [dict(EXTRA_SECTION)]


def section_visible(sec, data):
    """Conditional sections (show_if) are shown only when the audit type asks for them."""
    cond = sec.get("show_if")
    if not cond:
        return True
    node = data
    for p in cond["path"]:
        node = node.get(p) if isinstance(node, dict) else None
    vals = node if isinstance(node, list) else ([node] if node else [])
    return any(v in vals for v in cond["any"])


def signoff_section(sections):
    return next((s for s in sections if s["type"] == "signoff"), None)


def review_status_of(data):
    for v in (data or {}).values():
        if isinstance(v, dict) and "review_status" in v:
            return v["review_status"]
    return ""


SECTION_BY_ID = {s["id"]: s for s in SECTIONS}
SLOTS = [s["k"] for s in SECTIONS[10]["slots"]]
SLOT_LABEL = {s["k"]: s["label"] for s in SECTIONS[10]["slots"]}

MAX_TEXT = 20000
MAX_ROWS = 300
MAX_PAGES = 50
MAX_COLS = 10


def _s(v, limit=MAX_TEXT):
    return v.strip()[:limit] if isinstance(v, str) else ""


# ---------------------------------------------------------------------------
# Normalise whatever the browser sends into exactly the shape the schema expects
# ---------------------------------------------------------------------------
def normalize(data, sections=None):
    sections = sections or all_sections("compliance")
    if not isinstance(data, dict):
        raise ValueError("Form data must be an object.")
    out = {}
    meta = data.get("_meta") if isinstance(data.get("_meta"), dict) else {}
    out["_meta"] = {"form_date": _s(meta.get("form_date"), 10)}
    for sec in sections:
        sid, t = sec["id"], sec["type"]
        src = data.get(sid)
        if t in ("grid", "sheet"):
            src = src if isinstance(src, dict) else {}
            d = {}
            for f in sec["fields"]:
                v = src.get(f["k"])
                if f.get("type") == "daterange":
                    v = v if isinstance(v, dict) else {}
                    d[f["k"]] = {"from": _s(v.get("from"), 10), "to": _s(v.get("to"), 10)}
                elif f.get("type") == "checks":
                    picked = v if isinstance(v, list) else []
                    d[f["k"]] = [o for o in f["options"] if o in picked]
                else:
                    d[f["k"]] = _s(v, 500 if t == "grid" else MAX_TEXT)
                    if f["k"] == "wp_ref":
                        d[f["k"]] = d[f["k"]].upper().replace(" ", "")
            out[sid] = d
        elif t in ("table", "findings"):
            rows = src if isinstance(src, list) else []
            cols = sec["cols"] if t == "table" else sec["fields"]
            clean, seen = [], set()
            for r in rows[:MAX_ROWS]:
                if not isinstance(r, dict):
                    continue
                rid = _s(r.get("_id"), 40) or None
                if not rid or rid in seen:
                    raise ValueError("Every row needs a unique id.")
                seen.add(rid)
                row = {"_id": rid}
                for c in cols:
                    row[c["k"]] = _s(r.get(c["k"]))
                    if c.get("with_text"):
                        row[c["k"] + "_text"] = _s(r.get(c["k"] + "_text"))
                clean.append(row)
            out[sid] = clean
        elif t == "conclusion":
            src = src if isinstance(src, dict) else {}
            d = {}
            for it in sec["items"]:
                v = src.get(it["k"])
                v = v if isinstance(v, dict) else {}
                d[it["k"]] = {"answer": _s(v.get("answer"), 100), "text": _s(v.get("text"))}
            out[sid] = d
        elif t == "signoff":
            src = src if isinstance(src, dict) else {}
            d = {}
            for sl in sec["slots"]:
                v = src.get(sl["k"])
                v = v if isinstance(v, dict) else {}
                d[sl["k"]] = {"name": _s(v.get("name"), 200), "designation": _s(v.get("designation"), 200)}
            rs = _s(src.get("review_status"), 40)
            d["review_status"] = rs if rs in {o["v"] for o in sec["status_options"]} else ""
            out[sid] = d
        elif t == "checklist":
            src = src if isinstance(src, dict) else {}
            d = {}
            for it in sec["items"]:
                v = src.get(it["k"])
                v = v if isinstance(v, dict) else {}
                ans = _s(v.get("answer"), 10)
                d[it["k"]] = {"answer": ans if ans in sec["options"] else "", "note": _s(v.get("note"))}
            out[sid] = d
        elif t == "extra":
            pages = src if isinstance(src, list) else []
            clean, seen = [], set()
            for pg in pages[:MAX_PAGES]:
                if not isinstance(pg, dict):
                    continue
                pid = _s(pg.get("_id"), 40)
                if not pid or pid in seen:
                    raise ValueError("Every page needs a unique id.")
                seen.add(pid)
                cols, cids = [], set()
                for c in (pg.get("cols") if isinstance(pg.get("cols"), list) else [])[:MAX_COLS]:
                    if not isinstance(c, dict):
                        continue
                    cid = _s(c.get("_id"), 40)
                    if not cid or cid in cids:
                        raise ValueError("Every column needs a unique id.")
                    cids.add(cid)
                    cols.append({"_id": cid, "name": _s(c.get("name"), 80)})
                rows, rids = [], set()
                for r in (pg.get("rows") if isinstance(pg.get("rows"), list) else [])[:MAX_ROWS]:
                    if not isinstance(r, dict):
                        continue
                    rid = _s(r.get("_id"), 40)
                    if not rid or rid in rids:
                        raise ValueError("Every row needs a unique id.")
                    rids.add(rid)
                    cells = r.get("cells") if isinstance(r.get("cells"), dict) else {}
                    rows.append({"_id": rid, "cells": {cid: _s(cells.get(cid)) for cid in cids}})
                clean.append({"_id": pid, "title": _s(pg.get("title"), 200), "text": _s(pg.get("text")), "cols": cols, "rows": rows})
            out[sid] = clean
    return out


# ---------------------------------------------------------------------------
# Field-level diff used for the edit trail
# ---------------------------------------------------------------------------
def _show(v):
    if isinstance(v, list):
        return ", ".join(str(x) for x in v)
    if isinstance(v, dict) and ("from" in v or "to" in v):
        a, b = v.get("from", ""), v.get("to", "")
        return f"{a} - {b}" if (a and b) else (a or b)
    return v if isinstance(v, str) else ""


def _clip(v, n=1500):
    v = _show(v)
    return v if len(v) <= n else v[:n] + "..."


def _row_name(sec, row, idx):
    if sec["type"] == "table":
        return row.get("ref") or f"row {idx + 1}"
    return (row.get("title") or "").strip()[:60] or f"Finding {idx + 1}"


def diff(old, new, sections=None):
    """List of {section, label, kind, old, new} describing every change between two normalised data dicts."""
    sections = sections or all_sections("compliance")
    out = []
    old, new = old or {}, new or {}

    def add(sec, label, kind, a="", b=""):
        out.append({"section": (f"{sec['no']}. " if sec["no"] else "") + sec["short"], "label": label, "kind": kind, "old": _clip(a), "new": _clip(b)})

    a, b = (old.get("_meta") or {}).get("form_date", ""), (new.get("_meta") or {}).get("form_date", "")
    if a != b:
        out.append({"section": "Form", "label": "Form date", "kind": "changed", "old": a, "new": b})

    for sec in sections:
        sid, t = sec["id"], sec["type"]
        o, n = old.get(sid), new.get(sid)
        if t == "extra":
            o, n = o or [], n or []
            om = {p["_id"]: p for p in o}
            nm = {p["_id"]: p for p in n}
            lab = lambda p, i: (p.get("title") or "").strip()[:50] or f"Page {i + 1}"
            for i, p in enumerate(n):
                if p["_id"] not in om:
                    add(sec, f"{lab(p, i)} added", "added", "", p.get("title", ""))
                    continue
                q = om[p["_id"]]
                if q.get("title", "") != p.get("title", ""):
                    add(sec, f"{lab(p, i)} > Title", "changed", q.get("title", ""), p.get("title", ""))
                if q.get("text", "") != p.get("text", ""):
                    add(sec, f"{lab(p, i)} > Notes", "changed", q.get("text", ""), p.get("text", ""))
                oc, nc = [c["name"] for c in q.get("cols", [])], [c["name"] for c in p.get("cols", [])]
                if oc != nc:
                    add(sec, f"{lab(p, i)} > Table columns", "changed", " | ".join(oc), " | ".join(nc))
                cn = {c["_id"]: c["name"] for c in p.get("cols", [])}
                orow = {r["_id"]: r for r in q.get("rows", [])}
                nrow = {r["_id"]: r for r in p.get("rows", [])}
                flat = lambda r, cols: " | ".join((r["cells"].get(c["_id"], "") or "") for c in cols)
                for ri, r in enumerate(p.get("rows", [])):
                    if r["_id"] not in orow:
                        add(sec, f"{lab(p, i)} > row {ri + 1} added", "added", "", flat(r, p.get("cols", [])))
                    else:
                        for c in p.get("cols", []):
                            a_ = (orow[r["_id"]]["cells"].get(c["_id"], "") or "")
                            b_ = (r["cells"].get(c["_id"], "") or "")
                            if a_ != b_:
                                add(sec, f"{lab(p, i)} > row {ri + 1} > {cn.get(c['_id'], '')}", "changed", a_, b_)
                for ri, r in enumerate(q.get("rows", [])):
                    if r["_id"] not in nrow:
                        add(sec, f"{lab(p, i)} > row {ri + 1} removed", "removed", flat(r, q.get("cols", [])), "")
            for i, p in enumerate(o):
                if p["_id"] not in nm:
                    add(sec, f"{lab(p, i)} removed", "removed", p.get("title", ""), "")
        elif t in ("table", "findings"):
            o, n = o or [], n or []
            cols = sec["cols"] if t == "table" else sec["fields"]
            om = {r["_id"]: (i, r) for i, r in enumerate(o)}
            nm = {r["_id"]: (i, r) for i, r in enumerate(n)}
            for rid, (i, r) in nm.items():
                if rid not in om:
                    add(sec, f"{_row_name(sec, r, i)} added", "added", "", " | ".join(_show(r.get(c["k"], "")) for c in cols if r.get(c["k"])))
                    continue
                _, orow = om[rid]
                for c in cols:
                    keys = [c["k"]] + ([c["k"] + "_text"] if c.get("with_text") else [])
                    for k in keys:
                        if orow.get(k, "") != r.get(k, ""):
                            lab = c["label"] + (" (explanation)" if k.endswith("_text") else "")
                            add(sec, f"{_row_name(sec, r, i)} > {lab}", "changed", orow.get(k, ""), r.get(k, ""))
            for rid, (i, r) in om.items():
                if rid not in nm:
                    add(sec, f"{_row_name(sec, r, i)} removed", "removed", " | ".join(_show(r.get(c["k"], "")) for c in cols if r.get(c["k"])), "")
        elif t in ("grid", "sheet"):
            o, n = o or {}, n or {}
            for f in sec["fields"]:
                a, b = _show(o.get(f["k"], "")), _show(n.get(f["k"], ""))
                if a != b:
                    add(sec, f["label"], "changed", a, b)
        elif t == "conclusion":
            o, n = o or {}, n or {}
            for it in sec["items"]:
                for part, nm_ in (("answer", "answer"), ("text", "explanation")):
                    a, b = (o.get(it["k"]) or {}).get(part, ""), (n.get(it["k"]) or {}).get(part, "")
                    if a != b:
                        add(sec, f"{it['label']} ({nm_})", "changed", a, b)
        elif t == "signoff":
            o, n = o or {}, n or {}
            for sl in sec["slots"]:
                for part in ("name", "designation"):
                    a, b = (o.get(sl["k"]) or {}).get(part, ""), (n.get(sl["k"]) or {}).get(part, "")
                    if a != b:
                        add(sec, f"{sl['label']} > {part.capitalize()}", "changed", a, b)
            if o.get("review_status", "") != n.get("review_status", ""):
                lab = {x["v"]: x["label"] for x in sec["status_options"]}
                add(sec, "Review status", "changed", lab.get(o.get("review_status", ""), ""), lab.get(n.get("review_status", ""), ""))
        elif t == "checklist":
            o, n = o or {}, n or {}
            for it in sec["items"]:
                for part, nm_ in (("answer", "answer"), ("note", "reviewer note")):
                    a, b = (o.get(it["k"]) or {}).get(part, ""), (n.get(it["k"]) or {}).get(part, "")
                    if a != b:
                        add(sec, f"{it['label']} ({nm_})", "changed", a, b)
    return out
