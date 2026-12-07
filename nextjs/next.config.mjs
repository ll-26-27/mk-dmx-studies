import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

// Local only for now: the /dmx page drives a USB-DMX cable through Chrome's Web Serial,
// which needs the page on this machine (localhost) with the cable plugged in.
export default {
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  turbopack: { root: appRoot },
  outputFileTracingRoot: appRoot,
  poweredByHeader: false,
};
