import { mergeConfig } from "vite";
import galleryConfig from "../../../../vite.gallery.config.ts";
import { galleryPageActions } from "./gallery-plugin.ts";

// Only this gallery supplies real server routes backed by a simulated product.
export default mergeConfig(galleryConfig, { plugins: [galleryPageActions()] });
