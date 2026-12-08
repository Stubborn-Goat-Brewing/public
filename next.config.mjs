/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  // The v0 preview proxy forwards requests with an `x-forwarded-host` that
  // differs from the browser's `origin`, which Next's Server Actions CSRF
  // check rejects. Allow those preview origins in development only.
  ...(process.env.NODE_ENV === "development" && {
    experimental: {
      serverActions: {
        allowedOrigins: ["*.v0.build", "*.vusercontent.net", "*.vercel.run", "localhost:3000"],
      },
    },
  }),
  images: {
    // Enable Next.js image optimization (AVIF/WebP) to improve LCP, a Core Web Vital.
    formats: ["image/avif", "image/webp"],
  },
  async redirects() {
    return [
      // The single /menu page was split into /drinks and /food. Preserve the
      // old URL (indexed by Google, linked externally) by pointing it at the
      // new drinks page, which carries the full menu structured data.
      { source: "/menu", destination: "/drinks", permanent: true },
    ]
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ]
  },
}

export default nextConfig
