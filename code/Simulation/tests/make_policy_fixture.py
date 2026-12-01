"""Untrained fixtures from the submodule's supplied notebook architecture."""
import importlib.util
from pathlib import Path
import torch
import ast
import json
import numpy as np
from typing import Optional, Tuple, List
root=Path(__file__).resolve().parents[1]
source=root.parent.parent/'submodule/Traffic_Simulation/tests/fixtures/train-dueling/masked_network.py'
spec=importlib.util.spec_from_file_location('notebook_reference',source)
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
torch.set_num_threads(1)
torch.manual_seed(42)
model=module.TrafficQNetwork().eval()
output=root/'.runtime'
output.mkdir(exist_ok=True)
torch.save(model.state_dict(),output/'policy.pth')
traced=torch.jit.trace(model,torch.zeros(1,28))
traced.save(str(output/'policy.pt'))
if importlib.util.find_spec('onnx'):
    torch.onnx.export(model,torch.zeros(1,28),str(output/'policy.onnx'),input_names=['observation'],output_names=['q_values'],opset_version=17,dynamo=False)
print('Untrained notebook policy fixtures saved.')
notebook=root.parent.parent/'submodule/Traffic_Simulation/training script/train.ipynb'
namespace={'torch':torch,'nn':torch.nn,'np':np,'Optional':Optional,'Tuple':Tuple,'List':List}
for cell in json.loads(notebook.read_text(encoding='utf-8'))['cells']:
    if cell['cell_type']!='code':continue
    source=''.join(cell['source'])
    if 'class TrafficQNetwork' not in source:continue
    definition=next(node for node in ast.parse(source).body if isinstance(node,ast.ClassDef) and node.name=='TrafficQNetwork')
    exec(compile(ast.Module(body=[definition],type_ignores=[]),str(notebook),'exec'),namespace)
    actual=namespace['TrafficQNetwork']().eval()
    torch.jit.trace(actual,torch.zeros(1,28)).save(str(output/'notebook.pt'))
    if importlib.util.find_spec('onnx'):
        torch.onnx.export(actual,torch.zeros(1,28),str(output/'notebook.onnx'),input_names=['observation'],output_names=['q_values'],opset_version=17,dynamo=False)
    break
else:
    raise RuntimeError('TrafficQNetwork was not found in the supplied training notebook')
print('Exports from the actual training notebook class saved.')
