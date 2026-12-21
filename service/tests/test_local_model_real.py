"""Opt-in check against the installed model, using only the invented game."""

import os

import pytest

from scouter.catalog import sample_catalog
from scouter.harness.local_model import LocalModel
from scouter.harness.source import CatalogGameSource
from time_little_homie import ask_sample, load_questions


@pytest.mark.skipif(os.getenv("SCOUTER_REAL_MODEL") != "1", reason="Requires the installed local model.")
def test_real_model_answers_example_one():
    case = next(case for case in load_questions() if case["id"] == "example-1")
    model = LocalModel()
    try:
        with model.in_use():
            answer = ask_sample(case, model, CatalogGameSource(sample_catalog()))
        assert answer.status == "answered"
        assert set(case["expected_answer"]["facts"]) <= {claim.text for claim in answer.claims}
    finally:
        model.stop()
