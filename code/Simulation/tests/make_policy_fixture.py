"""Untrained fixtures from the submodule's supplied notebook architecture."""
import importlib.util
from pathlib import Path
import torch
import numpy as np
import onnx  # Required: fixture preparation must not silently omit ONNX checks.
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
# Keep the upstream legacy architecture as a regression fixture.
source=source.with_name('network.py')
spec=importlib.util.spec_from_file_location('legacy_notebook',source)
legacy=importlib.util.module_from_spec(spec);spec.loader.exec_module(legacy)
actual=legacy.TrafficQNetwork().eval()
torch.jit.trace(actual,torch.zeros(1,28)).save(str(output/'notebook.pt'))
if importlib.util.find_spec('onnx'):
    torch.onnx.export(actual,torch.zeros(1,28),str(output/'notebook.onnx'),input_names=['observation'],output_names=['q_values'],opset_version=17,dynamo=False)

# Exercise the updated notebook's real model and export/metadata pipeline.
import sys
sys.path.insert(0,str(root.parent.parent/'submodule/Traffic_Simulation/scripts'))
from classification_notebook import TrafficQNetwork
from export_notebook_weights import export_notebook_weights
for cameras in (False,True):
    layout=[dict(signal_id=i+1,group=i) for i in range(3)] if cameras else None
    model=TrafficQNetwork(group_count=3,hidden_dims=(16,),min_green_s=1.,camera_layout=layout,camera_timing=cameras,green_history=True,late_selection=True).eval()
    with torch.no_grad():
        model.adv_head.weight.zero_();model.adv_head.bias.copy_(torch.tensor([3.,4.,5.,-5.]))
    meta=dict(Tg_s=.5,min_green_s=1.,Tr_s=1.,yellow_s=.5,max_red_s=0.,max_red_enabled=False,decision_interval_s=.5,camera_range_m=50.,short_limit_m=15.,moderate_limit_m=35.,group_order='free',switch_penalty=0.,controller_mode='late_green_v1',group_count=3,
        reward_version='sum_max_wait_v3',max_wait_threshold_s=0.,max_wait_penalty_weight=1.,max_wait_penalty_curve='squared_wait',max_wait_scale_s=10.,delay_population='camera_visible_stopped_vehicles',reward_discounting='continuous_rate_trace_v1',green_history_rule='since_last_green_start',simulation=dict(remove_stopped_open_junctions=True,open_junction_timeout_s=3.))
    if cameras:
        meta['camera_layout']=layout
        meta['feature_names']=[f"camera_{c['signal_id']}_queue_code" for c in layout]+[f"camera_{c['signal_id']}_queue_age_s" for c in layout]+[f"group_{g+1}_{f}" for g in range(3) for f in ('phase','phase_age_s','tr_remaining_s','tg_remaining_s','time_since_green_s')]
    export_notebook_weights(model,meta,output/('cameras' if cameras else 'grouped'),np.zeros((1,model.obs_dim),dtype=np.float32))
print('Legacy and current notebook exports saved (untrained test models).')

# Match the reported real-world export shape: camera-v3 committed control,
# 36 inputs, six-second maximum-wait scale and a nonzero switch cost.
import export_notebook_weights as exporter
sys.path.insert(0, str(root/'runtime'))
from deployment_reward_profile import training_reward_profile
exporter.training_reward_profile = training_reward_profile
layout = [dict(signal_id=i+1, group=g) for i,g in enumerate((0,1,0,1,2,3,2,3))]
model = TrafficQNetwork(group_count=4, hidden_dims=(16,), min_green_s=0., camera_layout=layout,
                       camera_timing=True, green_history=True, late_selection=False).eval()
meta = dict(Tg_s=8., min_green_s=0., Tr_s=8., yellow_s=3., max_red_s=0., max_red_enabled=False,
            decision_interval_s=1., camera_range_m=25., short_limit_m=10., moderate_limit_m=20.,
            group_order='free', switch_penalty=.05, controller_mode='committed_v1', group_count=4,
            reward_version='sum_max_wait_v3', max_wait_threshold_s=0., max_wait_penalty_weight=1.,
            max_wait_penalty_curve='squared_wait', max_wait_scale_s=6.,
            delay_population='camera_visible_stopped_vehicles', reward_discounting='continuous_rate_trace_v1',
            green_history_rule='since_last_green_start', camera_layout=layout,
            feature_names=[f"camera_{c['signal_id']}_queue_code" for c in layout]+
                          [f"camera_{c['signal_id']}_queue_age_s" for c in layout]+
                          [f"group_{g+1}_{f}" for g in range(4) for f in
                           ('phase','phase_age_s','tr_remaining_s','tg_remaining_s','time_since_green_s')],
            simulation=dict(remove_stopped_open_junctions=True,open_junction_timeout_s=3.))
exporter.export_notebook_weights(model, meta, output/'reward-scale6', np.zeros((1,36),dtype=np.float32))
print('Six-second committed-controller regression exports saved (untrained).')

# Fresh Native trainer: the actual shared camera/group attention architecture,
# exported with its own deployment helper rather than the older notebook helper.
from native_training_20261210 import Config, CameraGroupQNetwork, export_policy, VERSION
cfg = Config()
cfg.signals.tg_s = .5
cfg.signals.yellow_s = .5
cfg.signals.tr_s = 1.
cfg.signals.min_green_s = 1.
cfg.signals.max_red_s = 0.
cfg.signals.decision_interval_s = .5
layout = [dict(signal_id=i+1, group=g) for i,g in enumerate((0,1,0,1,2,3,2,3))]
torch.manual_seed(20261210)
model = CameraGroupQNetwork(layout, 4, cfg.signals, width=16).eval()
with torch.no_grad():
    model.group_head[-1].bias.fill_(3.)
    model.hold_head[-1].bias.fill_(-5.)
# Keep nontrivial camera/attention weights: changing only queue ages must reach
# actual Q values, so ONNX validation cannot pass using a constant-score graph.
probe = torch.zeros(2, 36)
probe[:, :8] = 1
probe[1, 8:16] = 30
state = probe[:, 16:].reshape(2, 4, 5)
state[:, :, 1] = cfg.signals.min_green_s + 5
state[:, :, 2:4] = -1
state[:, 0, 0] = 2
with torch.no_grad():
    scores = model(probe)
    assert (scores[1]-scores[0]).abs().max().item() > 1e-6, 'Camera ages do not affect the Native model'
native_meta = dict(group_count=4, camera_layout=layout, **training_reward_profile(meta))
export_policy(model, native_meta, cfg, output/'native')
torch.save(dict(version=VERSION, model=model.state_dict()), output/'native/training_state.pt')
print('Fresh Native camera/group deployment fixtures saved (untrained test model).')
