"""Validate recorded deployment objectives without hard-coding Native scales.

The reward version identifies the formula; its positive scale is part of each
export's contract. Native remains the authority for the running reward values.
"""
import math


def training_reward_profile(meta):
    version = meta.get("reward_version")
    if version is None:
        return None
    if version == "max_wait_v1":
        expected = dict(reward_version=version, max_wait_threshold_s=60.,
                        max_wait_penalty_weight=1., max_wait_penalty_curve="squared_excess")
        scales = ()
    elif version == "mean_max_wait_v2":
        expected = dict(reward_version=version, max_wait_threshold_s=0.,
                        max_wait_penalty_weight=1., max_wait_penalty_curve="squared_wait",
                        mean_wait_penalty_weight=1., mean_wait_population="active_vehicles_since_last_signal")
        scales = ("max_wait_scale_s", "mean_wait_scale_s")
    elif version == "sum_max_wait_v3":
        expected = dict(reward_version=version, max_wait_threshold_s=0.,
                        max_wait_penalty_weight=1., max_wait_penalty_curve="squared_wait",
                        delay_population="camera_visible_stopped_vehicles",
                        reward_discounting="continuous_rate_trace_v1")
        scales = ("max_wait_scale_s",)
    else:
        raise ValueError("Unsupported training reward profile")
    for key in scales:
        value = meta.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
            raise ValueError("Training reward scale must be finite and positive: " + key)
        expected[key] = value
    if "green_history_rule" in meta:
        expected["green_history_rule"] = "since_last_green_start"
    if any(meta.get(key) != value or (isinstance(value, (int, float)) and isinstance(meta.get(key), bool))
           for key, value in expected.items()):
        raise ValueError("Missing or incompatible training reward profile")
    return {key: meta[key] for key in expected}
