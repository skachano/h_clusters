"""Tests for ORCA basis/MO parsing and orbital selection."""

from hclust.parse import basis_set, molecular_orbitals
from hclust.studies.orbitals import select_orbitals

SAMPLE_RHF = """\
BASIS SET IN INPUT FORMAT
-------------------------

 # Basis set for element : H 
 NewGTO H 
 S 2 
   1      33.8700000000      0.0254948632
   2       5.0950000000      0.1903627659
 P 1 
   1       1.4070000000      1.0000000000
  end;

MOLECULAR ORBITALS (RHF, ROHF)
------------------------------
                      0         1         2         3
                  -0.59466   0.05257   0.05310   0.19046
                   2.00000   0.00000   0.00000   0.00000
                  --------  --------  --------  --------
  0H   1s        -0.187648 -0.015164 -0.389969-20.977014
  0H   1pz       -0.012709 -0.001895  0.001801  0.017785

DONE
"""

SAMPLE_UHF = """\
MOLECULAR ORBITALS (UHF)
------------------------
                      0         1         2
                  -1.28432  -0.20284  -0.14162
                   1.00000   0.00000   0.00000
                  --------  --------  --------
  0H   1s        -0.236810-138.892033180.600914
  1H   1s        -0.236810  0.121783  0.053364

                      0         1         2
                  -0.54158  -0.15233  -0.12522
                   0.00000   0.00000   0.00000
                  --------  --------  --------
  0H   1s         0.174478 -0.065716  0.059121
  1H   1s         0.174478  0.065716  0.059121

DONE
"""


def test_basis_set_parser():
    shells = basis_set(SAMPLE_RHF, "H")
    assert shells == [
        {"l": 0, "primitives": [[33.87, 0.0254948632], [5.095, 0.1903627659]]},
        {"l": 1, "primitives": [[1.407, 1.0]]},
    ]


def test_molecular_orbitals_rhf_no_space_negative():
    parsed = molecular_orbitals(SAMPLE_RHF)
    assert parsed is not None
    assert not parsed["unrestricted"]
    assert parsed["ao_labels"] == ["0H 1s", "0H 1pz"]
    assert len(parsed["orbitals"]) == 4
    # Adjacent negative numbers without space: -0.389969-20.977014
    assert parsed["orbitals"][2]["coeffs"][0] == -0.389969
    assert parsed["orbitals"][3]["coeffs"][0] == -20.977014

    selected = select_orbitals(parsed, n_virtual=2)
    assert [o["label"] for o in selected] == ["HOMO", "LUMO", "LUMO+1"]


def test_molecular_orbitals_uhf_alpha_beta():
    parsed = molecular_orbitals(SAMPLE_UHF)
    assert parsed is not None
    assert parsed["unrestricted"]
    assert len(parsed["orbitals"]) == 6
    selected = select_orbitals(parsed, n_virtual=2)
    assert [o["label"] for o in selected] == [
        "SOMO (α)", "LUMO (α)", "LUMO+1 (α)",
        "LUMO (β)", "LUMO+1 (β)",
    ]
    assert [o["spin"] for o in selected] == ["alpha", "alpha", "alpha", "beta", "beta"]
