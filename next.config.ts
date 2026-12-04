import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Marketplace thumbnails come from several CDNs; we render them with plain <img>.
  reactStrictMode: true,
};

export default nextConfig;
