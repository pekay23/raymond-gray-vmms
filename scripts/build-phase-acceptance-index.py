#!/usr/bin/env python3
"""Build the P01 routing index from the authoritative requirement and task trackers."""
import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "docs/verification/phase-acceptance-index.json"
TERMINAL = {"verified", "not-applicable"}

# These routes are planning assignments. Acceptance and status remain in the trackers.
MODULE_PHASE = {
    "CORE": "P02", "M01": "P05", "M02": "P04", "M03": "P08",
    "M04": "P08", "M05": "P05", "M06": "P08", "M07": "P09",
    "M08": "P03", "M09": "P05", "M10": "P09", "SECURITY": "P03",
    "OPERATIONS": "P08", "PLATFORMS": "P04", "DELIVERY": "P13",
    "CONFIG": "P06", "FINANCE": "P09", "CUSTOMER": "P04", "WORKSHOP": "P08",
}
TASK_PHASE = {
    "0-discovery": "P01", "1-foundation": "P02", "2-core-workflow": "P08",
    "3-safety-qa": "P08", "4-commercial": "P09", "4-parts-finance": "P08",
    "5-governance": "P05", "6-historical-import": "P07",
    "6-launch": "P13", "7-platforms": "P04",
}
# Specific subjects take precedence over the older tracker phase labels.
SUBJECTS = [
    (r"payroll|remuneration|payslip|salary", "P11"),
    (r"\bev\b.*assessment|assessment.*insurer|insurer", "P12"),
    (r"\bhr\b|employee|leave entitlement|attendance correction", "P10"),
    (r"platform.booking|vehicle.services.booking|legacy.vehicle|greenfield|historical import", "P07"),
    (r"pricing|tariff|rate card|commercial settings", "P06"),
    (r"oidc|shared.auth|identity|staff.account|role.placement|onboarding", "P03"),
    (r"migration|postgres|database foundation", "P02"),
    (r"evidence storage|malware|scanner|procedure version", "P05"),
    (r"invoice|billing|refund|ledger|financial|finance|handover|payment", "P09"),
    (r"service.history|intake|sidebar|responsive|portal layout|vin scan", "P04"),
    (r"partner|workshop|work.order|inspection|technician|dispatch", "P08"),
]

def subject_phase(item):
    text = item["title"].lower()
    for pattern, phase in SUBJECTS:
        if re.search(pattern, text):
            return phase
    return None

def build():
    requirements = json.loads((ROOT / "docs/requirements/requirements.json").read_text())["requirements"]
    tasks = json.loads((ROOT / "docs/delivery/tasks.json").read_text())["tasks"]
    by_id = {task["id"]: task for task in tasks}
    assert len(by_id) == len(tasks)
    req_ids = {req["id"] for req in requirements}
    assert len(req_ids) == len(requirements)
    for task in tasks:
        assert set(task.get("requirementIds", [])) <= req_ids, task["id"]
    req_phase = {}
    for req in requirements:
        req_phase[req["id"]] = subject_phase(req) or MODULE_PHASE[req["module"]]
    task_phase = {}
    for task in tasks:
        linked = task.get("requirementIds", [])
        phase = subject_phase(task)
        if task["id"].startswith(("HOST-", "CHECK-MANAGED-", "BUILD-MANAGED-API-002")):
            phase = "P01" if not any(s in task["id"] for s in ("EVIDENCE", "JOBS", "AUTH", "IDP")) else phase
        if not phase and linked and len({req_phase[r] for r in linked}) == 1:
            phase = req_phase[linked[0]]
        task_phase[task["id"]] = task.get("deliveryPhase") or phase or TASK_PHASE[task["phase"]]
    rows = []
    for req in requirements:
        if req["status"] in TERMINAL:
            continue
        linked = [t for t in tasks if req["id"] in t.get("requirementIds", [])]
        verification = [t["id"] for t in linked if t.get("workType") == "verification"]
        rows.append({
            "id": req["id"], "phase": req_phase[req["id"]], "status": req["status"],
            "owner": req["owner"], "sourceRefs": req.get("sourceRefs", []),
            "checks": req.get("verificationCaseIds", []),
            "uat": req.get("uatCaseIds", []),
            "verificationTasks": verification,
            "unassignedCheck": req["acceptance"] if not (req.get("verificationCaseIds") or req.get("uatCaseIds") or verification) else [],
            "tasks": [t["id"] for t in linked],
        })
    task_rows = []
    for task in tasks:
        if task["status"] in TERMINAL:
            continue
        linked = task.get("requirementIds", [])
        checks = set(task.get("verificationTargets", []))
        if task.get("workType") == "verification":
            checks.add(task["id"])
        if task["id"].startswith("BUILD-"):
            paired = "CHECK-" + task["id"].removeprefix("BUILD-")
            if paired in by_id and by_id[paired].get("workType") == "verification":
                checks.add(paired)
        if task["kind"] == "epic":
            checks.update(child for child in task.get("rollupPolicy", {}).get("childTaskIds", [])
                          if child in by_id and by_id[child].get("workType") == "verification")
        for other in tasks:
            if task["id"] in other.get("verificationTargets", []) and other.get("workType") == "verification":
                checks.add(other["id"])
        for check in checks:
            assert check in by_id, (task["id"], check)
        cases = sorted({case for req in requirements if req["id"] in linked
                        for case in req.get("verificationCaseIds", [])})
        task_rows.append({
            "id": task["id"], "phase": task_phase[task["id"]], "status": task["status"],
            "owner": task["owner"], "requirements": linked,
            "sourceRefs": task.get("sourceRefs", []),
            "verificationTasks": sorted(c for c in checks if by_id[c].get("workType") == "verification"),
            "requirementChecks": cases,
            "testReferences": task.get("testReferences", []),
            "unassignedCheck": task["acceptance"] if not any(by_id[c].get("workType") == "verification" for c in checks) and not cases and not task.get("testReferences") else [],
        })
        for path in task.get("testReferences", []):
            assert (ROOT / path).is_file(), (task["id"], path)
    assert all(r["checks"] or r["uat"] or r["verificationTasks"] or r["unassignedCheck"] for r in rows), "Requirement without acceptance"
    return {
        "purpose": "Planning routes only. Check IDs refer to tracker acceptance definitions. Missing executable tests and approvals remain open.",
        "requirements": rows, "tasks": task_rows,
    }

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    content = json.dumps(build(), ensure_ascii=False, indent=2) + "\n"
    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_text() != content:
            raise SystemExit("Phase index is out of date. Run scripts/build-phase-acceptance-index.py")
        print("Phase index matches trackers")
    else:
        OUTPUT.write_text(content)
        print(f"Wrote {OUTPUT.relative_to(ROOT)}")

if __name__ == "__main__":
    main()
