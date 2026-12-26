import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const formulaPath = new URL("../Formula/agenta.rb", import.meta.url);
const repository = "tenfyzhong/agenta";
const platforms = ["darwin-amd64", "darwin-arm64", "linux-amd64", "linux-arm64"];
const stablePath = "https://github.com/tenfyzhong/agenta/releases/download/";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

async function currentFormula() {
    return readFile(formulaPath, "utf8");
}

function nextTag(formula) {
    const previous = formula.match(/\/releases\/download\/v?(\d+)\.(\d+)\.(\d+)\//);
    if (!previous) return "v0.1.0";
    const [major, minor, patch] = previous.slice(1);
    return "v" + major + "." + minor + "." + (BigInt(patch) + 1n);
}

function releaseFixture(tag, overrides = {}) {
    const names = platforms.map(platform => "agenta-" + tag + "-" + platform + ".tar.gz");
    const base = stablePath + tag + "/";
    const archives = new Map(names.map(name => [name, Buffer.from("archive fixture: " + name)]));
    const manifest = names.filter(name => name !== overrides.missingChecksum)
        .map(name => sha256(archives.get(name)) + "  " + name).join("\n") + "\n";
    const assets = [...names, "SHA256SUMS"].filter(name => name !== overrides.missing)
        .map(name => ({ name, browser_download_url: name === overrides.invalidURL
            ? "https://example.invalid/" + name : base + name }));
    if (overrides.duplicateAsset) assets.push(assets[0]);

    const requests = [];
    return {
        archives, base, names, requests,
        async request(url) {
            requests.push(url);
            if (url === "https://api.github.com/repos/" + repository + "/releases/tags/" + tag) {
                return new Response(JSON.stringify({
                    tag_name: overrides.tagName ?? tag,
                    draft: overrides.draft ?? false,
                    prerelease: overrides.prerelease ?? false,
                    assets,
                }));
            }
            if (url === base + "SHA256SUMS") return new Response(manifest + (overrides.duplicateChecksum ? manifest : ""));
            const name = url.slice(base.length);
            if (url.startsWith(base) && archives.has(name)) {
                return new Response(name === overrides.corrupt ? "changed bytes" : archives.get(name));
            }
            throw new Error("Unexpected request " + url);
        },
    };
}

test("Agenta formula builds HEAD and checks version and data paths without starting the bus", async () => {
    const formula = await currentFormula();
    assert.match(formula, /url "https:\/\/github.com\/tenfyzhong\/agenta.git", branch: "main"/);
    assert.match(formula, /depends_on "go" => :build/);
    assert.match(formula, /-X main.version=dev/);
    assert.match(formula, /\.\/cmd\/agenta/);
    assert.match(formula, /bin\.install "agenta"/);
    assert.match(formula, /bin\}\/agenta version/);
    assert.match(formula, /bin\}\/agenta paths/);
    assert.doesNotMatch(formula, /\bservice do\b|\bbin\}\/agenta (serve|call|mcp)\b/);
});

test("validates all release binaries, preserves the install recipe, and can be rerun", async () => {
    const { prepareUpdate } = await import("../scripts/update-agenta.mjs");
    const formula = await currentFormula();
    for (const tag of [nextTag(formula), nextTag(formula).slice(1)]) {
        const fixture = releaseFixture(tag);
        const result = await prepareUpdate(formula, { tag, request: fixture.request });
        assert.equal(result.tag, tag);
        assert.equal(result.version, tag.replace(/^v/, ""));
        assert.equal(result.changed, true);
        assert.deepEqual(fixture.requests.slice(0, 2), [
            "https://api.github.com/repos/" + repository + "/releases/tags/" + tag,
            fixture.base + "SHA256SUMS",
        ]);
        assert.deepEqual(fixture.requests.slice(2).sort(), fixture.names.map(name => fixture.base + name).sort());
        for (const [name, bytes] of fixture.archives) {
            assert.ok(result.formula.includes(fixture.base + name));
            assert.ok(result.formula.includes(sha256(bytes)));
        }
        const recipe = text => text.replace(/^  # BEGIN AGENTA RELEASE\n[\s\S]*?^  # END AGENTA RELEASE\n/m, "");
        assert.equal(recipe(result.formula), recipe(formula));
        const again = await prepareUpdate(result.formula, { tag, request: fixture.request });
        assert.equal(again.changed, false);

        const bump = nextTag(result.formula);
        const upgraded = await prepareUpdate(result.formula, { tag: bump, request: releaseFixture(bump).request });
        assert.equal(upgraded.tag, bump);
        assert.ok(upgraded.changed);
        assert.ok(!upgraded.formula.includes(fixture.base));

        await assert.rejects(prepareUpdate(result.formula, { tag: "v0.0.0", request: releaseFixture("v0.0.0").request }),
            /Refusing downgrade/);
    }
});

test("validates release metadata and full archive contents before updating the formula file", async t => {
    const { updateFile } = await import("../scripts/update-agenta.mjs");
    const original = await currentFormula();
    const tag = nextTag(original);
    const firstArchive = "agenta-" + tag + "-darwin-amd64.tar.gz";
    const directory = await mkdtemp(join(tmpdir(), "agenta-updater-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, "agenta.rb");
    await writeFile(path, original);
    for (const [overrides, error] of [
        [{ tagName: tag.slice(1) }, /Requested release tag/],
        [{ draft: true }, /published stable release/],
        [{ prerelease: true }, /published stable release/],
        [{ missing: firstArchive }, /Missing release asset/],
        [{ missing: "SHA256SUMS" }, /Missing release asset/],
        [{ duplicateAsset: true }, /Duplicate release asset/],
        [{ missingChecksum: firstArchive }, /Missing checksum/],
        [{ duplicateChecksum: true }, /Duplicate checksum/],
        [{ invalidURL: firstArchive }, /Unexpected asset URL/],
        [{ corrupt: firstArchive }, /Checksum mismatch/],
    ]) {
        await assert.rejects(updateFile(path, { tag, request: releaseFixture(tag, overrides).request }), error);
        assert.equal(await readFile(path, "utf8"), original);
    }
    const fixture = releaseFixture(tag);
    const result = await updateFile(path, { tag, request: fixture.request });
    assert.equal(await readFile(path, "utf8"), result.formula);
});

test("rejects unsafe tags and an unexpected formula layout before any API request", async () => {
    const { prepareUpdate } = await import("../scripts/update-agenta.mjs");
    const formula = await currentFormula();
    const request = () => assert.fail("unexpected network access");
    for (const tag of ["", "main", "01.2.3", "v1.0.0-rc.1", "v1.0.0/../", "$(uname)"]) {
        await assert.rejects(prepareUpdate(formula, { tag, request }), /Invalid release tag/);
    }
    await assert.rejects(prepareUpdate("class Agenta < Formula\nend\n", { tag: "v0.1.0", request }),
        /Unexpected Formula release block/);
});

const hasHomebrew = spawnSync("brew", ["--version"], { encoding: "utf8" }).status === 0;

async function assertHomebrewPlatforms(t, released, fixture) {
    const { tag } = released;
    const directory = await mkdtemp(join(tmpdir(), "agenta-formula-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, "agenta.rb");
    await writeFile(path, released.formula);
    const ruby = [
        'require "formulary"',
        'require "simulate_system"',
        "[:sonoma, :linux].each do |os|",
        "  [:intel, :arm].each do |arch|",
        "    Homebrew::SimulateSystem.with(os: os, arch: arch) do",
        "      Formulary.clear_cache",
        '      formula = Formulary.from_contents("agenta", Pathname(ARGV.fetch(0)), File.read(ARGV.fetch(0)))',
        "      puts JSON.generate(os: os, arch: arch, url: formula.stable.url, version: formula.stable.version.to_s,",
        "                         head: formula.head.url, head_deps: formula.head.deps.map(&:name),",
        "                         stable_deps: formula.stable.deps.map(&:name))",
        "    end",
        "  end",
        "end",
    ].join("\n");
    const result = spawnSync("brew", ["ruby", "-e", ruby, path], {
        encoding: "utf8", timeout: 90_000,
        env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: "1" },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const variants = result.stdout.trim().split("\n").map(line => JSON.parse(line));
    assert.equal(variants.length, 4);
    for (const variant of variants) {
        const os = variant.os === "linux" ? "linux" : "darwin";
        const arch = variant.arch === "intel" ? "amd64" : "arm64";
        assert.equal(variant.url, fixture.base + "agenta-" + tag + "-" + os + "-" + arch + ".tar.gz");
        assert.equal(variant.version, released.version);
        assert.equal(variant.head, "https://github.com/tenfyzhong/agenta.git");
        assert.deepEqual(variant.head_deps, ["go"]);
        assert.deepEqual(variant.stable_deps, []);
    }
}

test("Homebrew selects the correct stable archive and preserves the HEAD recipe on every platform", {
    skip: !hasHomebrew,
    timeout: 120_000,
}, async t => {
    const { prepareUpdate } = await import("../scripts/update-agenta.mjs");
    const formula = await currentFormula();
    const tag = nextTag(formula);
    const fixture = releaseFixture(tag);
    const released = await prepareUpdate(formula, { tag, request: fixture.request });
    await assertHomebrewPlatforms(t, released, fixture);
});

test("generates the stable formula from a local release distribution", {
    skip: !process.env.AGENTA_RELEASE_DIR,
    timeout: 120_000,
}, async t => {
    const dir = process.env.AGENTA_RELEASE_DIR;
    const tag = process.env.AGENTA_TAG;
    assert.ok(tag, "Set AGENTA_TAG to the version used to build the local release");
    const { prepareUpdate } = await import("../scripts/update-agenta.mjs");
    const fixture = releaseFixture(tag);
    const files = new Set([...fixture.names, "SHA256SUMS"]);
    const request = async url => {
        if (url.startsWith(fixture.base)) {
            const file = url.slice(fixture.base.length);
            assert.ok(files.has(file), "Unexpected distribution asset " + file);
            return new Response(await readFile(join(dir, file)));
        }
        return fixture.request(url);
    };
    const result = await prepareUpdate(await currentFormula(), { tag, request });
    assert.equal(result.tag, tag);
    for (const name of fixture.names) {
        const path = join(dir, name);
        const digest = sha256(await readFile(path));
        assert.ok(result.formula.includes('url "' + fixture.base + name + '"\n      sha256 "' + digest + '"'));
        const listing = spawnSync("tar", ["-tzf", path], { encoding: "utf8", timeout: 30_000 });
        assert.equal(listing.status, 0, listing.stderr);
        assert.deepEqual(listing.stdout.trim().split("\n").sort(), ["LICENSE", "README.md", "agenta"]);
    }
    if (!hasHomebrew) return;
    await assertHomebrewPlatforms(t, result, fixture);

    // Exercise the native install and test blocks without linking a Homebrew keg.
    const stage = await mkdtemp(join(tmpdir(), "agenta-native-formula-"));
    t.after(() => rm(stage, { recursive: true, force: true }));
    const platform = process.platform + "-" + (process.arch === "x64" ? "amd64" : process.arch);
    const archive = join(dir, "agenta-" + tag + "-" + platform + ".tar.gz");
    const unpack = spawnSync("tar", ["-xzf", archive, "-C", stage, "agenta"], { encoding: "utf8" });
    assert.equal(unpack.status, 0, unpack.stderr);
    await writeFile(join(stage, "agenta.rb"), result.formula);
    const install = spawnSync("brew", ["ruby", "-e", `
        require "formulary"
        require "formula_assertions"
        stage = Pathname(ARGV.fetch(0)).realpath
        Dir.chdir(stage)
        path = stage/"agenta.rb"
        formula = Formulary.from_contents("agenta", path, path.read)
        formula.define_singleton_method(:prefix) { stage/"prefix" }
        formula.define_singleton_method(:testpath) { stage }
        formula.extend(Homebrew::Assertions)
        formula.install
        formula.test
    `, stage], {
        encoding: "utf8", timeout: 30_000,
        env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: "1" },
    });
    assert.equal(install.status, 0, install.stdout + install.stderr);
});
