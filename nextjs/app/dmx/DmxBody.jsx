"use client";

// /dmx: the body drives the pars. Left hand height -> red, right hand height -> blue, mouth open -> green.
// MediaPipe (hands + face) runs in this tab on the webcam; the colour goes to the pars through the
// "DMX USB PRO" cable with Web Serial (lib/dmx.js). Proof of concept, December 7, 2026.

import { useEffect, useRef, useState } from "react";
import "@/lib/quiet-mediapipe";
import { DmxPro, parFrame } from "@/lib/dmx";

const MP_VERSION = "1.2.3"; // keep in step with @mediapipe/tasks-vision in package.json
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const HAND_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const FACE_MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const clamp01 = (x) => Math.max(0, Math.min(1, x));
// lips: outer contour indices in the 478-point face mesh, for the green outline
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];

async function createWithFallback(Task, fileset, options) {
  try {
    return await Task.createFromOptions(fileset, { ...options, baseOptions: { ...options.baseOptions, delegate: "GPU" } });
  } catch {
    return await Task.createFromOptions(fileset, { ...options, baseOptions: { ...options.baseOptions, delegate: "CPU" } });
  }
}

export default function DmxBody() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const dmxRef = useRef(null);
  const settingsRef = useRef(null);
  const valuesRef = useRef({ r: 0, g: 0, b: 0 });
  const [phase, setPhase] = useState("idle"); // idle | loading | running | error
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [vals, setVals] = useState({ r: 0, g: 0, b: 0, left: false, right: false, face: false, jaw: 0, sent: 0, fps: 0 });
  const [settings, setSettings] = useState({
    useR: true, useG: true, useB: true, swap: false, paused: false,
    top: 0.15, bottom: 0.85, jawMax: 0.5, smooth: 0.6, dim: 255, addrs: "1",
  });
  settingsRef.current = settings;
  const set = (k) => (e) => setSettings((s) => ({ ...s, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.type === "range" ? +e.target.value : e.target.value }));

  useEffect(() => {
    dmxRef.current = new DmxPro();
    return () => { dmxRef.current?.disconnect(); };
  }, []);

  async function start() {
    setPhase("loading");
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
      const video = videoRef.current;
      video.srcObject = stream;
      await video.play();
      const { FilesetResolver, HandLandmarker, FaceLandmarker } = await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
      const [hands, face] = await Promise.all([
        createWithFallback(HandLandmarker, fileset, { baseOptions: { modelAssetPath: HAND_MODEL }, runningMode: "VIDEO", numHands: 2 }),
        createWithFallback(FaceLandmarker, fileset, { baseOptions: { modelAssetPath: FACE_MODEL }, runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true }),
      ]);
      setPhase("running");
      loop(video, hands, face, stream);
    } catch (e) {
      setError(e?.message || String(e));
      setPhase("error");
    }
  }

  function loop(video, hands, face, stream) {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    let lastVideoTime = -1, lastSend = 0, lastUi = 0, frames = 0, fpsT = performance.now(), fps = 0;
    let lastSent = null;
    const tick = () => {
      if (!video.srcObject) return;
      const now = performance.now();
      if (video.currentTime !== lastVideoTime && video.readyState >= 2) {
        lastVideoTime = video.currentTime;
        const s = settingsRef.current;
        const hr = hands.detectForVideo(video, now);
        const fr = face.detectForVideo(video, now);
        if (canvas.width !== video.videoWidth) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // hands: MediaPipe labels handedness as if the image were mirrored, so on a plain webcam frame
        // its "Left" is the person's right hand. "swap" flips this if a camera disagrees.
        let left = null, right = null;
        (hr.landmarks || []).forEach((pts, i) => {
          const label = hr.handednesses?.[i]?.[0]?.categoryName;
          let isPersonRight = label === "Left";
          if (s.swap) isPersonRight = !isPersonRight;
          const level = clamp01((s.bottom - pts[9].y) / Math.max(0.05, s.bottom - s.top));
          if (isPersonRight) right = { pts, level }; else left = { pts, level };
        });
        const target = {
          r: s.useR && left ? left.level * 255 : 0,
          b: s.useB && right ? right.level * 255 : 0,
          g: 0,
        };
        let jaw = 0, mouth = null;
        const cats = fr.faceBlendshapes?.[0]?.categories;
        if (cats) {
          jaw = cats.find((c) => c.categoryName === "jawOpen")?.score || 0;
          if (s.useG) target.g = clamp01(jaw / Math.max(0.05, s.jawMax)) * 255;
          mouth = fr.faceLandmarks?.[0];
        }

        // smoothing
        const v = valuesRef.current, k = s.smooth;
        for (const c of ["r", "g", "b"]) v[c] = v[c] * k + target[c] * (1 - k);

        // overlay (the canvas is mirrored by CSS, like the video)
        const W = canvas.width, H = canvas.height;
        ctx.lineWidth = 3;
        for (const [hand, color] of [[left, "#ef4444"], [right, "#3b82f6"]]) {
          if (!hand) continue;
          ctx.fillStyle = color; ctx.strokeStyle = color;
          hand.pts.forEach((p) => { ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 5, 0, Math.PI * 2); ctx.fill(); });
          const y = hand.pts[9].y * H, x = hand.pts[9].x * W;
          ctx.beginPath(); ctx.moveTo(x - 60, y); ctx.lineTo(x + 60, y); ctx.stroke();
        }
        if (mouth) {
          ctx.strokeStyle = "#22c55e"; ctx.beginPath();
          LIPS.forEach((i, n) => { const p = mouth[i]; n ? ctx.lineTo(p.x * W, p.y * H) : ctx.moveTo(p.x * W, p.y * H); });
          ctx.closePath(); ctx.stroke();
        }
        // the calibrated top and bottom of the hand range
        ctx.setLineDash([8, 8]); ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 1.5;
        for (const yy of [s.top, s.bottom]) { ctx.beginPath(); ctx.moveTo(0, yy * H); ctx.lineTo(W, yy * H); ctx.stroke(); }
        ctx.setLineDash([]);

        // output, about 30 times a second, only when a value moved
        const dmx = dmxRef.current;
        const out = { r: Math.round(v.r), g: Math.round(v.g), b: Math.round(v.b), dim: s.dim };
        const changed = !lastSent || ["r", "g", "b", "dim"].some((c) => Math.abs(out[c] - lastSent[c]) >= 1);
        if (dmx?.connected && !s.paused && changed && now - lastSend > 33) {
          const addrs = s.addrs.split(/[ ,]+/).map(Number).filter((a) => a >= 1 && a <= 506);
          dmx.send(parFrame(addrs.length ? addrs : [1], out));
          lastSend = now; lastSent = out;
        }

        frames++;
        if (now - fpsT > 1000) { fps = frames; frames = 0; fpsT = now; }
        if (now - lastUi > 80) {
          lastUi = now;
          setVals({ ...out, left: !!left, right: !!right, face: !!cats, jaw, sent: dmx?.sent || 0, fps });
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    stopRef.current = () => {
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      hands.close(); face.close();
    };
  }
  const stopRef = useRef(null);
  useEffect(() => () => stopRef.current?.(), []);

  async function connect() {
    const dmx = dmxRef.current;
    if (!dmx.supported) { setError("This browser has no Web Serial. Open the page in Chrome."); return; }
    try { await dmx.connect(); setConnected(true); }
    catch (e) { setError(`Could not connect: ${e.message}. Is the board page or dmx.py holding the cable?`); }
  }
  async function disconnect() { await dmxRef.current.disconnect(); setConnected(false); }

  const sw = settings.dim / 255;
  return (
    <main>
      <div className="dmx-top">
        <div>
          <h1>DMX body</h1>
          <div className={"status" + (error ? " err" : "")}>
            {error ? <><b>error</b> · {error}</> :
              <>camera <b>{phase}</b> · cable {connected ? <b>connected</b> : "not connected"} · {vals.fps} fps · {vals.sent} frames sent</>}
          </div>
        </div>
        <div className="row">
          {phase !== "running" && <button className="primary" onClick={start} disabled={phase === "loading"}>{phase === "loading" ? "Loading models…" : "Start camera"}</button>}
          {!connected ? <button className="primary" onClick={connect}>Connect lights</button> : <button onClick={disconnect}>Disconnect (blackout)</button>}
          <button className={settings.paused ? "on" : ""} onClick={() => setSettings((s) => ({ ...s, paused: !s.paused }))}>{settings.paused ? "Output paused" : "Pause output"}</button>
        </div>
      </div>

      <div className="dmx-grid">
        <div className="stage">
          <video ref={videoRef} playsInline muted />
          <canvas ref={canvasRef} />
          <div className="hint">Raise your left hand for red, your right hand for blue, open your mouth for green. The dashed lines are the bottom and top of the hand range.</div>
        </div>

        <div style={{ display: "grid", gap: 16 }}>
          <section className="panel">
            <h2>What the lights get</h2>
            <div className="swatch" style={{ background: `rgb(${vals.r * sw},${vals.g * sw},${vals.b * sw})` }}>
              r {vals.r} · g {vals.g} · b {vals.b} · dimmer {settings.dim}
            </div>
            <Meter label={`left hand ${vals.left ? "●" : "○"}`} value={vals.r} color="var(--red)" />
            <Meter label={`mouth ${vals.face ? "●" : "○"} (${vals.jaw.toFixed(2)})`} value={vals.g} color="var(--green)" />
            <Meter label={`right hand ${vals.right ? "●" : "○"}`} value={vals.b} color="var(--blue)" />
          </section>

          <section className="panel">
            <h2>Mapping</h2>
            <div className="row" style={{ marginBottom: 10 }}>
              <label className="small"><input type="checkbox" checked={settings.useR} onChange={set("useR")} /> red ← left hand</label>
              <label className="small"><input type="checkbox" checked={settings.useG} onChange={set("useG")} /> green ← mouth</label>
              <label className="small"><input type="checkbox" checked={settings.useB} onChange={set("useB")} /> blue ← right hand</label>
              <label className="small"><input type="checkbox" checked={settings.swap} onChange={set("swap")} /> swap hands</label>
            </div>
            <div className="sliders">
              <label>hand top</label><input type="range" min="0" max="0.5" step="0.01" value={settings.top} onChange={set("top")} /><output>{settings.top.toFixed(2)}</output>
              <label>hand bottom</label><input type="range" min="0.5" max="1" step="0.01" value={settings.bottom} onChange={set("bottom")} /><output>{settings.bottom.toFixed(2)}</output>
              <label>mouth full at</label><input type="range" min="0.1" max="1" step="0.01" value={settings.jawMax} onChange={set("jawMax")} /><output>{settings.jawMax.toFixed(2)}</output>
              <label>smoothing</label><input type="range" min="0" max="0.95" step="0.05" value={settings.smooth} onChange={set("smooth")} /><output>{settings.smooth.toFixed(2)}</output>
              <label>dimmer</label><input type="range" min="0" max="255" step="1" value={settings.dim} onChange={set("dim")} /><output>{settings.dim}</output>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <label className="small" htmlFor="addrs">par addresses</label>
              <input id="addrs" type="text" value={settings.addrs} onChange={set("addrs")} style={{ width: 160 }} />
              <span className="small">e.g. 1, 8, 15</span>
            </div>
          </section>

          <p className="small" style={{ margin: 0 }}>
            One program at a time can hold the cable: disconnect the <a href="/board.html">board</a> (or stop <span className="mono">dmx.py</span>) before connecting here.
            The cable repeats the last colour it got, so Disconnect sends a blackout first.
          </p>
        </div>
      </div>
    </main>
  );
}

function Meter({ label, value, color }) {
  return (
    <div className="meter">
      <label>{label}</label>
      <div className="bar"><i style={{ width: `${(value / 255) * 100}%`, background: color }} /></div>
      <output>{value}</output>
    </div>
  );
}
