import { expect, it } from "vitest";
import { waveformPeaks } from "@/lib/audio-waveform";

it("preserves silence and amplitude across stereo channels without invented peaks", () => {
  expect(waveformPeaks([new Float32Array([0, 0, 0.2, -0.4]), new Float32Array([0, 0, 0.1, -0.8])], 2)).toEqual([
    0,
    expect.closeTo(0.8),
  ]);
});
it("covers uneven sample counts and rejects non-finite samples", () => {
  expect(waveformPeaks([new Float32Array([NaN, 0.1, 0.2, 0.3, 1])], 2)).toEqual([expect.closeTo(0.1), 1]);
  expect(waveformPeaks([], 160)).toEqual([]);
  expect(waveformPeaks([new Float32Array([0])], 0)).toEqual([]);
});
