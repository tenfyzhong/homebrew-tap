import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const formula = new URL("../Formula/cntrace.rb", import.meta.url);

test("cntrace pins a stable source and installs all three completions", async () => {
    const source = await readFile(formula, "utf8");
    const release = source.match(/url "https:\/\/github\.com\/tenfyzhong\/cntrace\/archive\/refs\/tags\/(\d+\.\d+\.\d+)\.tar\.gz"\n  sha256 "[a-f0-9]{64}"/);
    assert.ok(release, "expected a checksummed source tag");
    assert.match(source, /depends_on "rust" => :build/);
    for (const shell of ["bash", "zsh", "fish"]) {
        assert.ok(source.includes(shell + "_completion"), "missing completion for " + shell);
    }
    if (source.includes("bottle do")) {
        assert.ok(source.includes('root_url "https://github.com/tenfyzhong/cntrace/releases/download/' + release[1] + '"'));
    }
});
