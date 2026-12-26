import { test } from "node:test";
import assert from "node:assert/strict";
import { selectProjects, loadProjects } from "../src/projects.ts";
const repo = (name, extra = {}) => ({
    name,
    private: false,
    archived: false,
    fork: false,
    ...extra,
});
test("recent public projects have stable icons and ignore malformed, profile, private, archived and fork entries", () => {
    const data = [
        null,
        repo("iFlex0x"),
        repo(".."),
        repo("a/b"),
        repo("private", { private: true }),
        repo("old", { archived: true }),
        repo("fork", { fork: true }),
        repo("APTStudio"),
        repo("aptstudio"),
        repo("Fresh", { description: null, language: "Go" }),
        repo("mystery"),
        repo("iflex0x.com"),
    ];
    assert.deepEqual(
        selectProjects(data).map((p) => [p.repo, p.icon]),
        [
            ["APTStudio", "box"],
            ["Fresh", "repo"],
            ["mystery", "repo"],
        ],
    );
    assert.equal(selectProjects(data)[1].summary, "Go project");
    assert.deepEqual(selectProjects([]), []);
});
test("build falls back only if GitHub is unavailable", async (t) => {
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
    assert.equal((await loadProjects()).length, 3);
});
