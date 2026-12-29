"""Unit tests for the read-only Tokyo live transit & traffic proxy (tokyo_live.py)."""

from unittest.mock import patch

import tokyo_live


def setup_function():
    tokyo_live._TRAINS_CACHE["ts"] = 0.0
    tokyo_live._TRAINS_CACHE["payload"] = None
    tokyo_live._TRAFFIC_CACHE["ts"] = 0.0
    tokyo_live._TRAFFIC_CACHE["payload"] = None


def test_trains_unconfigured_without_key(monkeypatch):
    monkeypatch.delenv("ODPT_API_KEY", raising=False)
    payload = tokyo_live.get_tokyo_trains_payload()
    assert payload["mode"] == "unconfigured"
    assert payload["trains"] == []


def test_trains_normalizes_odpt_payload(monkeypatch):
    monkeypatch.setenv("ODPT_API_KEY", "test_dummy_key_123456")
    fake_odpt = [
        {
            "odpt:railway": "odpt.Railway:JREast.Yamanote",
            "odpt:trainNumber": "1234G",
            "odpt:fromStation": "odpt.Station:JREast.Yamanote.Shibuya",
            "odpt:toStation": "odpt.Station:JREast.Yamanote.Harajuku",
            "odpt:delay": 120,
            "dc:date": "2026-12-29T13:30:00+09:00",
        }
    ]
    with patch.object(tokyo_live, "_fetch_json_bounded", return_value=fake_odpt):
        payload = tokyo_live.get_tokyo_trains_payload()
    assert payload["mode"] == "live-odpt"
    assert len(payload["trains"]) >= 1
    first = payload["trains"][0]
    assert first["lineId"] == "JREast.Yamanote"
    assert first["fromStation"] == "JREast.Yamanote.Shibuya"
    assert first["delaySec"] == 120


def test_jartic_density_computation_and_clamping():
    features = [
        {"properties": {"traffic_volume": 180}},
        {"properties": {"交通量合計": 180}},
    ]
    assert 1.4 <= tokyo_live._compute_jartic_density(features) <= 1.6

    extreme = [{"properties": {"traffic_volume": 99999}}]
    assert tokyo_live._compute_jartic_density(extreme) == 1.6

    empty = [{"properties": {}}]
    assert tokyo_live._compute_jartic_density(empty) == 1.0


def test_traffic_fallback_on_upstream_failure():
    with patch.object(tokyo_live, "_fetch_json_bounded", return_value=None):
        payload = tokyo_live.get_tokyo_traffic_payload()
    assert payload["mode"] == "fallback"
    assert payload["density_multiplier"] == 1.0
    assert payload["sample_count"] == 0
