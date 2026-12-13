"""Build the SkyGuard AI presentation.

Run from anywhere:  python presentation/build_deck.py
Output:             presentation/SkyGuard_AI_Presentation.pptx
"""
import sys
from pathlib import Path

from pptx import Presentation
from pptx.util import Inches

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from deck_lib import SH, SW  # noqa: E402
import part1  # noqa: E402
import part2  # noqa: E402

OUT = HERE / "SkyGuard_AI_Presentation.pptx"


def build():
    prs = Presentation()
    prs.slide_width = Inches(SW)
    prs.slide_height = Inches(SH)

    part1.slide_title(prs)
    part1.slide_agenda(prs, 2)
    part1.slide_problem(prs, 3)
    part1.slide_requirements(prs, 4)
    part1.slide_architecture(prs, 5)
    part1.slide_ingestion(prs, 6)
    part1.slide_storage(prs, 7)
    part1.slide_access(prs, 8)
    part1.slide_detection_overview(prs, 9)
    part1.slide_features(prs, 10)
    part1.slide_baseline(prs, 11)
    part1.slide_forest(prs, 12)
    part1.slide_fusion(prs, 13)
    part2.slide_replay(prs, 14)
    part2.slide_disagreement(prs, 15)
    part2.slide_heldout(prs, 16)
    part2.slide_perturbations(prs, 17)
    part2.slide_incidents(prs, 18)
    part2.slide_limits(prs, 19)
    part2.slide_conclusion(prs, 20)

    core = prs.core_properties
    core.title = ("SkyGuard AI \u2014 Source-Aware Anomaly Triage for "
                  "Automatic Weather Station Networks")
    core.author = "SkyGuard AI project team"
    core.subject = "Undergraduate project presentation"
    core.keywords = "anomaly detection, weather stations, Isolation Forest, triage"

    prs.save(OUT)
    return prs


if __name__ == "__main__":
    presentation = build()
    print(f"wrote {OUT}")
    print(f"slides: {len(presentation.slides)}")
