// MediaPipe's WASM prints routine startup lines ("INFO: Created TensorFlow Lite XNNPACK delegate for CPU.")
// through console.error, which the Next.js dev overlay shows as an error. Drop those INFO/W lines only.
if (typeof window !== "undefined" && !window.__quietMediapipe) {
  window.__quietMediapipe = true;
  const original = console.error;
  console.error = (...args) => {
    const first = args[0];
    if (typeof first === "string" && /^(INFO|W\d{4}|I\d{4}):?\s/.test(first)) return;
    original(...args);
  };
}
