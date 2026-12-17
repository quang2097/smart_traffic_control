"""JSON transport around the upstream loader, not a replacement policy model."""
import argparse
import contextlib
import json
import sys
import platform
from importlib.metadata import version
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "policy"))


def describe_policy(policy):
    return {"algorithm": policy.algorithm, "schema": policy.schema,
            "grouped": policy.grouped, "groups": policy.groups,
            "observationSize": policy.observation_size,
            "timing": getattr(policy, "timing", {}),
            "cameraLayout": policy.camera_layout,
            "simulation": policy.simulation_settings,
            "runtime": {"python": platform.python_version(), "platform": sys.platform,
                        "architecture": platform.machine(),
                        "packages": {name: version(name) for name in ("numpy", "torch", "onnxruntime")}},
            "config": policy.config}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("weights")
    parser.add_argument("--algorithm", default="Auto")
    args = parser.parse_args()
    try:
        with contextlib.redirect_stdout(sys.stderr):
            from rl_policy_worker import Policy
            policy = Policy(args.weights, args.algorithm)
        if not policy.training:
            raise ValueError("Export a hold/request policy; density-v1 green-duration models are not supported here")
        print(json.dumps(describe_policy(policy)), flush=True)
    except Exception as error:
        print(json.dumps({"error": str(error)}), flush=True)
        return
    for line in sys.stdin:
        try:
            request = json.loads(line)
            with contextlib.redirect_stdout(sys.stderr):
                actions = policy.predict(request["observation"], request["mask"])
            print(json.dumps({"requests": actions}), flush=True)
        except Exception as error:
            print(json.dumps({"error": str(error)}), flush=True)
            return


if __name__ == "__main__":
    main()
