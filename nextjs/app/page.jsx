import Link from "next/link";

export default function Home() {
  return (
    <main>
      <h1>DMX Studies</h1>
      <p className="muted">Driving LED pars from the browser through a USB-DMX cable. Bok Center Learning Lab, December 2026. Runs locally (Chrome, with the cable plugged in).</p>

      <Link href="/dmx" className="hero-link">
        <span className="hero-kicker">Proof of concept · MediaPipe</span>
        <span className="hero-title">Your body drives the lights →</span>
        <span className="hero-sub">Raise your left hand for red, your right hand for blue, open your mouth for green. Hand and face tracking run in the tab; the colour goes to the pars over the cable.</span>
      </Link>

      <ul className="home-list">
        <li>
          <Link href="/probe"><b>/probe</b></Link>: find out what each channel of the par does. A webcam watches the light while a sweep steps channels 5 to 7 through their range, and saves frames and measurements to <span className="mono">_media/probe/</span>.
        </li>
        <li>
          <a href="/board.html"><b>/board.html</b></a>: the manual DMX board (colours, sliders, chase, blackout, channels 5 to 7).
        </li>
      </ul>
      <p className="small">How it works, the hardware, and the problems we hit: see the README in the repo.</p>
    </main>
  );
}
