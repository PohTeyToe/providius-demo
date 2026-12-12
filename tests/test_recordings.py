"""Codex C4: CI must fail when an eval input changes and the recordings were not redone."""
import copy
import os
import shutil

from harness import run as harness

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_recordings_match_inputs_until_the_prompt_changes(tmp_path, monkeypatch):
    shutil.copytree(os.path.join(ROOT, "runs", "v1-role"), tmp_path / "v1-role")
    monkeypatch.setattr(harness, "RUNS", str(tmp_path))
    assert harness.verify() == 0
    edited = copy.deepcopy(harness.VERSIONS)
    edited["v1"]["system"] += "\nBe brief."
    monkeypatch.setattr(harness, "VERSIONS", edited)
    assert harness.verify() == 1


def test_a_missing_recording_fails(tmp_path, monkeypatch):
    shutil.copytree(os.path.join(ROOT, "runs", "v1-role"), tmp_path / "v1-role")
    os.remove(tmp_path / "v1-role" / "inc-08_q1_r3.json")
    monkeypatch.setattr(harness, "RUNS", str(tmp_path))
    assert harness.verify() == 1
