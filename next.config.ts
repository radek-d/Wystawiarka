import type { NextConfig } from "next";

// Panel jest w całości per użytkownik i konto, więc strony renderują się dynamicznie (bez cacheComponents).
const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/ai/**": ["./message.txt"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
