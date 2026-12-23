// Downloads the food photos listed in public/food/credits.json, at web size.
// Run from the project folder: node scripts/get-photos.mjs
// Photos already in public/food are skipped. To replace some after changing
// credits.json, name them: node scripts/get-photos.mjs rasmalai.webp jeera-rice.webp
// The photos are free under the Unsplash License: https://unsplash.com/license
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const photos = JSON.parse(readFileSync("public/food/credits.json", "utf8"));
const named = process.argv.slice(2);
const unknown = named.filter((file) => !photos.some((photo) => photo.file === file));
if (unknown.length) {
  console.log(`Not in credits.json: ${unknown.join(", ")}`);
  process.exit(1);
}

let fetched = 0;
for (const photo of photos) {
  const target = `public/food/${photo.file}`;
  if (named.length ? !named.includes(photo.file) : existsSync(target)) continue;
  const size = photo.file === "hero.webp" ? "w=1600&h=1100" : "w=640&h=480";
  const url = `${photo.image}?${size}&fit=crop&crop=entropy&fm=webp&q=70`;
  const response = await fetch(url);
  if (!response.ok) {
    console.log(`Could not get ${photo.file}: HTTP ${response.status}`);
    continue;
  }
  writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  fetched++;
  console.log(`${photo.file}  by ${photo.photographer}`);
}
const wanted = named.length || photos.length;
console.log(`\nDownloaded ${fetched} of ${wanted} photos.${named.length ? "" : " The rest were already there or failed."}`);
