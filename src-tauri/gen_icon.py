"""生成最小的合法 icon.ico 供 tauri-build 使用（占位）。"""
import struct
from pathlib import Path

out_dir = Path(__file__).parent / "icons"
out_dir.mkdir(exist_ok=True)
out = out_dir / "icon.ico"

# ICO header: reserved(2), type=1(2), count=1(2)
header = struct.pack("<HHI", 0, 1, 1)
# Dir entry: width=16, height=16, colors=0, reserved=0, planes=1, bpp=32, size, offset
# 16x16 32bpp BMP in ICO: BITMAPINFOHEADER 40 + 16*16*4 = 40+1024 = 1064
img_size = 40 + 16 * 16 * 4
offset = 6 + 16
entry = struct.pack("<BBBBHHII", 16, 16, 0, 0, 1, 32, img_size, offset)
# BITMAPINFOHEADER: size=40, width=16, height=16, planes=1, bitcount=32
dib = struct.pack(
    "<IiiHHIIiiII",
    40, 16, 16, 1, 32, 0, 0, 0, 0, 0, 0
)
# 16x16 32bpp bottom-up: 16 rows, 16*4=64 bytes per row (no padding needed)
pixels = b"\xff\xff\xff\x00" * (16 * 16)  # transparent white
with open(out, "wb") as f:
    f.write(header)
    f.write(entry)
    f.write(dib)
    f.write(pixels)
print("Written", out)
