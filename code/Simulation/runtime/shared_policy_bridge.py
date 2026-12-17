"""One inference worker; content-addressed models and independent Native runs."""
import contextlib
import hashlib
import json
import sys
from pathlib import Path
from policy_bridge import describe_policy

models = {}
handles = {}

def dispatch(request):
    operation, identifier = request['operation'], request['id']
    if operation == 'load':
        filename = Path(request['filename'])
        sidecar = Path(str(filename) + '.json')
        key = hashlib.sha256(filename.read_bytes() +
                             (sidecar.read_bytes() if sidecar.exists() else b'') +
                             request['algorithm'].encode()).hexdigest()
        if key not in models:
            from rl_policy_worker import Policy
            policy = Policy(str(filename), request['algorithm'])
            if not policy.training:
                raise ValueError('Export a hold/request policy; density-v1 models are unsupported')
            models[key] = [policy, 0]
        models[key][1] += 1
        handles[identifier] = key
        return {**describe_policy(models[key][0]), 'sharedModelKey': key}
    if operation == 'release':
        key = handles.pop(identifier, None)
        if key is not None:
            models[key][1] -= 1
            if not models[key][1]:
                del models[key]
        return {'released': True}
    if operation == 'predict':
        policy = models[handles[identifier]][0]
        return {'requests': policy.predict(request['observation'], request['mask'])}
    raise ValueError('Unknown policy operation')

for line in sys.stdin:
    try:
        with contextlib.redirect_stdout(sys.stderr):
            response = dispatch(json.loads(line))
        print(json.dumps(response), flush=True)
    except Exception as error:
        print(json.dumps({'error': str(error)}), flush=True)
