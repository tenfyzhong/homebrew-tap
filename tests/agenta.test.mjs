import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { prepareUpdate, updateFile } from "../scripts/update-agenta.mjs";

const formulaPath = new URL("../Formula/agenta.rb", import.meta.url);
const sourceBase = "https://github.com/tenfyzhong/agenta/archive/refs/tags/";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

const originalFormula = () => readFile(formulaPath, "utf8");

function nextTag(formula) {
    const previous = formula.match(/\/archive\/refs\/tags\/v?(\d+)\.(\d+)\.(\d+)\.tar\.gz/);
    if (!previous) return "v0.1.0";
    const [major, minor, patch] = previous.slice(1);
    return "v" + major + "." + minor + "." + (BigInt(patch) + 1n);
}

function sourceFixture(tag) {
    const url = sourceBase + tag + ".tar.gz";
    const bytes = Buffer.from("Agenta tagged source archive fixture for " + tag);
    const requests = [];
    return {
        url, bytes, requests,
        request: async address => {
            requests.push(address);
            assert.equal(address, url);
            return new Response(bytes);
        },
    };
}

function withBottle(formula, tag) {
    return formula.replace('  license "MIT"\n', `  license "MIT"

  bottle do
    root_url "https://github.com/tenfyzhong/agenta/releases/download/${tag}"
    sha256 cellar: :any_skip_relocation, arm64_sequoia: "${"1".repeat(64)}"
  end
`);
}

test("prepares the tagged source recipe and removes obsolete bottles", async () => {
    const current = await originalFormula();
    const service = current.match(/^  service do\n[\s\S]*?^  end$/m)?.[0];
    assert.ok(service, "the formula defines an Agenta service");
    const base = current.replace(/^  bottle do\n[\s\S]*?^  end\n\n?/m, "");
    const tag = nextTag(base);
    for (const spelling of [tag, tag.slice(1)]) {
        const fixture = sourceFixture(spelling);
        const result = await prepareUpdate(base, { tag: spelling, request: fixture.request });
        assert.equal(result.tag, spelling);
        assert.equal(result.version, tag.slice(1));
        assert.equal(result.changed, true);
        assert.deepEqual(fixture.requests, [fixture.url]);
        assert.ok(result.formula.includes('  url "' + fixture.url + '"\n  sha256 "' + sha256(fixture.bytes) + '"'));
        assert.match(result.formula, /head "https:\/\/github.com\/tenfyzhong\/agenta.git", branch: "main"/);
        assert.match(result.formula, /depends_on "go" => :build/);
        assert.match(result.formula, /std_go_args\(output: bin\/"agenta", ldflags: .*main\.version=/);
        const next = nextTag(result.formula);
        const nextSource = sourceFixture(next);
        const bumped = await prepareUpdate(withBottle(result.formula, spelling), {
            tag: next, request: nextSource.request,
        });
        assert.ok(bumped.formula.includes(nextSource.url));
        assert.ok(!bumped.formula.includes(fixture.url));
        assert.doesNotMatch(bumped.formula, /^  bottle do$/m);
        assert.ok(bumped.formula.includes(service), "release updates preserve the service definition");
        const retry = await prepareUpdate(bumped.formula, { tag: next, request: nextSource.request });
        assert.equal(retry.changed, false);
        const sameRelease = await prepareUpdate(withBottle(bumped.formula, next), {
            tag: next, request: nextSource.request,
        });
        assert.equal(sameRelease.formula, bumped.formula);
    }
});

test("rejects invalid tags, downgrades and malformed formulas before fetching source", async () => {
    const current = await originalFormula();
    const request = () => assert.fail("unexpected network access");
    for (const tag of ["", "main", "01.2.3", "v1.0.0-rc.1", "v1.0.0/../", "v1.0.0\n", "$(uname)"]) {
        await assert.rejects(prepareUpdate(current, { tag, request }), /Invalid release tag/);
    }
    await assert.rejects(prepareUpdate("class Agenta < Formula\nend\n", { tag: "v0.1.0", request }),
        /Unexpected Formula release block/);
    const tag = nextTag(current);
    const valid = await prepareUpdate(current, { tag, request: sourceFixture(tag).request });
    await assert.rejects(prepareUpdate(valid.formula, { tag: "v0.0.0", request }), /Refusing downgrade/);
    const bad = valid.formula.replace(sourceBase, "https://example.invalid/");
    await assert.rejects(prepareUpdate(bad, { tag, request }), /Unexpected Formula release block/);
    const repeatedBottle = withBottle(withBottle(valid.formula, tag), tag);
    await assert.rejects(prepareUpdate(repeatedBottle, { tag, request }), /Unexpected Formula bottle block/);
});

test("only changes the formula after successfully downloading the source", async t => {
    const directory = await mkdtemp(join(tmpdir(), "agenta-updater-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, "agenta.rb");
    const original = await originalFormula();
    await writeFile(path, original);
    const tag = nextTag(original);
    await assert.rejects(updateFile(path, { tag, request: async () => new Response(null, { status: 404 }) }),
        /Download failed \(404\)/);
    await assert.rejects(updateFile(path, { tag, request: async () => new Response(new Uint8Array()) }),
        /Empty source archive/);
    assert.equal(await readFile(path, "utf8"), original);
    const result = await updateFile(path, { tag, request: sourceFixture(tag).request });
    assert.equal(await readFile(path, "utf8"), result.formula);
});

const hasHomebrew = spawnSync("brew", ["--version"], { encoding: "utf8" }).status === 0;

function brewRuby(code, args, env) {
    const result = spawnSync("brew", ["ruby", "-e", code, ...args], {
        encoding: "utf8",
        timeout: 60_000,
        env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_AGENTA_LOCAL_ARCHIVE: "", ...env },
    });
    assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
    return result.stdout;
}

test("Homebrew loads source, HEAD and local archive formulas with the correct dependencies", {
    skip: !hasHomebrew,
    timeout: 120_000,
}, async t => {
    const directory = await mkdtemp(join(tmpdir(), "agenta-formula-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, "agenta.rb");
    const current = await originalFormula();
    const tag = nextTag(current);
    const fixture = sourceFixture(tag);
    const released = await prepareUpdate(current, { tag, request: fixture.request });
    await writeFile(path, released.formula);
    const archive = join(directory, "local % archive#.tar.gz");
    const archiveBytes = Buffer.from("local archive fixture");
    await writeFile(archive, archiveBytes);
    const ruby = `
        require "formulary"
        path = Pathname(ARGV.fetch(0))
        formula = Formulary.from_contents("agenta", path, path.read)
        puts JSON.generate(url: formula.stable.url, version: formula.stable.version.to_s,
                           checksum: formula.stable.checksum.to_s, head: formula.head&.url,
                           deps: formula.stable.deps.map { |dep| [dep.name, dep.build?] },
                           head_deps: formula.head&.deps&.map { |dep| [dep.name, dep.build?] })
    `;
    const remoteConfig = {
        url: fixture.url,
        version: released.version,
        checksum: sha256(fixture.bytes),
        head: "https://github.com/tenfyzhong/agenta.git",
        deps: [["go", true]],
        head_deps: [["go", true]],
    };
    const localConfig = {
        url: pathToFileURL(archive).href,
        version: "0.0.0-local." + sha256(archiveBytes).slice(0, 12),
        checksum: sha256(archiveBytes),
        head: null,
        deps: [],
        head_deps: null,
    };
    assert.deepEqual(JSON.parse(brewRuby(ruby, [path])), remoteConfig);
    assert.deepEqual(JSON.parse(brewRuby(ruby, [path], { HOMEBREW_AGENTA_LOCAL_ARCHIVE: archive })), localConfig);

    const keg = join(directory, "keg");
    await mkdir(join(keg, ".brew"), { recursive: true });
    await mkdir(join(keg, "share", "agenta"), { recursive: true });
    const installed = join(keg, ".brew", "agenta.rb");
    await writeFile(installed, released.formula);
    await writeFile(join(keg, "share", "agenta", "agenta-local.json"),
        JSON.stringify({ archive, sha256: localConfig.checksum }));
    await rm(archive);
    assert.deepEqual(JSON.parse(brewRuby(ruby, [installed])), localConfig);
});

test("Homebrew installs completions from the packaged CLI and accepts older builds", {
    skip: !hasHomebrew,
    timeout: 120_000,
}, async t => {
    const directory = await mkdtemp(join(tmpdir(), "agenta-completions-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const archive = join(directory, "local.tar.gz");
    await writeFile(archive, "local archive fixture");
    const ruby = `
        require "formulary"
        path = Pathname(ARGV.fetch(0))
        formula = Formulary.from_contents("agenta", path, path.read)
        root = Pathname(ARGV.fetch(1))
        formula.define_singleton_method(:prefix) { |*| root/"keg" }
        formula.pkgshare.mkpath
        Dir.chdir(root) { formula.install }
    `;
    for (const legacy of [false, true]) {
        const root = join(directory, legacy ? "legacy" : "current");
        await mkdir(root);
        const binary = !legacy && process.env.AGENTA_TEST_BINARY;
        if (binary) {
            await copyFile(binary, join(root, "agenta"));
        } else {
            await writeFile(join(root, "agenta"), `#!/bin/sh
case "$1" in
    help) echo "  agenta ${legacy ? "version" : "completion <bash|zsh|fish>"}" ;;
    completion) ${legacy ? "exit 1" : 'echo "complete $2"'} ;;
    *) exit 1 ;;
esac
`, { mode: 0o755 });
        }
        brewRuby(ruby, [fileURLToPath(formulaPath), root], { HOMEBREW_AGENTA_LOCAL_ARCHIVE: archive });
        for (const [shell, file] of [
            ["bash", "etc/bash_completion.d/agenta"],
            ["zsh", "share/zsh/site-functions/_agenta"],
            ["fish", "share/fish/vendor_completions.d/agenta.fish"],
        ]) {
            const script = readFile(join(root, "keg", file), "utf8");
            if (legacy) {
                await assert.rejects(script, { code: "ENOENT" });
            } else {
                const expected = binary
                    ? spawnSync(binary, ["completion", shell], { encoding: "utf8" }).stdout
                    : "complete " + shell + "\n";
                assert.ok(expected);
                assert.equal(await script, expected);
            }
        }
    }
});

test("Homebrew generates login service files for the foreground Agenta daemon", {
    skip: !hasHomebrew,
    timeout: 60_000,
}, async t => {
    const directory = await mkdtemp(join(tmpdir(), "agenta-service-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const ruby = `
        require "formulary"
        require "plist"
        path = Pathname(ARGV.fetch(0))
        formula = Formulary.from_contents("agenta", path, path.read)
        service = formula.service
        raise "No Agenta service registered" unless service&.command?
        puts JSON.generate(homebrew_prefix: HOMEBREW_PREFIX, home: Dir.home, opt_bin: formula.opt_bin.to_s,
                           plist: Plist.parse_xml(service.to_plist), unit: service.to_systemd_unit)
    `;
    const config = JSON.parse(brewRuby(ruby, [fileURLToPath(formulaPath)], {
        HOMEBREW_USER_CONFIG_HOME: directory,
    }));
    const executable = join(config.opt_bin, "agenta");
    const stdout = join(config.homebrew_prefix, "var", "log", "agenta.log");
    const stderr = join(config.homebrew_prefix, "var", "log", "agenta.err.log");
    const path = config.plist.EnvironmentVariables.PATH.split(":");
    assert.match(config.plist.Label, /^(?:sh\.brew|homebrew\.mxcl)\.agenta$/);
    assert.deepEqual(config.plist.ProgramArguments, [executable, "serve"]);
    assert.equal(config.plist.RunAtLoad, true);
    assert.equal(config.plist.KeepAlive, true);
    assert.equal(config.plist.StandardOutPath, stdout);
    assert.equal(config.plist.StandardErrorPath, stderr);
    assert.ok(path.includes(join(config.homebrew_prefix, "bin")));
    assert.ok(path.includes(join(config.home, ".local", "bin")));
    assert.ok(path.includes("/usr/bin"));

    const unit = config.unit.split("\n");
    assert.ok(unit.includes('ExecStart="' + executable + '" "serve"'));
    assert.ok(unit.includes("WantedBy=default.target"));
    assert.ok(unit.includes("Restart=on-failure"));
    assert.ok(unit.includes('Environment="PATH=' + path.join(":") + '"'));
    assert.ok(unit.includes("StandardOutput=append:" + stdout));
    assert.ok(unit.includes("StandardError=append:" + stderr));
});
