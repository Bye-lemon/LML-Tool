"""Real GGUF regression using an offline tiny BERT and the official llama.cpp converter.

Set LML_GGUF_CONVERTER to the converter from the pinned llama-cpp-python source distribution.
"""
import os
import pathlib
import sys
import unittest
import embedding_native_runtime_test as fixture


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
