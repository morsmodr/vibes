// Run "node checks/cliff.mjs" from watershed/ after npm ci. The local
// look page freezes the simulation. Drop &cliff for the balanced control.
// Cliff Side by James Ray Cock, Dario Barresi and Jenelle van Heerden
// https://polyhaven.com/a/cliff_side (CC0, https://polyhaven.com/license)
// Keep the original 4K maps out of both the game and production builds.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";

const publicDir = resolve("node_modules/.cache/left-bank");
const source = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/4k/cliff_side/";
const maps = {
  arm: "980a109f6ec71b5b7001b4922c49a5f2fefbc7d88ecd8c27859d9e089848428c",
  diff: "234d1b7e9b9e62bdaf792d69ba883d0a51276678a6d2e9e2f498cdd737b3f044",
  disp: "3f0ce7d94815543c4bd394ee04b483ed7e451d1dd8b4c9914710b218723f9eb8",
  nor_gl: "7d8d9a4f7c4ffe19a91e7ff34575688e7837413a834ee677726bea452995a5e1",
};
await mkdir(resolve(publicDir, "scan"), { recursive: true });
for (const [name, hash] of Object.entries(maps)) {
  const path = resolve(publicDir, "scan", name + ".jpg");
  const matches = (data) => createHash("sha256").update(data).digest("hex") === hash;
  const local = await readFile(path).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (local && matches(local)) continue;
  const response = await fetch(source + "cliff_side_" + name + "_4k.jpg");
  if (!response.ok) throw new Error(response.status + " fetching " + name);
  const image = new Uint8Array(await response.arrayBuffer());
  if (!matches(image)) throw new Error("Unexpected Cliff Side map " + name);
  await writeFile(path, image);
}

const server = await createServer({ publicDir, server: { host: "127.0.0.1" } });
await server.listen();
console.log(server.resolvedUrls.local[0] + "look.html?landscape=basin&seed=42&detail=balanced&cliff&still&shot=bank");
