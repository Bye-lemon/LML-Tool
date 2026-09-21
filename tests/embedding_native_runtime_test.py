"""Real offline tiny-model regression; run using the native Transformers uv environment."""
import importlib.util
import pathlib
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
module_spec = importlib.util.spec_from_file_location("embedding_runtime", ROOT / "src-tauri/src/commands/nlp_embedding_hub/native/runtime.py")
runtime = importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(runtime)


class NativeInference(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import torch
        from transformers import BertConfig, BertModel, BertTokenizerFast
        cls.temp = tempfile.TemporaryDirectory(prefix="lml-native-test-")
        cls.base = pathlib.Path(cls.temp.name)
        vocab = cls.base / "vocab.txt"
        vocab.write_text("[PAD]\n[UNK]\n[CLS]\n[SEP]\n[MASK]\nhello\nworld\nquery\npassage\n:\n", encoding="utf-8")
        tokenizer = BertTokenizerFast(vocab_file=str(vocab), model_max_length=32)
        torch.manual_seed(123)
        model = BertModel(BertConfig(vocab_size=10, hidden_size=16, num_hidden_layers=1, num_attention_heads=2, intermediate_size=32, max_position_embeddings=32))
        for name, safe, sharded in [("safetensors", True, False), ("pytorch", False, False), ("sharded-safe", True, True), ("sharded-bin", False, True)]:
            directory = cls.base / name
            tokenizer.save_pretrained(directory)
            model.save_pretrained(directory, safe_serialization=safe, max_shard_size="1KB" if sharded else "5GB")

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def request(self, name="safetensors", **changes):
        kind = "pytorch" if name in ("pytorch", "sharded-bin") else "safetensors"
        spec = dict(id="local/test", revision="test", label="test", fingerprint="test", dimensions=16, maxTokens=8, pooling="mean", queryPrefix="query: ", passagePrefix="passage: ", protocol=dict(backend=kind))
        spec.update(changes)
        message = dict(type="encode", role="query", items=[dict(text="hello world", index=7)], config=dict(model=spec["id"], mode="retrieval", units="lines", allowTruncation=False))
        return dict(spec=spec, directory=str(self.base / name), message=message)

    def test_all_torch_formats_and_shards_have_identical_vectors(self):
        vectors = []
        for name in ("safetensors", "pytorch", "sharded-safe", "sharded-bin"):
            result = runtime.run(self.request(name))
            unit = result["units"][0]
            self.assertEqual(unit["index"], 7)
            self.assertEqual(unit["inputIds"], [2, 7, 9, 5, 6, 3])
            self.assertEqual(unit["tokens"], unit["usedTokens"])
            self.assertAlmostEqual(sum(x*x for x in unit["vector"]), 1.0)
            vectors.append(unit["vector"])
        self.assertTrue(all(max(abs(a-b) for a, b in zip(vectors[0], vector)) < 1e-7 for vector in vectors))

    def test_model_specific_limit_and_explicit_truncation_preserve_boundary(self):
        request = self.request()
        text = "hello " * 15
        request["message"]["items"][0]["text"] = text
        with self.assertRaisesRegex(ValueError, "超过模型预算 8"):
            runtime.run(request)
        request["message"]["config"]["allowTruncation"] = True
        small = runtime.run(request)["units"][0]
        request["spec"]["maxTokens"] = 12
        large = runtime.run(request)["units"][0]
        self.assertEqual((small["usedTokens"], large["usedTokens"]), (8, 12))
        self.assertEqual(small["inputIds"][-1], 3)
        self.assertEqual(large["inputIds"][-1], 3)
        self.assertEqual(small["text"], text)
        self.assertEqual(small["tokens"], large["tokens"])

    def test_comparison_result_and_role_prefixes(self):
        request = self.request()
        request["message"].update(type="run", left="hello world", right="hello world")
        result = runtime.run(request)
        self.assertEqual(result["left"][0]["inputIds"][1], 7)
        self.assertEqual(result["right"][0]["inputIds"][1], 8)
        request["message"]["config"]["mode"] = "symmetric"
        symmetric = runtime.run(request)
        self.assertAlmostEqual(symmetric["matrix"][0][0], 1.0)
        self.assertEqual(symmetric["dtype"], "float32")
        self.assertEqual(symmetric["weightFormat"], "safetensors")
        self.assertFalse(symmetric["timings"]["warm"])

    def test_invalid_dimensions_and_prefix_only_budget_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "维度"):
            runtime.run(self.request(dimensions=17))
        with self.assertRaisesRegex(ValueError, "前缀"):
            runtime.run(self.request(queryPrefix="hello " * 10))

    def test_last_pooling_produces_valid_and_distinct_embeddings(self):
        last = runtime.run(self.request(pooling="last"))["units"][0]["vector"]
        mean = runtime.run(self.request())["units"][0]["vector"]
        self.assertGreater(max(abs(a-b) for a, b in zip(last, mean)), 0.01)

    @unittest.skipUnless(importlib.util.find_spec("onnxruntime") and importlib.util.find_spec("onnx"), "Requires ONNX runtime test dependencies")
    def test_native_onnx_matches_torch_and_rejects_external_paths(self):
        import torch
        import onnx
        from transformers import BertModel
        directory = self.base / "safetensors"
        model = BertModel.from_pretrained(directory, local_files_only=True).eval()
        path = directory / "model.onnx"
        ids, mask = torch.tensor([[2, 7, 9, 5, 6, 3]]), torch.ones((1, 6), dtype=torch.int64)
        torch.onnx.export(model, (ids, mask), str(path), input_names=["input_ids", "attention_mask"], output_names=["last_hidden_state", "pooler_output"], dynamic_axes={"input_ids": {1: "tokens"}, "attention_mask": {1: "tokens"}, "last_hidden_state": {1: "tokens"}}, opset_version=17, dynamo=False)
        request = self.request()
        expected = runtime.run(request)["units"][0]["vector"]
        request["spec"]["protocol"] = dict(backend="onnx", weightFile="model.onnx", files=["model.onnx"])
        actual = runtime.run(request)["units"][0]["vector"]
        self.assertLess(max(abs(a-b) for a, b in zip(expected, actual)), 1e-5)
        graph = onnx.load_model(path)
        tensor = graph.graph.initializer[0]
        tensor.data_location = onnx.TensorProto.EXTERNAL
        tensor.ClearField("raw_data")
        entry = tensor.external_data.add()
        entry.key, entry.value = "location", "../../outside.bin"
        path.write_bytes(graph.SerializeToString())
        with self.assertRaisesRegex(ValueError, "模型包以外"):
            runtime.validate_onnx_files(directory, request["spec"])


if __name__ == "__main__":
    unittest.main()
