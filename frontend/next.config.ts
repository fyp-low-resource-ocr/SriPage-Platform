import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    const backendUrl = process.env.BACKEND_INTERNAL_URL;
    const storageUrl = process.env.STORAGE_INTERNAL_URL;

    const rewrites = backendUrl
      ? [
          {
            source: "/api/jobs/:path*",
            destination: `${backendUrl}/jobs/:path*`,
          },
          {
            source: "/api/uploads/presign",
            destination: `${backendUrl}/uploads/presign`,
          },
        ]
      : [];

    if (storageUrl) {
      rewrites.push({
        source: "/api/storage/:bucket/:prefix(inputs|results)/:path+",
        destination: `${storageUrl}/:bucket/:prefix/:path+`,
      });
    }

    return rewrites;
  },
};

export default nextConfig;
