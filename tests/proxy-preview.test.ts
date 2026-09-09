import { expect, it } from "vitest";
import { proxyOverridePreview } from "@/lib/proxy-preview";
const profiles = [
  {
    profile_id: "a",
    name: "A",
    entries: [
      { pattern: "localhost", comment: "" },
      { pattern: "10.*", comment: "" },
    ],
  },
  {
    profile_id: "b",
    name: "B",
    entries: [
      { pattern: "10.*", comment: "" },
      { pattern: "LOCALHOST", comment: "" },
    ],
  },
];
it.each([
  { ids: ["a", "b"], local: false, want: "localhost;10.*;LOCALHOST" },
  { ids: [" b ", "a", "b"], local: true, want: "10.*;LOCALHOST;localhost;<local>" },
  { ids: [], local: true, want: "<local>" },
  { ids: [""], local: false, want: "" },
])("matches native ordered exact-pattern merge: $want", ({ ids, local, want }) => {
  expect(proxyOverridePreview(profiles, ids, local)).toBe(want);
});
