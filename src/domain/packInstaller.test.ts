import { describe, expect, it } from "vitest";
import {
  filterInstalledPacks,
  PACK_INSTALL_RESELECT_ARCHIVE_CODE,
  packInstallIssueMessage,
  relocatedPackPngPath,
  type InstalledPack,
  type PackInstallIssue,
} from "./packInstaller";

describe("relocatedPackPngPath", () => {
  it("points a zip extract image at the installed pack", () => {
    expect(
      relocatedPackPngPath({
        sourcePath: "/t/extract-1/Demo",
        destinationPath: "/gd/packs/Demo",
        packPngPath: "/t/extract-1/Demo/pack.png",
      }),
    ).toBe("/gd/packs/Demo/pack.png");
  });

  it("keeps a windows path's separator", () => {
    expect(
      relocatedPackPngPath({
        sourcePath: "C:\\t\\extract-1\\Demo",
        destinationPath: "C:\\gd\\packs\\Demo",
        packPngPath: "C:\\t\\extract-1\\Demo\\pack.png",
      }),
    ).toBe("C:\\gd\\packs\\Demo\\pack.png");
  });

  it("leaves an image that was not inside the extract", () => {
    expect(
      relocatedPackPngPath({
        sourcePath: "/t/extract-1/Demo",
        destinationPath: "/gd/packs/Demo",
        packPngPath: "/downloads/custom.png",
      }),
    ).toBe("/downloads/custom.png");
  });
});

describe("packInstallIssueMessage", () => {
  const reselect = "Select the archive again.";

  it("replaces the reselect code and leaves other issues alone", () => {
    const consumed: PackInstallIssue = {
      level: "error",
      code: PACK_INSTALL_RESELECT_ARCHIVE_CODE,
      message: "Failed to install `Demo`: invalid path: source must be a directory",
    };
    const other: PackInstallIssue = {
      level: "error",
      message: "Installed `Demo` but Porter failed: boom",
    };
    expect(packInstallIssueMessage(consumed, reselect)).toBe(reselect);
    expect(packInstallIssueMessage(other, reselect)).toBe(other.message);
  });
});

describe("filterInstalledPacks", () => {
  const pack = (folderName: string, name?: string, author?: string): InstalledPack => ({
    id: folderName,
    folderName,
    path: `/gd/packs/${folderName}`,
    metadata: name
      ? { textureldr: "1.5.0", name, id: folderName, version: "1.0.0", author: author ?? "" }
      : undefined,
  });
  const packs = [
    pack("aurora", "Aurora", "Mira"),
    pack("aurora copy", "Aurora copy", "Mira"),
    pack("No Json Pack"),
    pack("old-folder", "Zenith", "Tomé"),
  ];
  const found = (search: string): string[] =>
    filterInstalledPacks(packs, search).map((entry) => entry.folderName);

  it("looks in the name, author and folder, whatever the case, and keeps the order", () => {
    expect(found("AURORA")).toEqual(["aurora", "aurora copy"]);
    expect(found(" aurora COPY ")).toEqual(["aurora copy"]);
    expect(found("mira")).toEqual(["aurora", "aurora copy"]);
    expect(found("json")).toEqual(["No Json Pack"]);
    expect(found("old-f")).toEqual(["old-folder"]);
    expect(found("nothing")).toEqual([]);
  });

  it("finds an accent however it is encoded", () => {
    expect(found("tome\u0301")).toEqual(["old-folder"]);
  });

  it("returns every pack without a search text", () => {
    expect(filterInstalledPacks(packs, "")).toBe(packs);
    expect(filterInstalledPacks(packs, "  ")).toBe(packs);
  });
});
