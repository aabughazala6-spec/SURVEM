/**
 * PS-20 review regression tests (M2-M5): size check before
 * reading bytes, LAS count-lie refusals, strict text header,
 * LAS scale bounds and coordinate plausibility.
 */
import { describe, expect, it } from "vitest";
import { checkCloudFileSize, parseCloudFile } from "../cloud-parse";
import { CLOUD_MAX_FILE_BYTES } from "../cloud-types";

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const RECORD_LENGTH: Record<number, number> = {
  0: 20, 1: 28, 6: 30,
};

interface LasCtx { offset: number; recordLength: number; pointsEnd: number }

/** Minimal LAS builder with header/trailing mutation hooks. */
function makeLas(opts: {
  minor: 2 | 3 | 4;
  format?: number;
  points?: [number, number, number][];
  scale?: number;
  append?: Uint8Array;
  mutate?: (view: DataView, ctx: LasCtx) => void;
}): Uint8Array {
  const format = opts.format ?? (opts.minor === 4 ? 6 : 1);
  const points = opts.points ?? [[500_001, 3_300_001, 50]];
  const scale = opts.scale ?? 0.001;
  const headerSize = opts.minor === 4 ? 375 : opts.minor === 3 ? 235 : 227;
  const recordLength = RECORD_LENGTH[format] ?? 20;
  const offset = headerSize;
  const pointsEnd = offset + points.length * recordLength;
  const bytes = new Uint8Array(pointsEnd + (opts.append?.length ?? 0));
  const view = new DataView(bytes.buffer);
  bytes.set([0x4c, 0x41, 0x53, 0x46], 0); // LASF
  view.setUint8(24, 1);
  view.setUint8(25, opts.minor);
  view.setUint16(94, headerSize, true);
  view.setUint32(96, offset, true);
  view.setUint8(104, format);
  view.setUint16(105, recordLength, true);
  view.setUint32(107, points.length, true);
  view.setFloat64(131, scale, true);
  view.setFloat64(139, scale, true);
  view.setFloat64(147, scale, true);
  view.setFloat64(155, 500_000, true);
  view.setFloat64(163, 3_300_000, true);
  view.setFloat64(171, 0, true);
  if (opts.minor === 4) view.setBigUint64(247, BigInt(points.length), true);
  points.forEach((p, i) => {
    const at = offset + i * recordLength;
    view.setInt32(at, Math.round((p[0] - 500_000) / 0.001), true);
    view.setInt32(at + 4, Math.round((p[1] - 3_300_000) / 0.001), true);
    view.setInt32(at + 8, Math.round(p[2] / 0.001), true);
  });
  if (opts.append !== undefined) bytes.set(opts.append, pointsEnd);
  opts.mutate?.(view, { offset, recordLength, pointsEnd });
  return bytes;
}

const twoPoints: [number, number, number][] = [
  [500_001, 3_300_001, 50],
  [500_002, 3_300_002, 60],
];

function refusalCode(bytes: Uint8Array, name: string): string {
  const result = parseCloudFile(bytes, name);
  expect(result.ok).toBe(false);
  return result.ok ? "" : result.refusal.code;
}

describe("M2 size check before reading bytes", () => {
  it("at cap passes, over cap refuses by name", () => {
    expect(checkCloudFileSize(CLOUD_MAX_FILE_BYTES)).toBeNull();
    expect(checkCloudFileSize(0)).toBeNull();
    const refusal = checkCloudFileSize(CLOUD_MAX_FILE_BYTES + 1);
    expect(refusal?.code).toBe("cloud-file-too-large");
  });
});

describe("M4 strict text header", () => {
  it("garbage, partial and corrupt-first-row headers refuse", () => {
    for (const src of [
      "foo bar baz\n1 2 3\n",
      "x y height_m\n1 2 3\n",
      "500000 abc 100\n500001 3300001 101\n",
      "x x z\n1 2 3\n",
    ]) {
      const result = parseCloudFile(text(src), "a.xyz");
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.refusal.code).toBe("cloud-parse-failed");
        expect(result.refusal.message).toContain("Line 1");
      }
    }
  });

  it("valid header with an unknown extra column still maps", () => {
    const result = parseCloudFile(
      text("easting northing elevation rgb\n500000 3300000 100 7\n"),
      "a.xyz",
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.points.elevation[0]).toBe(100);
  });

  it("row missing a header-declared column refuses", () => {
    const result = parseCloudFile(
      text("x y z classification\n1 2 3\n"),
      "a.csv",
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.message).toContain("Line 2");
  });

  it("implausible text coordinates refuse by line", () => {
    expect(refusalCode(text("1 2 9500\n"), "a.xyz")).toBe("cloud-parse-failed");
    expect(refusalCode(text("20000000 2 3\n"), "a.xyz")).toBe("cloud-parse-failed");
    expect(parseCloudFile(text("1 2 9000\n"), "a.xyz").ok).toBe(true);
  });
});

describe("M3 LAS count-lie", () => {
  it("extra full records past the declared count refuse", () => {
    const bytes = makeLas({
      minor: 2, points: [...twoPoints, [500_003, 3_300_003, 70]],
      mutate: (view) => view.setUint32(107, 1, true),
    });
    const result = parseCloudFile(bytes, "a.las");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.message).toMatch(/extra point record/);
  });

  it("declared zero with records present is a mismatch, not empty", () => {
    const bytes = makeLas({
      minor: 2, points: twoPoints,
      mutate: (view) => view.setUint32(107, 0, true),
    });
    expect(refusalCode(bytes, "a.las")).toBe("cloud-parse-failed");
  });

  it("sub-record trailing padding is tolerated", () => {
    const bytes = makeLas({ minor: 2, append: new Uint8Array(7) });
    expect(parseCloudFile(bytes, "a.las").ok).toBe(true);
  });

  it("1.4 legacy vs 64-bit count disagreement refuses", () => {
    const bytes = makeLas({
      minor: 4, points: twoPoints,
      mutate: (view) => view.setUint32(107, 1, true),
    });
    const result = parseCloudFile(bytes, "a.las");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.message).toMatch(/count mismatch/);
  });

  it("points-by-return sum mismatch refuses (legacy and 1.4 wide)", () => {
    const legacy = makeLas({
      minor: 2, points: twoPoints,
      mutate: (view) => view.setUint32(111, 5, true),
    });
    expect(refusalCode(legacy, "a.las")).toBe("cloud-parse-failed");
    const wide = makeLas({
      minor: 4, points: twoPoints,
      mutate: (view) => view.setBigUint64(255, BigInt(3), true),
    });
    expect(refusalCode(wide, "a.las")).toBe("cloud-parse-failed");
    const agreeing = makeLas({
      minor: 4, points: twoPoints,
      mutate: (view) => {
        view.setBigUint64(255, BigInt(1), true);
        view.setBigUint64(263, BigInt(1), true);
        view.setUint32(111, 2, true);
      },
    });
    expect(parseCloudFile(agreeing, "a.las").ok).toBe(true);
  });

  it("valid EVLR chain after 1.4 points is accepted", () => {
    const evlr = new Uint8Array(60 + 4);
    new DataView(evlr.buffer).setBigUint64(20, BigInt(4), true);
    const bytes = makeLas({
      minor: 4, points: twoPoints, append: evlr,
      mutate: (view, ctx) => {
        view.setBigUint64(235, BigInt(ctx.pointsEnd), true);
        view.setUint32(243, 1, true);
      },
    });
    expect(parseCloudFile(bytes, "a.las").ok).toBe(true);
  });

  it("fake EVLR explanation for extra records refuses", () => {
    // EVLR header claims a payload running past EOF.
    const evlr = new Uint8Array(60 + 4);
    new DataView(evlr.buffer).setBigUint64(20, BigInt(10_000), true);
    const bytes = makeLas({
      minor: 4, points: twoPoints, append: evlr,
      mutate: (view, ctx) => {
        view.setBigUint64(235, BigInt(ctx.pointsEnd), true);
        view.setUint32(243, 1, true);
      },
    });
    expect(refusalCode(bytes, "a.las")).toBe("cloud-parse-failed");
    // EVLR pointer not at the end of the points.
    const misplaced = makeLas({
      minor: 4, points: [...twoPoints, [500_003, 3_300_003, 70]],
      mutate: (view, ctx) => {
        view.setUint32(107, 2, true);
        view.setBigUint64(247, BigInt(2), true);
        view.setBigUint64(235, BigInt(ctx.pointsEnd), true);
        view.setUint32(243, 1, true);
      },
    });
    expect(refusalCode(misplaced, "a.las")).toBe("cloud-parse-failed");
  });

  it("1.3 waveform pointer at end of points explains trailing", () => {
    const bytes = makeLas({
      minor: 3, format: 1, append: new Uint8Array(100),
      mutate: (view, ctx) => view.setBigUint64(227, BigInt(ctx.pointsEnd), true),
    });
    expect(parseCloudFile(bytes, "a.las").ok).toBe(true);
    const undeclared = makeLas({ minor: 3, format: 1, append: new Uint8Array(100) });
    expect(refusalCode(undeclared, "a.las")).toBe("cloud-parse-failed");
  });
});

describe("M5 LAS scale and coordinate plausibility", () => {
  it("zero, negative and huge scales refuse; boundary scale passes", () => {
    for (const scale of [0, -0.001, 11, Number.NaN]) {
      expect(refusalCode(makeLas({ minor: 2, scale }), "a.las"))
        .toBe("cloud-parse-failed");
    }
    // Scale 10 with the fixture ints would explode coords, so
    // zero the stored ints: coordinates become the offsets.
    const atBound = makeLas({
      minor: 2, scale: 10,
      mutate: (view, ctx) => {
        view.setInt32(ctx.offset, 0, true);
        view.setInt32(ctx.offset + 4, 0, true);
        view.setInt32(ctx.offset + 8, 5, true);
      },
    });
    expect(parseCloudFile(atBound, "a.las").ok).toBe(true);
  });

  it("implausible LAS coordinates refuse by point index", () => {
    const highZ = makeLas({ minor: 2, points: [[500_001, 3_300_001, 9500]] });
    const result = parseCloudFile(highZ, "a.las");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.message).toMatch(/point 0/);
    const farE = makeLas({
      minor: 2,
      mutate: (view) => view.setFloat64(155, 20_000_000, true),
    });
    expect(refusalCode(farE, "a.las")).toBe("cloud-parse-failed");
  });

  it("point format newer than the LAS version refuses", () => {
    const bytes = makeLas({ minor: 2, format: 6 });
    expect(refusalCode(bytes, "a.las")).toBe("cloud-format-unsupported");
  });

  it("VLR data running into the point data refuses", () => {
    const bytes = makeLas({
      minor: 2,
      mutate: (view) => {
        // One VLR after the 227-byte header, points declared at
        // 281, but the VLR payload length overruns into them.
        view.setUint32(100, 1, true);
        view.setUint32(96, 281, true);
        view.setUint16(227 + 20, 500, true);
      },
    });
    expect(refusalCode(bytes, "a.las")).toBe("cloud-parse-failed");
  });
});
