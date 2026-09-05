"""Convert a downloaded, allowlisted repository snapshot without Hub access."""
import json
import os
import sys
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
from transformers import AutoTokenizer, PreTrainedTokenizerFast

root = Path(sys.argv[1])
if (root / "tokenizer.json").exists() and not (root / "config.json").exists() and not (root / "tokenizer_config.json").exists():
    tokenizer = PreTrainedTokenizerFast(tokenizer_file=str(root / "tokenizer.json"))
else:
    tokenizer = AutoTokenizer.from_pretrained(
        str(root), local_files_only=True, trust_remote_code=False, use_fast=True
    )
if not tokenizer.is_fast:
    raise RuntimeError(
        "This tokenizer has no supported fast conversion; exact offsets cannot be provided."
    )
tokenizer.backend_tokenizer.save(str(root / "converted.json"))
(root / "conversion.json").write_text(
    json.dumps({"tokenizer_class": type(tokenizer).__name__}), encoding="utf-8"
)
