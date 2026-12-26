import { createHash } from "node:crypto";
import { appendFile, readFile, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = "tenfyzhong/agenta";
const releaseBase = "https://github.com/" + repository + "/releases/download/";
const releaseBlock = /^(  # BEGIN AGENTA RELEASE\n)([\s\S]*?)^(  # END AGENTA RELEASE)$/gm;
const platforms = ["darwin-amd64", "darwin-arm64", "linux-amd64", "linux-arm64"];
const manifestName = "SHA256SUMS";

function normalizeTag(tag) {
    if (!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) {
        throw new Error("Invalid release tag: " + tag + ". Use X.Y.Z or vX.Y.Z.");
    }
    return tag.replace(/^v/, "");
}

function existingVersion(block) {
    if (block === "") return null;
    const current = block.match(/^ {6}url "https:\/\/github\.com\/tenfyzhong\/agenta\/releases\/download\/([^/]+)\/agenta-\1-darwin-amd64\.tar\.gz"$/m);
    if (!current) throw new Error("Unexpected Formula release block");
    return normalizeTag(current[1]);
}

function ensureUpgrade(current, next) {
    if (!current) return;
    const oldParts = current.split(".").map(BigInt);
    const newParts = next.split(".").map(BigInt);
    for (let i = 0; i < oldParts.length; i++) {
        if (newParts[i] < oldParts[i]) {
            throw new Error("Refusing downgrade from " + current + " to " + next);
        }
        if (newParts[i] > oldParts[i]) break;
    }
}

async function requestGitHub(url) {
    console.log("Fetching " + url);
    const headers = { "User-Agent": "homebrew-tap-agenta-updater" };
    if (url.startsWith("https://api.github.com/")) {
        headers.Accept = "application/vnd.github+json";
        if (process.env.GH_TOKEN) headers.Authorization = "Bearer " + process.env.GH_TOKEN;
    }
    return fetch(url, { headers, signal: AbortSignal.timeout(300_000) });
}

async function download(request, url) {
    const response = await request(url);
    if (!response.ok) throw new Error("Download failed (" + response.status + "): " + url);
    return response;
}

function assetURL(release, base, name) {
    const matches = release.assets.filter(asset => asset.name === name);
    if (matches.length === 0) throw new Error("Missing release asset: " + name);
    if (matches.length > 1) throw new Error("Duplicate release asset: " + name);
    if (matches[0].browser_download_url !== base + name) throw new Error("Unexpected asset URL: " + name);
    return matches[0].browser_download_url;
}

function parseManifest(text) {
    const checksums = new Map();
    for (const line of text.trim().split(/\r?\n/)) {
        const match = line.match(/^([a-f0-9]{64})\s+\*?(\S+)$/);
        if (!match) throw new Error("Invalid checksum manifest");
        const [, digest, name] = match;
        if (checksums.has(name)) throw new Error("Duplicate checksum: " + name);
        checksums.set(name, digest);
    }
    return checksums;
}

function archiveName(tag, platform) {
    return "agenta-" + tag + "-" + platform + ".tar.gz";
}

function renderAssets(tag, urls, checksums) {
    const systems = [["macos", "darwin"], ["linux", "linux"]];
    return systems.map(([system, os]) => {
        const archives = [["arm", "arm64"], ["intel", "amd64"]].map(([cpu, arch]) => {
            const name = archiveName(tag, os + "-" + arch);
            return [
                "    on_" + cpu + " do",
                '      url "' + urls.get(name) + '"',
                '      sha256 "' + checksums.get(name) + '"',
                "    end",
            ].join("\n");
        });
        return "  on_" + system + " do\n" + archives.join("\n\n") + "\n  end\n";
    }).join("\n");
}

export async function prepareUpdate(formula, { tag = "", request = requestGitHub } = {}) {
    const version = normalizeTag(tag);
    const matches = [...formula.matchAll(releaseBlock)];
    if (matches.length !== 1) throw new Error("Unexpected Formula release block");
    const [match, opening, currentBlock, closing] = matches[0];
    ensureUpgrade(existingVersion(currentBlock), version);

    const endpoint = "https://api.github.com/repos/" + repository + "/releases/tags/" + tag;
    const release = await (await download(request, endpoint)).json();
    if (release.tag_name !== tag) throw new Error("Requested release tag does not match the response");
    if (release.draft !== false || release.prerelease !== false) {
        throw new Error("Expected a published stable release");
    }
    const base = releaseBase + tag + "/";
    const names = platforms.map(platform => archiveName(tag, platform));
    const urls = new Map(names.map(name => [name, assetURL(release, base, name)]));
    const manifest = await download(request, assetURL(release, base, manifestName));
    const checksums = parseManifest(await manifest.text());
    for (const [name, url] of urls) {
        const expected = checksums.get(name);
        if (!expected) throw new Error("Missing checksum: " + name);
        const response = await download(request, url);
        const hash = createHash("sha256");
        for await (const chunk of response.body) hash.update(chunk);
        if (hash.digest("hex") !== expected) throw new Error("Checksum mismatch: " + name);
    }

    const updated = formula.replace(match, () => opening + renderAssets(tag, urls, checksums) + closing);
    return { formula: updated, version, tag, changed: updated !== formula };
}

export async function updateFile(path, options) {
    const result = await prepareUpdate(await readFile(path, "utf8"), options);
    if (result.changed) {
        const temporary = path + "." + process.pid + ".tmp";
        await writeFile(temporary, result.formula, { flag: "wx" });
        try {
            await rename(temporary, path);
        } finally {
            await rm(temporary, { force: true });
        }
    }
    return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const path = fileURLToPath(new URL("../Formula/agenta.rb", import.meta.url));
        const result = await updateFile(path, { tag: process.env.AGENTA_TAG });
        console.log((result.changed ? "Updated" : "Already current:") + " Agenta " + result.tag);
        if (process.env.GITHUB_OUTPUT) {
            await appendFile(process.env.GITHUB_OUTPUT,
                "version=" + result.version + "\ntag=" + result.tag + "\nchanged=" + result.changed + "\n");
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
