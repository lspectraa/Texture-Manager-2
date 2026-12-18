import { describe, expect, it } from "vitest";
import {
  PACK_INSTALL_RESELECT_ARCHIVE_CODE,
  packInstallIssueMessage,
  relocatedPackPngPath,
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
