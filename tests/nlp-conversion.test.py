"""Offline behavioral checks for the packaged AutoTokenizer converter."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import sentencepiece as spm
from tokenizers import ByteLevelBPETokenizer, Tokenizer
from transformers import AutoTokenizer

SCRIPT = Path(__file__).resolve().parents[1] / "src-tauri/src/commands/nlp_convert.py"


class ConversionTests(unittest.TestCase):
    def check_conversion(self, root):
        reference = AutoTokenizer.from_pretrained(str(root), use_fast=True, local_files_only=True)
        subprocess.run([sys.executable, str(SCRIPT), str(root)], check=True, capture_output=True, text=True)
        converted = Tokenizer.from_file(str(root / "converted.json"))
        for text in ["Hello world!", "你好，世界 👋", "  hello\nworld  ", ""]:
            for special in [False, True]:
                self.assertEqual(converted.encode(text, add_special_tokens=special).ids,
                                 reference.encode(text, add_special_tokens=special))

    def test_sentencepiece_mt5_without_tokenizer_json(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            corpus = root / "corpus.txt"
            corpus.write_text("Hello world!\n你好，世界 👋\nhello world\nTokenizer test\n", encoding="utf-8")
            spm.SentencePieceTrainer.train(input=str(corpus), model_prefix=str(root / "spiece"),
                vocab_size=48, hard_vocab_limit=False, pad_id=0, unk_id=2, bos_id=-1, eos_id=1)
            (root / "config.json").write_text(json.dumps({"model_type": "mt5"}))
            (root / "tokenizer_config.json").write_text(json.dumps({"tokenizer_class": "MT5Tokenizer", "extra_ids": 2}))
            self.assertFalse((root / "tokenizer.json").exists())
            self.check_conversion(root)

    def test_wordpiece_vocab_and_configuration(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "vocab.txt").write_text("[PAD]\n[UNK]\n[CLS]\n[SEP]\n[MASK]\nhello\nworld\n!\n", encoding="utf-8")
            (root / "config.json").write_text(json.dumps({"model_type": "bert"}))
            (root / "tokenizer_config.json").write_text(json.dumps({"tokenizer_class": "BertTokenizer", "do_lower_case": True}))
            self.check_conversion(root)

    def test_bpe_vocab_and_merges(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            tokenizer = ByteLevelBPETokenizer()
            tokenizer.train_from_iterator(["hello world 你好 👋"], vocab_size=300, special_tokens=["<|endoftext|>"])
            tokenizer.save_model(str(root))
            (root / "config.json").write_text(json.dumps({"model_type": "gpt2"}))
            (root / "tokenizer_config.json").write_text(json.dumps({"tokenizer_class": "GPT2Tokenizer"}))
            self.check_conversion(root)


if __name__ == "__main__":
    unittest.main()
