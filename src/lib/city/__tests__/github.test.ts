import { describe, expect, it } from "vitest";
import { buildHistory, parseRepoInput, type CommitDetail } from "../github";

describe("parseRepoInput", () => {
  it("accepts the common forms", () => {
    expect(parseRepoInput("pmndrs/zustand")).toEqual({ owner: "pmndrs", repo: "zustand", ref: undefined, subfolder: undefined });
    expect(parseRepoInput("https://github.com/psf/requests.git")).toMatchObject({ owner: "psf", repo: "requests" });
    expect(parseRepoInput("github.com/TanStack/router/tree/main/packages/react-router/")).toEqual({
      owner: "TanStack", repo: "router", ref: "main", subfolder: "packages/react-router",
    });
    expect(parseRepoInput("not a repo")).toBeNull();
  });
});

const commit = (sha: string, files: CommitDetail["files"]): CommitDetail => ({
  sha,
  commit: { message: `msg ${sha}\nbody`, author: { name: "a", date: `2026-01-0${sha}` } },
  files,
});

describe("buildHistory", () => {
  it("walks LOC backwards, follows renames and counts churn", () => {
    const files = [
      { path: "a.ts", content: "1\n2\n3\n4\n5\n6\n7\n8\n9\n10" }, // 10 lines today
      { path: "new.ts", content: "x\ny" },
    ];
    const commits = [
      commit("3", [{ filename: "a.ts", status: "modified", additions: 4, deletions: 1 }, { filename: "new.ts", previous_filename: "old.ts", status: "renamed", additions: 0, deletions: 0 }]),
      commit("2", [{ filename: "old.ts", status: "added", additions: 2, deletions: 0 }, { filename: "ignored.md", status: "added", additions: 9, deletions: 0 }]),
      commit("1", [{ filename: "a.ts", status: "added", additions: 7, deletions: 0 }]),
    ];
    const { churn, timeline } = buildHistory(files, commits);
    expect(churn).toEqual({ "a.ts": 2, "new.ts": 2 });
    expect(timeline.map((t) => t.sha)).toEqual(["1", "2", "3"]);
    expect(timeline[0].loc).toEqual({ "a.ts": 7 });
    expect(timeline[1].loc).toEqual({ "a.ts": 7, "new.ts": 2 });
    expect(timeline[2].loc).toEqual({ "a.ts": 10, "new.ts": 2 });
    expect(timeline[2].message).toBe("msg 3");
  });
});
