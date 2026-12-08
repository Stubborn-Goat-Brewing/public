// Reuse the same artwork for the X/Twitter card as the Open Graph image.
// Route segment config like `runtime` must be declared literally, not re-exported.
export const runtime = "nodejs"
export { alt, size, contentType, default } from "./opengraph-image"
