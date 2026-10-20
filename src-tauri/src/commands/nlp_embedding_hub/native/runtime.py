"""Offline embedding execution; only standard installed loaders, no repository code."""
import datetime
import json
import math
import os
import pathlib
import re
import sys
import time


def progress(detail, completed=None, total=None):
    print(json.dumps(dict(type="progress", detail=detail, completed=completed, total=total), ensure_ascii=False), flush=True)


def inputs(message, spec):
    config = message["config"]
    if config["model"] != spec["id"] or config.get("mode") not in ("symmetric", "retrieval"):
        raise ValueError("模型或编码模式与登记不一致")
    if not isinstance(config.get("allowTruncation"), bool):
        raise ValueError("缺少截断策略")
    left_prefix = spec["queryPrefix"]
    right_prefix = spec["passagePrefix"] if config["mode"] == "retrieval" else left_prefix
    if message.get("type") == "encode":
        if message.get("role") not in ("query", "passage"):
            raise ValueError("编码角色无效")
        items = message.get("items", [])
        if not isinstance(items, list) or not 1 <= len(items) <= 5000:
            raise ValueError("向量化需要 1–5000 条语料")
        prefix = left_prefix if message["role"] == "query" else right_prefix
        all_items = [{**item, "prefix": prefix} for item in items]
        left_count = len(items)
    elif message.get("type") == "run":
        def side(text):
            if not isinstance(text, str) or len(text.encode("utf-8")) > 65536:
                raise ValueError("每侧最多 64 KiB 文本")
            values = [text] if config["units"] == "document" else re.split(r"\r\n|\r|\n", text)
            result = [dict(text=text, index=i) for i, text in enumerate(values) if text.strip()]
            if not 1 <= len(result) <= 32:
                raise ValueError("每侧需要 1–32 条非空文本")
            return result
        left, right = side(message["left"]), side(message["right"])
        all_items = [{**item, "prefix": left_prefix} for item in left] + [{**item, "prefix": right_prefix} for item in right]
        left_count = len(left)
    else:
        raise ValueError("未知推理操作")
    for item in all_items:
        if not isinstance(item["text"], str) or not item["text"].strip() or len(item["text"].encode("utf-8")) > 65536:
            raise ValueError("每条文本需非空且不超过 64 KiB")
        if not isinstance(item["index"], int) or item["index"] < 0:
            raise ValueError("文本源行无效")
    return all_items, left_count, left_prefix, right_prefix


def normalize(vector, dimensions):
    if len(vector) != dimensions or any(not math.isfinite(x) for x in vector):
        raise ValueError("实际向量维度或数值与模型登记不一致")
    norm = math.sqrt(sum(x*x for x in vector))
    if not norm:
        raise ValueError("模型返回零向量")
    return [x / norm for x in vector]


def validate_onnx_files(directory, spec):
    import onnx
    root = pathlib.Path(directory).resolve()
    model_path = root / spec["protocol"]["weightFile"]
    allowed = {(root / name).resolve() for name in spec["protocol"]["files"]}
    model = onnx.load_model(model_path, load_external_data=False)
    def walk(message):
        if isinstance(message, onnx.TensorProto) and message.data_location == onnx.TensorProto.EXTERNAL:
            properties = {entry.key: entry.value for entry in message.external_data}
            location = properties.get("location", "")
            target = (model_path.parent / location).resolve()
            if not location or "\\" in location or ":" in location or not target.is_relative_to(root) or target not in allowed:
                raise ValueError("ONNX 外部权重引用了模型包以外的文件")
        for field, value in message.ListFields():
            if field.message_type:
                for child in (value if field.is_repeated else [value]):
                    walk(child)
    walk(model)


class TransformersEncoder:
    def __init__(self, directory, spec, device="CPU"):
        from transformers import AutoTokenizer
        self.spec = spec
        self.tokenizer = AutoTokenizer.from_pretrained(directory, local_files_only=True, trust_remote_code=False)
        self.tokenizer.truncation_side = "right"
        self.limit = min(spec["maxTokens"], int(self.tokenizer.model_max_length))
        self.kind = spec["protocol"]["backend"]
        if self.kind == "onnx":
            import onnxruntime as ort
            validate_onnx_files(directory, spec)
            self.model_path = str(pathlib.Path(directory) / spec["protocol"]["weightFile"])
            self.requested_device = device
            self.accelerated = False
            if device != "CPU":
                try:
                    import openvino
                    # Keep the DLL search handle alive for the lifetime of the encoder.
                    if os.name == "nt":
                        self.openvino_dlls = os.add_dll_directory(str(pathlib.Path(openvino.__file__).parent / "libs"))
                    available = openvino.Core().available_devices
                    if not any(value.split(".")[0] == device for value in available):
                        raise RuntimeError(f"未检测到 {device}，可用设备：{available}")
                    if "OpenVINOExecutionProvider" not in ort.get_available_providers():
                        raise RuntimeError("OpenVINO Execution Provider 不可用")
                    self.model = ort.InferenceSession(self.model_path, providers=[("OpenVINOExecutionProvider", {"device_type": device}), "CPUExecutionProvider"])
                    self.model.disable_fallback()
                    if "OpenVINOExecutionProvider" not in self.model.get_providers():
                        raise RuntimeError("OpenVINO 初始化失败")
                    self.accelerated = True
                    self.runtime = f"ONNX Runtime {ort.__version__} / OpenVINO {device}（兼容算子可由 CPU 执行）"
                except Exception as error:
                    self.cpu_fallback(error)
            else:
                self.model = ort.InferenceSession(self.model_path, providers=["CPUExecutionProvider"])
                self.runtime = f"ONNX Runtime {ort.__version__} / CPU"
        else:
            import torch
            from transformers import AutoModel
            torch.set_num_threads(max(1, min(8, torch.get_num_threads())))
            self.model, info = AutoModel.from_pretrained(directory, local_files_only=True, trust_remote_code=False, use_safetensors=self.kind == "safetensors", weights_only=True, torch_dtype=torch.float32, output_loading_info=True)
            missing = [name for name in info.get("missing_keys", []) if "pooler." not in name]
            if missing or info.get("mismatched_keys") or info.get("error_msgs"):
                raise ValueError("权重未完整匹配模型架构，拒绝使用随机初始化参数进行实验")
            self.model.eval()
            self.runtime = "Transformers 4.57.6 / PyTorch 2.8.0 CPU" + (f"（请求 {device}；该权重格式仅支持 CPU）" if device != "CPU" else "")

    def cpu_fallback(self, error):
        import onnxruntime as ort
        self.model = ort.InferenceSession(self.model_path, providers=["CPUExecutionProvider"])
        self.accelerated = False
        reason = str(error)[:500]
        self.runtime = f"ONNX Runtime {ort.__version__} / CPU（{self.requested_device} 回退：{reason}）"
        progress(self.runtime)

    def tokenize(self, text):
        return self.tokenizer.encode(text, add_special_tokens=True, truncation=False)

    def encode(self, text):
        import numpy as np
        tokenized = self.tokenizer(text, add_special_tokens=True, truncation=True, max_length=self.limit, return_tensors="np" if self.kind == "onnx" else "pt")
        if self.kind == "onnx":
            names = {item.name for item in self.model.get_inputs()}
            feed = {name: value.astype(np.int64) for name, value in tokenized.items() if name in names}
            try:
                values = self.model.run(None, feed)
            except Exception as error:
                if not self.accelerated:
                    raise
                self.cpu_fallback(error)
                values = self.model.run(None, feed)
            outputs = {out.name: value for out, value in zip(self.model.get_outputs(), values)}
            hidden = outputs.get("last_hidden_state")
            if hidden is None:
                raise ValueError("ONNX 模型缺少 last_hidden_state 输出")
            mask = tokenized["attention_mask"]
        else:
            import torch
            with torch.inference_mode():
                hidden = self.model(**tokenized).last_hidden_state.detach().cpu().float().numpy()
            mask = tokenized["attention_mask"].numpy()
        if self.spec["pooling"] == "cls":
            vector = hidden[0, 0]
        elif self.spec["pooling"] == "last":
            vector = hidden[0, int(mask[0].sum()) - 1]
        else:
            vector = (hidden * mask[:, :, None]).sum(axis=1)[0] / mask[0].sum()
        ids = tokenized["input_ids"][0].tolist()
        return ids, self.tokenizer.decode(ids, skip_special_tokens=False), vector.tolist()


class GgufEncoder:
    def __init__(self, directory, spec, device="CPU"):
        from llama_cpp import Llama, LLAMA_POOLING_TYPE_MEAN, LLAMA_POOLING_TYPE_CLS, LLAMA_POOLING_TYPE_LAST
        self.limit = spec["maxTokens"]
        if device not in ("CPU", "GPU"):
            raise ValueError("GGUF 本机推理目前支持 CPU 或 Vulkan GPU")
        self.device = device
        self.max_batch_items = 32
        self.last_batch_size = 1
        self.model = Llama(model_path=str(pathlib.Path(directory) / spec["protocol"]["weightFile"]), embedding=True, n_ctx=self.limit, n_batch=self.limit, n_ubatch=min(self.limit, 512), n_gpu_layers=-1 if device == "GPU" else 0, pooling_type={"mean": LLAMA_POOLING_TYPE_MEAN, "cls": LLAMA_POOLING_TYPE_CLS, "last": LLAMA_POOLING_TYPE_LAST}[spec["pooling"]], verbose=False)
        self.runtime = f"llama-cpp-python 0.3.35 / GGUF {'Vulkan GPU' if device == 'GPU' else 'CPU'}"
        if self.model.n_embd() != spec["dimensions"]:
            raise ValueError("GGUF 实际向量维度与登记不一致")

    def tokenize(self, text):
        return self.model.tokenize(text.encode("utf-8"))

    def encode(self, text):
        ids = self.tokenize(text)[:self.limit]
        vector = self.model.embed(text, normalize=False, truncate=True)
        return ids, self.model.detokenize(ids).decode("utf-8", errors="replace"), vector

    def encode_many(self, texts, token_lengths):
        self.last_batch_size = 1
        batches = []
        current = []
        current_tokens = 0
        for index, (text, token_count) in enumerate(zip(texts, token_lengths)):
            if current and (len(current) >= self.max_batch_items or current_tokens + token_count > self.limit):
                batches.append(current)
                current = []
                current_tokens = 0
            current.append(index)
            current_tokens += min(token_count, self.limit)
        if current:
            batches.append(current)

        results = [None] * len(texts)
        for batch in batches:
            self.last_batch_size = max(self.last_batch_size, len(batch))
            inference_start = time.perf_counter()
            vectors = self.model.embed([texts[index] for index in batch], normalize=False, truncate=True)
            elapsed_ms = (time.perf_counter() - inference_start) * 1000
            if len(vectors) != len(batch):
                raise ValueError("GGUF 批量推理返回条数与输入不一致")
            for index, vector in zip(batch, vectors):
                ids = self.tokenize(texts[index])[:self.limit]
                results[index] = (ids, self.model.detokenize(ids).decode("utf-8", errors="replace"), vector, elapsed_ms / len(batch))
            progress(f"GGUF 批量完成 {sum(1 for value in results if value is not None)} / {len(texts)} 条", sum(1 for value in results if value is not None), len(texts))
        return results


_resident_encoder = None


def run(request, resident=False):
    global _resident_encoder
    started = time.perf_counter()
    spec, message = request["spec"], request["message"]
    all_items, left_count, left_prefix, right_prefix = inputs(message, spec)
    key = (spec["fingerprint"], request["directory"], message["config"].get("executionDevice", "CPU"))
    warm = resident and _resident_encoder is not None and _resident_encoder[0] == key
    if warm:
        encoder = _resident_encoder[1]
        load_ms = 0
        progress("复用本机模型…")
    else:
        _resident_encoder = None
        progress("加载本机模型…")
        encoder = (GgufEncoder if spec["protocol"]["backend"] == "gguf" else TransformersEncoder)(request["directory"], spec, key[2])
        load_ms = (time.perf_counter() - started) * 1000
        if resident:
            _resident_encoder = (key, encoder)
    token_start = time.perf_counter()
    for prefix in {item["prefix"] for item in all_items}:
        if len(encoder.tokenize(prefix)) >= encoder.limit:
            raise ValueError("前缀和特殊 Token 已占满模型预算，请缩短前缀或提高上限")
    lengths = [len(encoder.tokenize(item["prefix"] + item["text"])) for item in all_items]
    for item, count in zip(all_items, lengths):
        if count > encoder.limit and not message["config"]["allowTruncation"]:
            raise ValueError(f"源行 {item['index'] + 1} 为 {count} Tokens，超过模型预算 {encoder.limit}；请缩小输入或显式允许截断")
    tokenize_ms = (time.perf_counter() - token_start) * 1000
    infer_start = time.perf_counter()
    encoded_inputs = [item["prefix"] + item["text"] for item in all_items]
    units = []
    if isinstance(encoder, GgufEncoder):
        encoded_rows = encoder.encode_many(encoded_inputs, lengths)
        for item, count, encoded in zip(all_items, lengths, encoded_rows):
            ids, encoded_text, vector, item_inference_ms = encoded
            units.append(dict(text=item["text"], index=item["index"], tokens=count, usedTokens=len(ids), inputIds=ids, encodedText=encoded_text, vector=normalize(vector, spec["dimensions"]), inferenceMs=item_inference_ms))
    else:
        for item, count, encoded_input in zip(all_items, lengths, encoded_inputs):
            unit_start = time.perf_counter()
            ids, encoded_text, vector = encoder.encode(encoded_input)
            units.append(dict(text=item["text"], index=item["index"], tokens=count, usedTokens=len(ids), inputIds=ids, encodedText=encoded_text, vector=normalize(vector, spec["dimensions"]), inferenceMs=(time.perf_counter()-unit_start)*1000))
            progress(f"已编码 {len(units)} / {len(all_items)} 条", len(units), len(all_items))
    inference_ms = (time.perf_counter() - infer_start) * 1000
    result = dict(revision=spec["revision"], inferenceMs=inference_ms, fingerprint=spec["fingerprint"], modelSpec=spec, runtime=encoder.runtime, timings=dict(cacheMs=0, loadMs=load_ms, tokenizeMs=tokenize_ms, inferenceMs=inference_ms, totalMs=(time.perf_counter()-started)*1000, warm=warm))
    if message["type"] == "encode":
        result.update(type="encoded", units=units)
    else:
        left, right = units[:left_count], units[left_count:]
        matrix = [[max(-1, min(1, sum(a*b for a, b in zip(x["vector"], y["vector"])))) for y in right] for x in left]
        kind = spec["protocol"]["backend"]
        result.update(schemaVersion=1, config=message["config"], dtype="float32" if kind in ("pytorch", "safetensors") else "model-native", weightFormat=kind, pooling=spec["pooling"], normalized=True, dimensions=spec["dimensions"], batchSize=encoder.last_batch_size if isinstance(encoder, GgufEncoder) else 1, effectiveMaxTokens=encoder.limit, truncationSide="right", leftPrefix=left_prefix, rightPrefix=right_prefix, left=left, right=right, matrix=matrix, createdAt=datetime.datetime.now(datetime.timezone.utc).isoformat())
    return result


def serve():
    for line in sys.stdin:
        control = json.loads(line)
        output = pathlib.Path(control["output"])
        try:
            request = json.loads(pathlib.Path(control["input"]).read_text(encoding="utf-8"))
            result = run(request, resident=True)
            output.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False), encoding="utf-8")
            del request, result
            print(json.dumps(dict(type="complete", id=control["id"], ok=True)), flush=True)
        except Exception as error:
            output.write_text(json.dumps(dict(error=str(error)), ensure_ascii=False), encoding="utf-8")
            print(json.dumps(dict(type="complete", id=control["id"], ok=False)), flush=True)
            # Discard loaders after failure, so partial state never becomes a warm session.
            return


if __name__ == "__main__":
    if sys.argv[1] == "--serve":
        serve()
    else:
        output = pathlib.Path(sys.argv[2])
        try:
            request = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
            output.write_text(json.dumps(run(request), ensure_ascii=False, allow_nan=False), encoding="utf-8")
        except Exception as error:
            output.write_text(json.dumps(dict(error=str(error)), ensure_ascii=False), encoding="utf-8")
            sys.exit(1)
