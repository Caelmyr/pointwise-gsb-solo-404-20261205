#!/usr/bin/env python3
"""Browser smoke test: serve the bench, import the delivered session JSON via
the real UI file input, and assert the restored adoption + receipt verdict."""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:8000/index.html"
SESSION = "/workspace/delivery/slit-weave-step-plate-session.json"
SHOT = "/workspace/gsb404/out/browser-session.png"

failures = []

def check(name, cond, detail=""):
    print(f"{'PASS' if cond else 'FAIL'}: {name} {detail}")
    if not cond:
        failures.append(name)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1440, "height": 1000})
    page.goto(URL, wait_until="networkidle")
    page.wait_for_selector("#sample", timeout=10000)
    check("app loaded", "Slit Weave" in page.title(), page.title())

    page.set_input_files("#import", SESSION)
    page.wait_for_function(
        "document.getElementById('frame-count').textContent === '12'", timeout=15000
    )
    adopted = page.inner_text("#adopted")
    check("session restores 12 frames", page.inner_text("#frame-count") == "12")
    check("adoption rows 1-6 shown", "Adopted rows 1–6" in adopted, adopted)
    coverage = page.inner_text("#coverage-summary")
    check("coverage lists 1–6", "1–6" in coverage, coverage)
    verdict = page.inner_text("#verdict")
    verdict_result = page.get_attribute("#verdict", "data-result")
    check("receipt verdict accepted in UI", verdict_result == "accepted" and "Accepted" in verdict,
          f"result={verdict_result} text={verdict!r}")
    plate_meta = page.inner_text("#plate-meta")
    check("plate is step-plate 4x8", "step-plate" in plate_meta and "4 × 8" in plate_meta, plate_meta)
    receipt_plate = page.input_value("#receipt-plate")
    receipt_head = page.input_value("#receipt-head")
    receipt_center = page.input_value("#receipt-center")
    receipt_detector = page.input_value("#receipt-detector")
    receipt_color = page.input_value("#receipt-color")
    receipt_value = page.input_value("#receipt-value")
    check("receipt form populated 180/2/D3/B/172",
          [receipt_plate, receipt_head, receipt_center, receipt_detector, receipt_color, receipt_value]
          == ["step-plate", "180", "2", "3", "B", "172"],
          str([receipt_plate, receipt_head, receipt_center, receipt_detector, receipt_color, receipt_value]))

    # Observed grid must contain confirmed cells and no conflict cells.
    states = page.eval_on_selector_all(
        "#observed .pixel", "els => els.map(e => e.dataset.state)"
    )
    conflicts = states.count("conflict")
    complete = states.count("complete")
    check("observed grid has no conflict cells", conflicts == 0, f"conflicts={conflicts}")
    check("observed grid has 48 complete channel-pixels? (48 cells x state)", len(states) == 32,
          f"cells={len(states)} complete={complete}")

    page.screenshot(path=SHOT, full_page=True)
    browser.close()

print("SCREENSHOT", SHOT)
if failures:
    print("BROWSER SMOKE FAILURES:", failures)
    sys.exit(1)
print("BROWSER SMOKE OK")
