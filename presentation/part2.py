"""Slides 14-20: Part 3 evidence, incident workflow, limits and conclusion."""
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches

from deck_lib import (AMBER, CARD, GREY, GRID, MONO, NAVY, RGB_LIGHT, RGB_MID,
                      RGB_RED, TEAL, WHITE, bullets, chart, header, label, notes,
                      rect, stat, table, text)

M3 = "Member 3"


def slide_replay(prs, n):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    header(s, "PART 3  \u00b7  EVALUATION", "A temporal replay, not a field validation",
           M3, n)
    for i, (v, c) in enumerate([("248", "Chennai airport\nobservations replayed"),
                                ("224", "scored after the\n24-reading warm-up"),
                                ("69", "warnings flagged\nnone critical"),
                                ("0", "verified sensor\nfault labels")]):
        stat(s, 0.65 + i * 3.02, 1.70, 2.90, 1.25, v, c,
             color=RGB_RED if i == 3 else TEAL)
    bullets(s, 0.65, 3.30, 5.45, 2.9, [
        ("Isolation:: each replay runs in a temporary backend with background collection and email disabled.", 0),
        ("Earlier readings only:: 24 prior observations are required, with a 96-reading window refitted every 24.", 0),
        ("The headline:: 69 of 224 scored readings were flagged, a 30.8% flag rate.", 0),
        ("The caveat:: no labels, so precision, recall and false-positive rate stay undefined.", 0),
    ], size=12.5, gap=10)
    text(s, 6.55, 3.30, 6.13, 0.28,
         "FLAGS BY UTC OBSERVATION HOUR  \u00b7  28 SCORED PER HOUR",
         size=9.5, bold=True, color=TEAL)
    chart(s, 6.45, 3.55, 6.25, 2.75,
          ["00", "03", "06", "09", "12", "15", "18", "21"],
          [2, 7, 24, 23, 6, 7, 0, 0], XL_CHART_TYPE.COLUMN_CLUSTERED,
          fmt="0", color=TEAL, vmax=28, step=7, size=10)
    text(s, 0.65, 6.30, 12.03, 0.5,
         "Six of the eight hours are ordinary; two morning hours carry 47 of the 69 flags. "
         "Unlabelled data cannot say whether that is weather, reporting cadence or a sensor.",
         size=11.5, color=GREY, align=PP_ALIGN.CENTER, spacing=1.05)
    notes(s, "Say the first sentence slowly: this is a replay, not a deployment. "
             "Point at 248 and 224 and explain the warm-up honestly. Then use the "
             "chart: the flags are not spread evenly, which is exactly the kind of "
             "finding that needs a labelled follow-up rather than a threshold tweak.")


def slide_disagreement(prs, n):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    header(s, "PART 3  \u00b7  DISAGREEMENT", "Equal flag totals, different decisions",
           M3, n)
    for i, (v, c, color) in enumerate([("26", "flagged by\nboth methods", TEAL),
                                       ("38", "flagged only by\nthe current method", NAVY),
                                       ("38", "flagged only by\nthe candidate", AMBER)]):
        stat(s, 0.65 + i * 4.06, 1.70, 3.90, 1.45, v, c, color=color)
    text(s, 0.65, 3.34, 12.03, 0.28,
         "102 FLAGS ACROSS THE 192 MATCHED READINGS", size=9.5, bold=True, color=TEAL)
    seg = [("Both  26", 3.07, TEAL), ("Current only  38", 4.48, NAVY),
           ("Candidate only  38", 4.48, AMBER)]
    x = 0.65
    for name, w, color in seg:
        box = rect(s, x, 3.62, w, 0.58, color, radius=None,
                   kind=MSO_SHAPE.RECTANGLE)
        label(box, name, size=11.5, bold=True, color=WHITE)
        x += w
    bullets(s, 0.65, 4.50, 12.03, 1.75, [
        ("Fitted once:: the candidate threshold was chosen on the January Chennai sample to match 64 of 192 flags.", 0),
        ("Same total, different rows:: 38 readings are flagged by one method only, in each direction. Equal counts are not equal decisions.", 0),
        ("Different scales:: 1.988 robust deviations for the candidate against 0.32 for the current warning threshold.", 0),
    ], size=12.5, gap=9)
    text(s, 0.65, 6.35, 12.03, 0.4,
         "A matched flag rate on unlabelled data cannot establish equal sensitivity or a false-positive rate.",
         size=11.5, italic=True, color=NAVY, align=PP_ALIGN.CENTER)
    notes(s, "This is the slide that stops the obvious objection: the two methods "
             "flag the same number of readings, so they must agree. They do not. "
             "Thirty-eight rows go each way. Spend your time on the last line: "
             "matching a count is not matching behaviour.")


def slide_heldout(prs, n):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    header(s, "PART 3  \u00b7  HELD-OUT REPLAYS",
           "The gap moves with the station, not with the threshold", M3, n)
    rows = [
        ["Station and month", "Matched", "Current", "Candidate"],
        ["Chennai, Feb 2024", "174", "56 (32.2%)", "48 (27.6%)"],
        ["Chennai, Jul 2024", "182", "54 (29.7%)", "62 (34.1%)"],
        ["Singapore, Jan 2024", "576", "183 (31.8%)", "160 (27.8%)"],
        ["Singapore, Jul 2024", "563", "167 (29.7%)", "118 (21.0%)"],
        ["Dubai, Jan 2024", "192", "67 (34.9%)", "81 (42.2%)"],
        ["Dubai, Jul 2024", "181", "49 (27.1%)", "74 (40.9%)"],
        ["London, Jan 2024", "573", "311 (54.3%)", "192 (33.5%)"],
        ["London, Jul 2024", "525", "236 (45.0%)", "209 (39.8%)"],
    ]
    table(s, 0.65, 1.72, 7.55, rows, [2.55, 1.30, 1.85, 1.85], size=10.5,
          row_h=0.42, align_right=(1, 2, 3), bold_first=True)
    bullets(s, 8.55, 1.75, 4.15, 4.3, [
        ("Fixed threshold:: the candidate was not retuned for any held-out station-month.", 0),
        ("Direction flips:: it flags more in Dubai but fewer in Singapore and London.", 0),
        ("No verdict:: without labels a lower rate is neither an improvement nor an error.", 0),
        ("Season matters:: January and July sample different weather and reporting cadence.", 0),
    ], size=12, gap=9)
    text(s, 0.65, 5.85, 12.03, 0.9,
         "London January is the widest gap: 54.3% against 33.5%. A detector that flags half of one station's readings is not prioritising work; it is describing the station.",
         size=11.5, color=GREY, align=PP_ALIGN.CENTER, spacing=1.1)
    notes(s, "Do not read the table. Point at Dubai and Singapore and say the direction "
             "reverses, then use London as the warning: a high flag rate is a workload "
             "problem even when every flag is defensible. This motivates the incident "
             "workflow, which is about handling volume, not about being right.")


def slide_perturbations(prs, n):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    header(s, "PART 3  \u00b7  CONTROLLED CHANGES",
           "Small changes are mostly invisible to both detectors", M3, n)
    rows = [
        ["Single-reading change", "Current", "Candidate"],
        ["Temperature +1 \u00b0C", "0 of 2", "0 of 3"],
        ["Temperature \u22121 \u00b0C", "0 of 2", "0 of 3"],
        ["Temperature +2 \u00b0C", "0 of 2", "2 of 3"],
        ["Temperature \u22122 \u00b0C", "0 of 2", "1 of 3"],
        ["Humidity +5 pp", "0 of 2", "0 of 3"],
        ["Humidity \u22125 pp", "0 of 2", "2 of 3"],
        ["Pressure +2 hPa", "0 of 2", "1 of 3"],
        ["Pressure \u22122 hPa", "1 of 2", "2 of 3"],
    ]
    table(s, 0.65, 1.72, 5.85, rows, [2.75, 1.45, 1.65], size=10.5,
          row_h=0.40, align_right=(1, 2), bold_first=True)
    text(s, 0.65, 5.42, 5.85, 0.3,
         "New flags / eligible cases, Chennai February", size=9.5, italic=True,
         color=GREY)
    bullets(s, 6.85, 1.75, 5.83, 3.6, [
        ("24-hour ramps:: a +10 pp humidity ramp produced a new current flag at 12 h in Chennai; Dubai pressure at 3 h; Singapore pressure at 24 h against 14 h for the candidate.", 0),
        ("Eligibility:: the denominator excludes timestamps the method already flagged, so a new flag is a change in decision.", 0),
        ("Not recall:: a new flag after injection is not proof a real fault would be caught, and a dash is not proof of a miss.", 0),
    ], size=12, gap=9)
    text(s, 6.85, 5.35, 5.83, 0.8,
         "Synthetic, non-random, one station, three selected times: this shows the evaluation path works, not how well the detector performs.",
         size=11.5, italic=True, color=NAVY, spacing=1.05)
    notes(s, "Read one row, not the table: a 1 degree change is invisible to both, "
             "and a 2 degree change splits them. Then say plainly that this is a "
             "demonstration of the measurement path. The honest framing earns more "
             "credit than a claim of recall.")


def slide_incidents(prs, n):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    header(s, "PART 3  \u00b7  INCIDENT WORKFLOW", "A flag becomes an incident with an owner",
           M3, n)
    steps = [
        ("Detected", "Repeated flags on one station and source update a single active incident."),
        ("Acknowledged", "An operator confirms the item is seen, which cancels a pending escalation."),
        ("Investigate and assign", "Starting an investigation self-assigns; the team selector reassigns."),
        ("Resolved", "An outcome and optional note close it. Fault, weather and false alarm need a note."),
    ]
    for i, (title, body) in enumerate(steps):
        x = 0.65 + i * 3.02
        rect(s, x, 1.85, 2.62, 1.95, CARD, radius=0.05)
        rect(s, x, 1.85, 2.62, 0.06, TEAL if i % 2 == 0 else AMBER,
             radius=None, kind=MSO_SHAPE.RECTANGLE)
        text(s, x + 0.22, 2.02, 2.2, 0.28, f"STEP {i + 1}", size=9.5, bold=True,
             color=TEAL)
        text(s, x + 0.22, 2.32, 2.2, 0.6, title, size=14, bold=True, color=NAVY,
             spacing=1.0)
        text(s, x + 0.22, 2.98, 2.2, 0.75, body, size=10, color=GREY, spacing=1.05)
        if i < 3:
            arrow = s.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW, Inches(x + 2.68),
                                       Inches(2.55), Inches(0.28), Inches(0.36))
            arrow.fill.solid()
            arrow.fill.fore_color.rgb = GRID
            arrow.line.fill.background()
            arrow.shadow.inherit = False
    cards = [
        ("NOTIFICATION OUTBOX",
         "Email is queued, not sent inline: severity threshold, retry with delay, and one escalation if the incident is still open and unacknowledged. Acknowledgement cancels pending jobs."),
        ("RECORDED HISTORY",
         "Detection and user actions are logged with actor and time. Assignments survive deactivation, and Analytics filters and exports incidents with assignee and outcome."),
    ]
    for i, (title, body) in enumerate(cards):
        x = 0.65 + i * 6.13
        rect(s, x, 4.15, 5.90, 1.95, NAVY if i == 0 else CARD, radius=0.05)
        text(s, x + 0.3, 4.34, 5.3, 0.28, title, size=9.5, bold=True,
             color=TEAL)
        text(s, x + 0.3, 4.66, 5.3, 1.3, body, size=11.5,
             color=RGB_LIGHT if i == 0 else GREY, spacing=1.1)
    text(s, 0.65, 6.35, 12.03, 0.45,
         "An incident is a question for a person, not a diagnosis. Outcomes are operator reports, not independent verification by SkyGuard.",
         size=11.5, italic=True, color=NAVY, align=PP_ALIGN.CENTER)
    notes(s, "Walk the four steps with your hand. The design point is that the "
             "system never pretends to resolve a fault: it hands a ranked, "
             "explained item to a named person and records what they decided. "
             "Mention that a restart signs everyone out, which is a real "
             "operational limitation.")


def slide_limits(prs, n):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    header(s, "PART 3  \u00b7  LIMITS", "What this evidence cannot support", M3, n)
    rect(s, 0.65, 1.72, 5.90, 4.35, CARD, radius=0.05)
    text(s, 0.95, 1.94, 5.3, 0.3, "KNOWN LIMITS", size=10, bold=True, color=RGB_RED)
    bullets(s, 0.95, 2.30, 5.35, 3.55, [
        ("No fault labels:: every flag rate is a count of flags, never accuracy.", 0),
        ("Derived humidity:: NOAA humidity comes from temperature and dew point, so it is not an independent sensor.", 0),
        ("Replay, not deployment:: a temporal replay cannot show how the detector behaves in the field.", 0),
        ("Synthetic tests:: perturbations are small, non-random and chosen by us.", 0),
        ("Prototype operations:: in-memory sessions, one scheduler per database, no MFA or key rotation.", 0),
    ], size=12, gap=8)
    rect(s, 6.78, 1.72, 5.90, 4.35, NAVY, radius=0.05)
    text(s, 7.08, 1.94, 5.3, 0.3, "WHAT WOULD CHANGE THE VERDICT", size=10,
         bold=True, color=TEAL)
    bullets(s, 7.08, 2.30, 5.35, 3.55, [
        ("Verified labels:: sensor-fault records matched to compatible readings.", 0),
        ("Independent periods:: station-months chosen before the thresholds are fitted.", 0),
        ("A time-of-day baseline:: validated on held-out data, not just compared descriptively.", 0),
        ("Field devices:: real telemetry with known maintenance events.", 0),
        ("An agreed false-positive budget:: how many reviews an operator can absorb.", 0),
    ], size=12, gap=8, color=WHITE)
    text(s, 0.65, 6.28, 12.03, 0.55,
         "The honest position: deployable as a triage aid, not yet validated as a fault detector.",
         size=13, bold=True, color=NAVY, align=PP_ALIGN.CENTER)
    notes(s, "Do not apologise for this slide, present it as the result. A project "
             "that can name the experiment it still needs is stronger than one that "
             "claims accuracy it cannot measure. The left column is what we know we "
             "cannot do; the right is the shortest path to changing that.")


def slide_conclusion(prs, n):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    rect(s, 0, 0, 13.333, 7.5, NAVY, radius=None, kind=MSO_SHAPE.RECTANGLE)
    rect(s, 0, 0, 0.14, 7.5, TEAL, radius=None, kind=MSO_SHAPE.RECTANGLE)
    text(s, 0.95, 0.72, 8.0, 0.3, "CONCLUSION", size=11.5, bold=True, color=TEAL)
    text(s, 0.95, 1.15, 11.4, 1.2, "The contribution is the discipline,\nnot the score",
         size=32, bold=True, color=WHITE, spacing=1.05)
    items = [
        ("01", "Provenance is enforced", "Every reading carries its source into storage, the API and the interface, and a rejected reading gets a named reason."),
        ("02", "Detection is explainable", "A robust baseline, a seeded forest and a network check produce three states, never a fake probability."),
        ("03", "Limits are stated plainly", "Flag rates are called flag rates, undefined metrics stay null, and the next experiment is named."),
    ]
    for i, (num, title, body) in enumerate(items):
        y = 2.62 + i * 1.12
        text(s, 0.95, y, 0.62, 0.4, num, size=15, bold=True, color=TEAL, font=MONO)
        text(s, 1.72, y - 0.02, 3.3, 0.4, title, size=15.5, bold=True, color=WHITE)
        text(s, 5.15, y, 7.3, 0.8, body, size=12, color=RGB_LIGHT, spacing=1.1)
    rect(s, 0.95, 6.02, 11.43, 0.012, RGB_MID, radius=None,
         kind=MSO_SHAPE.RECTANGLE)
    text(s, 0.95, 6.22, 7.4, 0.35,
         "Thank you  \u00b7  questions welcome, especially about the labels we do not have.",
         size=12.5, color=WHITE)
    text(s, 8.45, 6.22, 3.93, 0.35, "SkyGuard AI  \u00b7  November 2026", size=10.5,
         color=RGB_LIGHT, align=PP_ALIGN.RIGHT)
    notes(s, "Close on the three contributions in one breath each, then invite the "
             "question you most want: what would you need to call this validated? "
             "It lets you finish on the honest answer rather than on a claim.")
