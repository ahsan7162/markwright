import { describe, expect, it } from "vitest";
import { fileAt, shownPath, type ResolvedFile } from "../opener/resolve-file";

const inWorkspace: ResolvedFile = { hostId: "h", absPath: "/repo/docs/plan.md", rootPath: "/repo", dir: "/repo/docs", target: { kind: "workspace", environmentId: "e", path: "docs/plan.md" } };
const onHost: ResolvedFile = { hostId: "h", absPath: "/home/me/plan.md", rootPath: "/home/me", dir: "/home/me", target: { kind: "host", hostId: "h", path: "/home/me/plan.md" } };

describe("where a copy goes", () => {
  it("is the typed path, in the form the file's own is shown", () => {
    expect([shownPath(inWorkspace), shownPath(onHost)]).toEqual(["docs/plan.md", "/home/me/plan.md"]);
    expect(fileAt(inWorkspace, " notes/a.md ")).toMatchObject({ absPath: "/repo/notes/a.md", rootPath: "/repo", dir: "/repo/notes", target: { kind: "workspace", environmentId: "e", path: "notes/a.md" } });
    expect(fileAt(inWorkspace, "/repo/b.markdown").target.path).toBe("b.markdown");
    expect(fileAt(inWorkspace, "v1.2 notes").target.path).toBe("v1.2 notes.md");
    expect(fileAt(onHost, "/home/you/a.md")).toMatchObject({ absPath: "/home/you/a.md", rootPath: "/home/you", target: { kind: "host", path: "/home/you/a.md" } });
  });

  it("is never outside the workspace or unclear", () => {
    for (const path of ["", "  ", "notes/", "../a.md", "docs/../../a.md", "/etc/a.md", "/repo2/a.md"]) expect(() => fileAt(inWorkspace, path), path).toThrow();
    expect(() => fileAt(onHost, "a.md")).toThrow(/full path/);
  });
});
