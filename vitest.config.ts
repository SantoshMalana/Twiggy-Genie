import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Only adds the "@/" import path that tsconfig.json and Next.js use, so tests can load page code.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
});
