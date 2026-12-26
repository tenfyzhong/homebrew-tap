import { createHash } from "node:crypto";
import { appendFile, readFile, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const sourceBase = "https://github.com/tenfyzhong/agenta/archive/refs/tags/";
const releaseBlock = /^(  # BEGIN AGENTA RELEASE\n)([\s\S]*?)^(  # END AGENTA RELEASE)$/gm;
const sourceSpec = /^  url "https:\/\/github\.com\/tenfyzhong\/agenta\/archive\/refs\/tags\/([^/]+)\.tar\.gz"\n  sha256 "[a-f0-9]{64}"\n$/;
const bottleBlock = /^  bottle do\n[\s\S]*?^  end\n\n?/gm;

function normalizeTag(tag) {
    if (!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?![\s\S])/.test(tag)) {
        throw new Error("Invalid release tag: " + tag + ". Use X.Y.Z or vX.Y.Z.");
    }
    return tag.replace(/^v/, "");
}

function existingVersion(block) {
    if (block === "") return null;
    const current = block.match(sourceSpec);
    if (!current) throw new Error("Unexpected Formula release block");
    return normalizeTag(current[1]);
}

function ensureUpgrade(current, next) {
    if (!current) return;
    const oldParts = current.split(".").map(BigInt);
    const newParts = next.split(".").map(BigInt);
    for (let i = 0; i < 3; i++) {
        if (newParts[i] < oldParts[i]) throw new Error("Refusing downgrade from " + current + " to " + next);
        if (newParts[i] > oldParts[i]) break;
    }
}

async function requestGitHub(url) {
    return fetch(url, {
        headers: { "User-Agent": "homebrew-tap-agenta-updater" },
        signal: AbortSignal.timeout(300_000),
    });
}

async function sourceChecksum(request, url) {
    const response = await request(url);
    if (!response.ok) throw new Error("Download failed (" + response.status + "): " + url);
    if (!response.body) throw new Error("Empty source archive: " + url);
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        hash.update(chunk);
    }
    if (!size) throw new Error("Empty source archive: " + url);
    return hash.digest("hex");
}

export async function prepareUpdate(formula, { tag = "", request = requestGitHub } = {}) {
    const version = normalizeTag(tag);
    const matches = [...formula.matchAll(releaseBlock)];
    if (matches.length !== 1) throw new Error("Unexpected Formula release block");
    const [match, opening, currentBlock, closing] = matches[0];
    ensureUpgrade(existingVersion(currentBlock), version);

    const bottleCount = [...formula.matchAll(/^  bottle do$/gm)].length;
    if (bottleCount > 1 || [...formula.matchAll(bottleBlock)].length !== bottleCount) {
        throw new Error("Unexpected Formula bottle block");
    }

    const url = sourceBase + tag + ".tar.gz";
    const checksum = await sourceChecksum(request, url);
    const source = '  url "' + url + '"\n  sha256 "' + checksum + '"\n';
    const updated = formula.replace(match, () => opening + source + closing).replace(bottleBlock, "");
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
        console.log((result.changed ? "Prepared" : "Already current:") + " Agenta " + result.tag);
        if (process.env.GITHUB_OUTPUT) {
            await appendFile(process.env.GITHUB_OUTPUT,
                "version=" + result.version + "\ntag=" + result.tag + "\nchanged=" + result.changed + "\n");
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
