import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
const mocked = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("node:child_process", () => ({
  execFile: Object.assign(vi.fn(), {
    [Symbol.for("nodejs.util.promisify.custom")]: mocked.execute,
  }),
}));
import {
  detectPptOcrSupport,
  installPptOcr,
} from "../../src/worker/ingestion/parsers/presentation";
const sample = "data:image/png;base64,YQ==";
const originalPlatform = process.platform;
afterEach(() => {
  vi.restoreAllMocks();
  mocked.execute.mockReset();
  Object.defineProperty(process, "platform", { value: originalPlatform });
});
describe("PPT OCR support", () => {
  it("rejects invalid and oversized samples", async () => {
    await expect(detectPptOcrSupport("bad")).rejects.toThrow();
    await expect(
      detectPptOcrSupport("data:image/png;base64," + "A".repeat(200001)),
    ).rejects.toThrow();
    expect(mocked.execute).not.toHaveBeenCalled();
  });
  it("probes Vision with a sample", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    mocked.execute.mockResolvedValueOnce({ stdout: "OCR 123", stderr: "" });
    expect(await detectPptOcrSupport(sample)).toEqual({
      supported: true,
      warnings: [],
    });
    expect(mocked.execute).toHaveBeenCalledWith(
      "/usr/bin/osascript",
      expect.any(Array),
      expect.any(Object),
    );
  });
  it("does not claim support for empty output", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    mocked.execute.mockResolvedValueOnce({ stdout: "", stderr: "" });
    expect(await detectPptOcrSupport(sample)).toEqual({
      supported: false,
      warnings: [],
    });
  });
  it("reports unavailable OCR", async () => {
    Object.defineProperty(process, "platform", { value: "linux" });
    mocked.execute.mockRejectedValueOnce(new Error("missing"));
    expect(await detectPptOcrSupport(sample)).toEqual({
      supported: false,
      warnings: [],
    });
  });
  it("does not install without Homebrew", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    await expect(installPptOcr()).rejects.toThrow("Homebrew");
    expect(mocked.execute).not.toHaveBeenCalled();
  });
  it("runs only the intended formulas and prevents concurrent installs", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    vi.spyOn(fs, "existsSync").mockImplementation(
      (file) => file === "/opt/homebrew/bin/brew",
    );
    let finish!: (value: unknown) => void;
    mocked.execute.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = installPptOcr();
    await expect(installPptOcr()).rejects.toThrow("安装正在进行");
    finish({ stdout: "", stderr: "" });
    await expect(first).resolves.toEqual({ installed: true });
    expect(mocked.execute).toHaveBeenCalledWith(
      "/opt/homebrew/bin/brew",
      ["install", "tesseract", "tesseract-lang"],
      expect.any(Object),
    );
  });
});
