import { describe, expect, it, beforeEach } from "vitest";
import {
  angleDegrees,
  createAngleAnnotation,
  createDistanceAnnotation,
  createRectAnnotation,
  distancePx,
  normalizeRect,
  parseMeasureAnnotateExportJson,
  pxAreaToUnits,
  pxToUnits,
  recalibrateAnnotations,
  rectAreaPx,
  resetAnnotationIdCounter,
  serializeMeasureAnnotateExport,
  tryCompleteAnnotation,
  type MeasureCalibration,
} from "../src/lib/measure-annotate";

describe("measure-annotate geometry", () => {
  beforeEach(() => {
    resetAnnotationIdCounter();
  });

  it("computes pixel distance for axis-aligned and diagonal segments", () => {
    expect(distancePx({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(distancePx({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(0);
    expect(distancePx({ x: 2, y: 5 }, { x: 8, y: 5 })).toBe(6);
  });

  it("computes interior angle at the vertex in degrees", () => {
    expect(angleDegrees({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(90, 6);
    expect(angleDegrees({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: -1, y: 0 })).toBeCloseTo(180, 6);
    expect(angleDegrees({ x: 2, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeCloseTo(0, 6);
    // degenerate: zero-length arm
    expect(angleDegrees({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBe(0);
  });

  it("normalizes rect corners and computes area", () => {
    const r = normalizeRect({ x: 8, y: 12 }, { x: 2, y: 4 });
    expect(r).toEqual({ x: 2, y: 4, width: 6, height: 8 });
    expect(rectAreaPx({ x: 8, y: 12 }, { x: 2, y: 4 })).toBe(48);
  });

  it("converts px to calibrated units and area to square units", () => {
    const cal: MeasureCalibration = { pxPerUnit: 10, unitLabel: "mm" };
    expect(pxToUnits(25, cal)).toBeCloseTo(2.5, 8);
    expect(pxAreaToUnits(100, cal)).toBeCloseTo(1, 8);

    const pxOnly: MeasureCalibration = { pxPerUnit: null, unitLabel: "px" };
    expect(pxToUnits(25, pxOnly)).toBe(25);
    expect(pxAreaToUnits(100, pxOnly)).toBe(100);
  });

  it("creates distance / angle / rect annotations with measured values", () => {
    const cal: MeasureCalibration = { pxPerUnit: 2, unitLabel: "cm" };
    const dist = createDistanceAnnotation({ x: 0, y: 0 }, { x: 6, y: 8 }, cal, "d1");
    expect(dist.kind).toBe("distance");
    expect(dist.lengthPx).toBe(10);
    expect(dist.lengthUnit).toBeCloseTo(5, 8);

    const ang = createAngleAnnotation({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }, "a1");
    expect(ang.kind).toBe("angle");
    expect(ang.angleDeg).toBeCloseTo(90, 6);

    const rect = createRectAnnotation({ x: 1, y: 1 }, { x: 5, y: 4 }, cal, "r1");
    expect(rect.widthPx).toBe(4);
    expect(rect.heightPx).toBe(3);
    expect(rect.areaPx).toBe(12);
    expect(rect.widthUnit).toBeCloseTo(2, 8);
    expect(rect.heightUnit).toBeCloseTo(1.5, 8);
    expect(rect.areaUnit).toBeCloseTo(3, 8);
  });

  it("completes draft points only when mode has enough clicks", () => {
    const cal: MeasureCalibration = { pxPerUnit: null, unitLabel: "px" };
    expect(tryCompleteAnnotation("distance", [{ x: 0, y: 0 }], cal)).toBeNull();
    const d = tryCompleteAnnotation(
      "distance",
      [
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ],
      cal,
    );
    expect(d?.kind).toBe("distance");
    if (d?.kind === "distance") expect(d.lengthPx).toBe(5);

    expect(
      tryCompleteAnnotation(
        "angle",
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
        ],
        cal,
      ),
    ).toBeNull();
    const a = tryCompleteAnnotation(
      "angle",
      [
        { x: 1, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 1 },
      ],
      cal,
    );
    expect(a?.kind).toBe("angle");
    if (a?.kind === "angle") expect(a.angleDeg).toBeCloseTo(90, 6);

    const r = tryCompleteAnnotation(
      "rect",
      [
        { x: 0, y: 0 },
        { x: 10, y: 5 },
      ],
      cal,
    );
    expect(r?.kind).toBe("rect");
    if (r?.kind === "rect") expect(r.areaPx).toBe(50);
  });

  it("recalibrates length/area when pxPerUnit changes", () => {
    const px: MeasureCalibration = { pxPerUnit: null, unitLabel: "px" };
    const mm: MeasureCalibration = { pxPerUnit: 4, unitLabel: "mm" };
    const list = [
      createDistanceAnnotation({ x: 0, y: 0 }, { x: 8, y: 0 }, px, "d"),
      createRectAnnotation({ x: 0, y: 0 }, { x: 4, y: 2 }, px, "r"),
      createAngleAnnotation({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }, "a"),
    ];
    const next = recalibrateAnnotations(list, mm);
    const dist = next[0]!;
    const rect = next[1]!;
    const ang = next[2]!;
    expect(dist.kind).toBe("distance");
    if (dist.kind === "distance") expect(dist.lengthUnit).toBeCloseTo(2, 8);
    expect(rect.kind).toBe("rect");
    if (rect.kind === "rect") {
      expect(rect.widthUnit).toBeCloseTo(1, 8);
      expect(rect.areaUnit).toBeCloseTo(0.5, 8);
    }
    expect(ang.kind).toBe("angle");
    if (ang.kind === "angle") expect(ang.angleDeg).toBeCloseTo(90, 6);
  });

  it("round-trips annotation export JSON", () => {
    const cal: MeasureCalibration = { pxPerUnit: 5, unitLabel: "mm" };
    const annotations = [
      createDistanceAnnotation({ x: 1, y: 2 }, { x: 4, y: 6 }, cal, "d1"),
      createAngleAnnotation({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }, "a1"),
      createRectAnnotation({ x: 0, y: 0 }, { x: 3, y: 2 }, cal, "r1"),
    ];
    const text = serializeMeasureAnnotateExport({
      version: 1,
      toolId: "measure-annotate",
      calibration: cal,
      image: { width: 100, height: 80, label: "sample.png" },
      annotations,
    });
    const parsed = parseMeasureAnnotateExportJson(JSON.parse(text));
    expect(parsed).not.toBeNull();
    expect(parsed?.annotations).toHaveLength(3);
    expect(parsed?.calibration.pxPerUnit).toBe(5);
    expect(parsed?.image?.width).toBe(100);
    expect(parsed?.annotations[0]?.kind).toBe("distance");
  });
});
