/** Peak envelopes retain quiet passages and silence; they never normalize each bin independently. */
export function waveformPeaks(channels: readonly Float32Array[], bins = 160): number[] {
  const length = channels[0]?.length ?? 0;
  if (!length || !Number.isInteger(bins) || bins < 1) return [];
  const count = Math.min(bins, length);
  return Array.from({ length: count }, (_, bin) => {
    let peak = 0;
    const start = Math.floor((bin * length) / count);
    const end = Math.floor(((bin + 1) * length) / count);
    for (const channel of channels) {
      for (let sample = start; sample < end; sample++) {
        const amplitude = Math.abs(channel[sample] ?? 0);
        if (Number.isFinite(amplitude)) peak = Math.max(peak, Math.min(1, amplitude));
      }
    }
    return peak;
  });
}
