import type { NextConfig } from "next";

const config: NextConfig = {
  // Argon2 is a compiled program, so it must be loaded as is and not bundled.
  serverExternalPackages: ["@node-rs/argon2"],
};

export default config;
