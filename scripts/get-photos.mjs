// Downloads the food photos listed in public/food/credits.json, at web size.
// Run once from the project folder: node scripts/get-photos.mjs
// The photos are free under the Unsplash License: https://unsplash.com/license
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const photos = JSON.parse(readFileSync("public/food/credits.json", "utf8"));
let fetched = 0;
for (const photo of photos) {
  const target = `public/food/${photo.file}`;
  if (existsSync(target)) continue;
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
console.log(`\nDownloaded ${fetched} photos. ${photos.length - fetched} were already there or failed.`);
