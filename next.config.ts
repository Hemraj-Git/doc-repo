import type { NextConfig } from "next";

// Institute logos live in Supabase's public "branding" bucket. Serving them through the image
// optimiser resizes them to the size shown (a 1141px PNG becomes a small WebP) and caches them.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");

const nextConfig: NextConfig = {
  images: {
    remotePatterns: supabaseUrl ? [new URL(`${supabaseUrl}/storage/v1/object/public/branding/**`)] : [],
  },
};

export default nextConfig;
