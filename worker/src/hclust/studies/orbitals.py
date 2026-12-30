"""Molecular orbitals of every stored structure (HF/aug-cc-pVTZ).

Runs one HF/aug-cc-pVTZ single point per structure (the same reference level as the
HOMO / LUMO energies reported on the species page), printing the contracted H basis set
and MO coefficient matrix into job.out. Stores all occupied orbitals plus the lowest
virtual orbitals so the web viewer can evaluate and raymarch them client-side.
"""

from collections.abc import Callable

from sqlmodel import Session

from hclust.analysis.verdicts import StateAnalysis, load
from hclust.engines.orca import OrcaJob, Task
from hclust.levels import Level
from hclust.parse import basis_set, molecular_orbitals
from hclust.results import Result
from hclust.studies.base import run_jobs
from hclust.units import HARTREE_TO_EV

STUDY = "orbitals"
METHOD = "HF/aug-cc-pVTZ"
LEVEL = Level("HF_AVTZ", "HF", "aug-cc-pVTZ", kind="wft")
N_VIRTUAL = 2
BLOCKS = (
    "%output\n  Print[P_Basis] 2\n  Print[P_MOs] 1\nend",
)


def key(structure_id: int) -> str:
    return f"structure {structure_id}"


def _label_spin(orbs: list[dict], spin: str, n_occ_other: int | None, n_virtual: int) -> list[dict]:
    """Keep all occupied + lowest `n_virtual` virtual orbitals for one spin and label them."""
    occ = [o for o in orbs if o["occ"] > 0.5]
    virt = [o for o in orbs if o["occ"] <= 0.5][:n_virtual]
    tag = "" if spin == "both" else (" (α)" if spin == "alpha" else " (β)")
    out: list[dict] = []

    n_occ = len(occ)
    # For UHF alpha with unpaired electrons, label the singly-occupied top orbitals SOMO(-k).
    n_somo = max(0, n_occ - n_occ_other) if (spin == "alpha" and n_occ_other is not None) else 0
    n_paired = n_occ - n_somo

    for i, o in enumerate(occ):
        if n_somo > 0 and i >= n_paired:
            offset = n_occ - 1 - i
            base = "SOMO" if offset == 0 else f"SOMO-{offset}"
            label = f"{base}{tag}"
        else:
            offset = (n_paired - 1 - i) if n_somo > 0 else (n_occ - 1 - i)
            base = "HOMO" if offset == 0 else f"HOMO-{offset}"
            label = f"{base}{tag}"
        out.append(_pack_orbital(o, label))

    for i, o in enumerate(virt):
        base = "LUMO" if i == 0 else f"LUMO+{i}"
        out.append(_pack_orbital(o, f"{base}{tag}"))
    return out


def _pack_orbital(o: dict, label: str) -> dict:
    return {
        "index": o["index"],
        "spin": o["spin"],
        "label": label,
        "energy_ev": round(o["energy_eh"] * HARTREE_TO_EV, 4),
        "occ": o["occ"],
        "coeffs": [round(c, 6) for c in o["coeffs"]],
    }


def select_orbitals(parsed: dict, n_virtual: int = N_VIRTUAL) -> list[dict]:
    """Select and label occupied + lowest virtual orbitals (closed-shell or separated α/β)."""
    if not parsed["unrestricted"]:
        return _label_spin(parsed["orbitals"], "both", None, n_virtual)
    alpha = [o for o in parsed["orbitals"] if o["spin"] == "alpha"]
    beta = [o for o in parsed["orbitals"] if o["spin"] == "beta"]
    n_occ_beta = sum(1 for o in beta if o["occ"] > 0.5)
    return _label_spin(alpha, "alpha", n_occ_beta, n_virtual) + _label_spin(beta, "beta", None, n_virtual)


def data(result: Result) -> dict | None:
    out = result.workdir / "job.out" if result.workdir else None
    if out is None or not out.exists():
        return None
    text = out.read_text()
    basis = basis_set(text, "H")
    parsed = molecular_orbitals(text)
    if basis is None or parsed is None:
        return None
    return {
        "method": METHOD,
        "spherical": True,
        "unrestricted": parsed["unrestricted"],
        "basis": basis,
        "orbitals": select_orbitals(parsed),
    }


def run(session: Session, campaign: str, analyses: list[StateAnalysis], workers: int,
        log: Callable[[str], None]) -> list[dict]:
    jobs = {}
    for d in load(session, campaign):
        if d.state.n_electrons == 0:
            continue  # bare proton has no orbitals
        for r in d.references:
            k = key(r.structure_id)
            if k not in jobs:
                jobs[k] = OrcaJob(d.state, r.geometry, LEVEL, Task.SP, maxcore_mb=500, blocks=BLOCKS)
    results = run_jobs(session, f"{STUDY}@{campaign}", jobs, workers=workers, log=log,
                       data=lambda _k, r: data(r))

    rows = []
    for a in analyses:
        if a.reference is None or a.state.n_electrons == 0:
            continue
        r = results.get(key(a.reference.structure_id))
        parsed = data(r) if r is not None and r.ok else None
        if not parsed:
            continue
        orbs = parsed["orbitals"]
        rows.append({
            "state": a.state.label,
            "structure_id": a.reference.structure_id,
            "unrestricted": parsed["unrestricted"],
            "n_orbitals": len(orbs),
            "labels": [o["label"] for o in orbs],
        })
    return rows
