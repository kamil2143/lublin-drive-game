import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // NEXT_DIST_DIR pozwala zrobić build obok działającego `npm run dev` (bez nadpisywania .next)
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
