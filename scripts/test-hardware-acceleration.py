"""Hardware smoke test: generated identity matrix, no user text or external model.
Run with uv run --no-project --isolated --python 3.12 --with onnxruntime-openvino==1.24.1 --with openvino==2025.4.1 --with onnx==1.19.1 python scripts/test-hardware-acceleration.py
"""
import json, pathlib, numpy as np, onnx, onnxruntime as ort
from onnx import helper, TensorProto
import os, openvino
dlls = os.add_dll_directory(str(pathlib.Path(openvino.__file__).parent / 'libs')) if os.name == 'nt' else None
print(json.dumps({'availableDevices': openvino.Core().available_devices}))
root=pathlib.Path(__file__).resolve().parents[1] / 'output/acceleration-probe';root.mkdir(parents=True,exist_ok=True)
model=helper.make_model(helper.make_graph([helper.make_node('MatMul',['x','w'],['y'])],'probe',[helper.make_tensor_value_info('x',TensorProto.FLOAT,[1,16])],[helper.make_tensor_value_info('y',TensorProto.FLOAT,[1,16])],[helper.make_tensor('w',TensorProto.FLOAT,[16,16],np.eye(16,dtype=np.float32).flatten())]),opset_imports=[helper.make_opsetid('',13)]);model.ir_version=10
onnx.save(model,root/'probe.onnx')
for device in ['GPU','NPU']:
 try:
  options=ort.SessionOptions();options.enable_profiling=True;options.profile_file_prefix=str(root/device)
  session=ort.InferenceSession(str(root/'probe.onnx'),sess_options=options,providers=[('OpenVINOExecutionProvider',{'device_type':device}),'CPUExecutionProvider']);session.disable_fallback()
  result=session.run(None,{'x':np.ones((1,16),dtype=np.float32)})
  events=json.loads(pathlib.Path(session.end_profiling()).read_text())
  providers=sorted({e.get('args',{}).get('provider') for e in events if e.get('args',{}).get('provider')})
  print(json.dumps({'device':device,'registered':session.get_providers(),'executed':providers,'correct':bool(np.allclose(result[0],1))}))
 except Exception as e: print(json.dumps({'device':device,'error':str(e)}))
