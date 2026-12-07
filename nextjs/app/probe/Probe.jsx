"use client";

// /probe: find out what each DMX channel of the par does, using the USB converter and a webcam
// pointed at the light. Drag a box around the light; the sweep sets channels through their range,
// measures the box (colour, brightness, flicker across frames) and saves frames + numbers to
// nextjs/_media/probe/<run>/ so they can be read afterwards. December 7, 2026.

import { useEffect, useRef, useState } from "react";
import { DmxPro } from "@/lib/dmx";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SWEEP_VALUES = [0, 5, 15, 30, 45, 55, 75, 95, 105, 125, 145, 155, 175, 195, 205, 225, 245, 252, 255];
const WHITE = { 1: 255, 2: 255, 3: 255, 4: 255 };

// The plan: each step is a set of channel values (relative to the par's address); the rest are 0.
function buildPlan() {
  const steps = [];
  const add = (group, label, chans) => steps.push({ group, label, chans });
  add("base", "off", {});
  add("base", "dimmer only", { 1: 255 });
  add("base", "red", { 1: 255, 2: 255 });
  add("base", "green", { 1: 255, 3: 255 });
  add("base", "blue", { 1: 255, 4: 255 });
  add("base", "white", WHITE);
  add("base", "white, dimmer 64", { ...WHITE, 1: 64 });
  add("base", "red without dimmer", { 2: 255 });
  for (const ch of [5, 6]) for (const v of SWEEP_VALUES) add(`ch${ch}`, `white + ch${ch}=${v}`, { ...WHITE, [ch]: v });
  for (const v of SWEEP_VALUES) add("ch7", `white + ch7=${v}`, { ...WHITE, 7: v });
  for (const v of [0, 30, 75, 125, 175, 225, 255]) add("ch7-with-ch6", `white + ch6=75 + ch7=${v}`, { ...WHITE, 6: 75, 7: v });
  for (const v of [0, 30, 75, 125, 175, 225, 255]) add("ch7-with-ch6b", `white + ch6=125 + ch7=${v}`, { ...WHITE, 6: 125, 7: v });
  add("extra", "white + ch8=255", { ...WHITE, 8: 255 });
  add("base", "off (end)", {});
  return steps;
}

export default function Probe() {
  const videoRef = useRef(null);
  const overlayRef = useRef(null);
  const dmxRef = useRef(null);
  const roiRef = useRef(null); // {x,y,w,h} in video pixels
  const dragRef = useRef(null);
  const stopRef = useRef(false);
  const [cams, setCams] = useState([]);
  const [camId, setCamId] = useState("");
  const [camOn, setCamOn] = useState(false);
  const [connected, setConnected] = useState(false);
  const [addr, setAddr] = useState(1);
  const [manual, setManual] = useState({ 1: 255, 2: 255, 3: 255, 4: 255, 5: 0, 6: 0, 7: 0, 8: 0 });
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [rows, setRows] = useState([]);
  const [live, setLive] = useState(null);
  const [msg, setMsg] = useState("");
  const [run, setRun] = useState("");

  useEffect(() => {
    dmxRef.current = new DmxPro();
    navigator.mediaDevices?.enumerateDevices().then((d) => setCams(d.filter((x) => x.kind === "videoinput")));
    return () => { dmxRef.current?.disconnect(); };
  }, []);

  // ---- camera ----
  async function startCam() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: camId ? { exact: camId } : undefined, width: 1280, height: 720 }, audio: false });
      const v = videoRef.current;
      if (v.srcObject) v.srcObject.getTracks().forEach((t) => t.stop());
      v.srcObject = stream; await v.play(); setCamOn(true);
      const d = await navigator.mediaDevices.enumerateDevices(); setCams(d.filter((x) => x.kind === "videoinput"));
      requestAnimationFrame(drawOverlay);
    } catch (e) { setMsg("camera: " + e.message); }
  }
  function drawOverlay() {
    const v = videoRef.current, c = overlayRef.current;
    if (!v?.srcObject || !c) return;
    if (c.width !== v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; }
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    const r = roiRef.current;
    if (r) {
      ctx.strokeStyle = "#fb923c"; ctx.lineWidth = 3; ctx.strokeRect(r.x, r.y, r.w, r.h);
      const m = measure();
      if (m) setLiveThrottled(m);
    }
    requestAnimationFrame(drawOverlay);
  }
  const lastLive = useRef(0);
  function setLiveThrottled(m) { const n = performance.now(); if (n - lastLive.current > 150) { lastLive.current = n; setLive(m); } }

  // ROI by dragging on the video
  function toVideo(e) {
    const c = overlayRef.current, b = c.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * c.width, y: ((e.clientY - b.top) / b.height) * c.height };
  }
  const onDown = (e) => { dragRef.current = toVideo(e); };
  const onMove = (e) => {
    if (!dragRef.current) return;
    const a = dragRef.current, p = toVideo(e);
    roiRef.current = { x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) };
  };
  const onUp = () => { dragRef.current = null; if (roiRef.current && (roiRef.current.w < 8 || roiRef.current.h < 8)) roiRef.current = null; };

  // mean colour and brightness inside the box (whole frame if no box)
  const sampleCanvas = useRef(null);
  function measure() {
    const v = videoRef.current;
    if (!v?.videoWidth) return null;
    const r = roiRef.current || { x: 0, y: 0, w: v.videoWidth, h: v.videoHeight };
    const c = (sampleCanvas.current ||= document.createElement("canvas"));
    c.width = 48; c.height = 48;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, 48, 48);
    const d = ctx.getImageData(0, 0, 48, 48).data;
    let R = 0, G = 0, B = 0, max = 0;
    for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; if (l > max) max = l; }
    const n = d.length / 4;
    R /= n; G /= n; B /= n;
    return { r: Math.round(R), g: Math.round(G), b: Math.round(B), lum: Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B), peak: Math.round(max) };
  }
  function frameJpeg(label) {
    const v = videoRef.current, c = document.createElement("canvas");
    const w = 640, h = Math.round((v.videoHeight / v.videoWidth) * 640);
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.drawImage(v, 0, 0, w, h);
    const r = roiRef.current;
    if (r) { const s = w / v.videoWidth; ctx.strokeStyle = "#fb923c"; ctx.lineWidth = 2; ctx.strokeRect(r.x * s, r.y * s, r.w * s, r.h * s); }
    ctx.fillStyle = "rgba(0,0,0,.6)"; ctx.fillRect(0, h - 26, w, 26);
    ctx.fillStyle = "#fff"; ctx.font = "15px ui-monospace, Menlo, monospace"; ctx.fillText(label, 8, h - 8);
    return c.toDataURL("image/jpeg", 0.8);
  }
  async function save(runId, file, payload) {
    await fetch("/api/probe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run: runId, file, ...payload }) });
  }

  // ---- DMX ----
  function frameFor(chans) {
    const u = new Uint8Array(512);
    for (const [k, v] of Object.entries(chans)) { const i = addr - 1 + (+k - 1); if (i >= 0 && i < 512) u[i] = v; }
    return u;
  }
  async function connect() {
    try { await dmxRef.current.connect(); setConnected(true); dmxRef.current.send(frameFor(manual)); }
    catch (e) { setMsg(`cable: ${e.message} (is another tab or dmx.py holding it?)`); }
  }
  function setManualCh(ch, v) { const m = { ...manual, [ch]: v }; setManual(m); if (connected && !running) dmxRef.current.send(frameFor(m)); }

  async function snapshot() {
    const runId = run || `manual-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "")}`;
    if (!run) setRun(runId);
    const label = Object.entries(manual).filter(([, v]) => v).map(([k, v]) => `ch${k}=${v}`).join(" ") || "all 0";
    const m = measure();
    const file = `snap-${Date.now()}`;
    await save(runId, `${file}.jpg`, { dataUrl: frameJpeg(label) });
    await save(runId, `${file}.json`, { json: { label, chans: manual, addr, measure: m, at: new Date().toISOString() } });
    setMsg(`saved ${file} in _media/probe/${runId}/`);
  }

  // ---- the sweep ----
  async function sweep() {
    if (!connected) { setMsg("connect the lights first"); return; }
    const runId = `sweep-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "")}`;
    setRun(runId); setRows([]); setRunning(true); stopRef.current = false;
    const plan = buildPlan(), results = [];
    for (let i = 0; i < plan.length && !stopRef.current; i++) {
      const step = plan[i];
      setProgress(`${i + 1} / ${plan.length}: ${step.label}`);
      dmxRef.current.send(frameFor(step.chans));
      await sleep(700); // let the light settle
      const samples = [];
      for (let k = 0; k < 8; k++) { samples.push(measure()); await sleep(110); }
      const lums = samples.map((s) => s.lum);
      const mean = lums.reduce((a, b) => a + b, 0) / lums.length;
      const sd = Math.sqrt(lums.reduce((a, b) => a + (b - mean) ** 2, 0) / lums.length);
      const avg = (k) => Math.round(samples.reduce((a, s) => a + s[k], 0) / samples.length);
      const row = { i: i + 1, ...step, lum: Math.round(mean), lumMin: Math.min(...lums), lumMax: Math.max(...lums), lumSd: +sd.toFixed(1), r: avg("r"), g: avg("g"), b: avg("b"), samples };
      results.push(row);
      setRows((rs) => [...rs, row]);
      const name = `${String(i + 1).padStart(3, "0")}-${step.label.replace(/[^a-zA-Z0-9=]+/g, "_")}`;
      save(runId, `${name}.jpg`, { dataUrl: frameJpeg(`${i + 1} ${step.label}`) });
    }
    dmxRef.current.send(frameFor({}));
    await save(runId, "summary.json", { json: { run: runId, addr, roi: roiRef.current, at: new Date().toISOString(), note: "lum = mean luminance 0-255 in the box over 8 frames ~110 ms apart; lumSd high = flicker/strobe or a changing program", results } });
    setRunning(false); setProgress(stopRef.current ? "stopped" : "done"); setMsg(`saved to _media/probe/${runId}/ (summary.json + one frame per step)`);
  }

  return (
    <main>
      <div className="dmx-top">
        <div>
          <h1>Probe the light</h1>
          <div className="status">camera {camOn ? <b>on</b> : "off"} · cable {connected ? <b>connected</b> : "not connected"} {run && <>· run <span className="mono">{run}</span></>} {msg && <>· {msg}</>}</div>
        </div>
        <div className="row">
          <select value={camId} onChange={(e) => setCamId(e.target.value)} style={{ padding: 7, borderRadius: 8, background: "var(--panel2)", color: "var(--ink)", border: "1px solid var(--line)" }}>
            <option value="">default camera</option>
            {cams.map((c) => <option key={c.deviceId} value={c.deviceId}>{c.label || c.deviceId.slice(0, 8)}</option>)}
          </select>
          <button className="primary" onClick={startCam}>{camOn ? "Switch camera" : "Start camera"}</button>
          {!connected && <button className="primary" onClick={connect}>Connect lights</button>}
        </div>
      </div>

      <div className="dmx-grid">
        <div>
          <div className="stage" style={{ cursor: "crosshair" }}>
            <video ref={videoRef} playsInline muted style={{ transform: "none" }} />
            <canvas ref={overlayRef} style={{ transform: "none" }} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp} />
            <div className="hint">Point the camera at the par (its face, or the wall it lights) and drag a box around it. Lower the room light if you can.</div>
          </div>
          {live && (
            <div className="row" style={{ marginTop: 10 }}>
              <div style={{ width: 28, height: 28, borderRadius: 6, background: `rgb(${live.r},${live.g},${live.b})`, border: "1px solid var(--line)" }} />
              <span className="mono small">in the box: r {live.r} g {live.g} b {live.b} · brightness {live.lum} · peak {live.peak}</span>
            </div>
          )}
        </div>

        <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <section className="panel">
            <h2>Sweep</h2>
            <p className="small" style={{ marginTop: 0 }}>Base colours, then channels 5, 6 and 7 through 19 values each on white, then channel 7 with channel 6 set, then channel 8. About two minutes. Frames and numbers go to <span className="mono">_media/probe/</span>.</p>
            <div className="row">
              <label className="small">par address <input type="text" value={addr} onChange={(e) => setAddr(Math.max(1, +e.target.value || 1))} style={{ width: 60 }} /></label>
              {!running ? <button className="primary" onClick={sweep} disabled={!connected || !camOn}>Run sweep</button> : <button onClick={() => (stopRef.current = true)}>Stop</button>}
            </div>
            {progress && <div className="status" style={{ marginTop: 8 }}>{progress}</div>}
          </section>

          <section className="panel">
            <h2>Manual · relative to the par's address</h2>
            <div className="sliders">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((ch) => (
                <FragmentRow key={ch} ch={ch} value={manual[ch]} onChange={(v) => setManualCh(ch, v)} disabled={running} />
              ))}
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button onClick={snapshot} disabled={!camOn}>Save snapshot</button>
              <button onClick={() => { const m = { 1: 255, 2: 255, 3: 255, 4: 255, 5: 0, 6: 0, 7: 0, 8: 0 }; setManual(m); connected && dmxRef.current.send(frameFor(m)); }} disabled={running}>White</button>
              <button onClick={() => { const m = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 }; setManual(m); connected && dmxRef.current.send(frameFor(m)); }} disabled={running}>All 0</button>
            </div>
          </section>
        </div>
      </div>

      {rows.length > 0 && (
        <section className="panel" style={{ marginTop: 16 }}>
          <h2>Results</h2>
          <div style={{ overflowX: "auto" }}>
            <table className="mono" style={{ borderCollapse: "collapse", fontSize: 12, width: "100%" }}>
              <thead><tr>{["#", "step", "colour", "brightness", "min–max", "flicker (sd)"].map((h) => <th key={h} style={{ textAlign: "left", padding: "4px 8px", color: "var(--muted)" }}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.i} style={{ borderTop: "1px solid var(--line)" }}>
                    <td style={{ padding: "3px 8px" }}>{r.i}</td>
                    <td style={{ padding: "3px 8px" }}>{r.label}</td>
                    <td style={{ padding: "3px 8px" }}><span style={{ display: "inline-block", width: 40, height: 14, borderRadius: 3, background: `rgb(${r.r},${r.g},${r.b})`, verticalAlign: "middle" }} /> {r.r},{r.g},{r.b}</td>
                    <td style={{ padding: "3px 8px" }}>{r.lum}</td>
                    <td style={{ padding: "3px 8px" }}>{r.lumMin}–{r.lumMax}</td>
                    <td style={{ padding: "3px 8px", color: r.lumSd > 8 ? "var(--accent)" : undefined }}>{r.lumSd}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

function FragmentRow({ ch, value, onChange, disabled }) {
  const names = { 1: "dimmer", 2: "red", 3: "green", 4: "blue", 5: "ch 5 ?", 6: "ch 6 ?", 7: "ch 7 ?", 8: "ch 8 ?" };
  return (
    <>
      <label>{ch} · {names[ch]}</label>
      <input type="range" min="0" max="255" value={value} disabled={disabled} onChange={(e) => onChange(+e.target.value)} />
      <output>{value}</output>
    </>
  );
}
