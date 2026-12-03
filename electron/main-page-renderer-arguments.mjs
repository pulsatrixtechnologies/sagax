import { desktopCompanionRendererArguments } from "./desktop-companion-client.mjs";
import { SOFTWARE_RENDERING_ARG } from "./software-rendering.mjs";

export function mainPageRendererArguments(app, localOrigin, desktopRemoteAccess, softwareRendering) {
  // The preload trusts the bundled UI's origin. Companion mode uses its own
  // loopback origin and still needs the renderer's remote-only feature gates.
  return [
    ...desktopCompanionRendererArguments(localOrigin, desktopRemoteAccess),
    ...(app.isPackaged ? [`--sagax-desktop-version=${app.getVersion()}`] : []),
    ...(app.isPackaged && !desktopRemoteAccess ? ["--omb-company-desktop=1"] : []),
    // The page drops its backdrop blurs when this window has no GPU.
    ...(softwareRendering ? [SOFTWARE_RENDERING_ARG] : []),
  ];
}
