// POST /api/probe: save what the /probe page captured, so Claude can read it from disk.
// Body: { run, file, dataUrl } for a JPEG frame, or { run, file, json } for data.
// Writes to nextjs/_media/probe/<run>/<file> (gitignored). Local only.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(process.cwd(), "_media", "probe");
const safe = (s) => String(s || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);

export async function POST(request) {
  const body = await request.json();
  const run = safe(body.run), file = safe(body.file);
  if (!run || !file) return Response.json({ error: "run and file are required" }, { status: 400 });
  const dir = path.join(ROOT, run);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, file);
  if (body.dataUrl) {
    const b64 = String(body.dataUrl).split(",")[1] || "";
    fs.writeFileSync(out, Buffer.from(b64, "base64"));
  } else {
    fs.writeFileSync(out, JSON.stringify(body.json ?? null, null, 2));
  }
  return Response.json({ ok: true, path: path.relative(process.cwd(), out) });
}
