"""Real GGUF regression using an offline tiny BERT and the official llama.cpp converter.

Set LML_GGUF_CONVERTER to the converter from the pinned llama-cpp-python source distribution.
"""
import os
import pathlib
import sys
import unittest
from unittest.mock import patch
import embedding_native_runtime_test as fixture


class GgufRequestStatistics(unittest.TestCase):
    def setUp(self):
        class Model:
            def embed(self, texts, **kwargs):
                return [[1.0, 0.0] for _ in texts]

            def detokenize(self, ids):
                return b"text"

        self.encoder = fixture.runtime.GgufEncoder.__new__(fixture.runtime.GgufEncoder)
        self.encoder.model = Model()
        self.encoder.limit = 100
        self.encoder.max_batch_items = 32
        self.encoder.last_batch_size = 1
        self.encoder.tokenize = lambda text: [1]
        self.encoder.runtime = "fixture"
        self.progress = patch.object(fixture.runtime, "progress")
        self.progress.start()
        self.addCleanup(self.progress.stop)

    def test_batch_size_is_per_request_and_retains_the_largest_batch_within_one_request(self):
        self.encoder.max_batch_items = 2
        self.encoder.encode_many(["a", "b", "c"], [1, 1, 1])
        self.assertEqual(self.encoder.last_batch_size, 2)
        self.encoder.encode_many(["query"], [1])
        self.assertEqual(self.encoder.last_batch_size, 1)

    def test_warm_comparison_metadata_ignores_previous_corpus_batch_size(self):
        runtime = fixture.runtime
        spec = dict(id="fixture", fingerprint="fp", revision="rev", dimensions=2,
                    queryPrefix="", passagePrefix="", pooling="mean", protocol=dict(backend="gguf"))
        config = dict(model="fixture", mode="symmetric", units="document", allowTruncation=False)
        with patch.object(runtime, "_resident_encoder", (("fp", "fixture", "CPU"), self.encoder)):
            runtime.run(dict(spec=spec, directory="fixture", message=dict(
                type="encode", role="passage", items=[dict(text="row", index=i) for i in range(3)], config=config)), resident=True)
            result = runtime.run(dict(spec=spec, directory="fixture", message=dict(
                type="run", left="left", right="right", config=config)), resident=True)
        self.assertTrue(result["timings"]["warm"])
        self.assertEqual(result["batchSize"], 2)
        self.assertEqual(len(result["left"]) + len(result["right"]), 2)


@unittest.skipUnless(os.environ.get("LML_GGUF_CONVERTER"), "Requires the official pinned GGUF converter")
class GgufInference(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture.NativeInference.setUpClass()
        cls.directory = fixture.NativeInference.base / "safetensors"
        converter = pathlib.Path(os.environ["LML_GGUF_CONVERTER"])
        sys.path.insert(0, str(converter.parent))
        sys.path.insert(0, str(converter.parent / "gguf-py"))
        import gguf
        from conversion.bert import BertModel
        model = BertModel(cls.directory, gguf.LlamaFileType.ALL_F32, cls.directory / "model.gguf")
        # The converter recognizes pretrained vocabularies by hash. This owned ten-token
        # fixture uses known standard BERT WordPiece rules, without a pretrained vocab hash.
        model.get_vocab_base_pre = lambda tokenizer: "bert-bge"
        model.write()

    @classmethod
    def tearDownClass(cls):
        fixture.NativeInference.tearDownClass()

    def request(self):
        return dict(directory=str(self.directory), spec=dict(id="local/gguf", revision="gguf", label="gguf", fingerprint="gguf", dimensions=16, maxTokens=8, pooling="mean", queryPrefix="query: ", passagePrefix="passage: ", protocol=dict(backend="gguf", weightFile="model.gguf")), message=dict(type="encode", role="query", items=[dict(text="hello world", index=3)], config=dict(model="local/gguf", mode="retrieval", units="lines", allowTruncation=False)))

    def test_real_gguf_inference_returns_finite_normalized_vectors(self):
        result = fixture.runtime.run(self.request())
        unit = result["units"][0]
        self.assertEqual(unit["index"], 3)
        self.assertEqual(len(unit["vector"]), 16)
        self.assertAlmostEqual(sum(x*x for x in unit["vector"]), 1)
        self.assertEqual(len(unit["inputIds"]), unit["usedTokens"])
        self.assertEqual(unit["tokens"], unit["usedTokens"])

    def test_real_gguf_enforces_model_budget_before_truncating(self):
        request = self.request()
        text = "hello " * 20
        request["message"]["items"][0]["text"] = text
        with self.assertRaisesRegex(ValueError, "超过模型预算 8"):
            fixture.runtime.run(request)
        request["message"]["config"]["allowTruncation"] = True
        result = fixture.runtime.run(request)["units"][0]
        self.assertEqual(result["usedTokens"], 8)
        self.assertGreater(result["tokens"], 8)
        self.assertEqual(result["text"], text)


if __name__ == "__main__":
    unittest.main()
