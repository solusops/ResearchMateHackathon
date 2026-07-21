// Electron prod: file:// → direct localhost. Web demo: VITE_API_URL → deployed backend
// (e.g. HF Spaces). Otherwise same-origin, relying on the host's rewrite/proxy rules
// (see vite.config.ts dev proxy, vercel.json rewrites).
const _API_URL = import.meta.env.VITE_API_URL as string | undefined

export const API_BASE = window.location.protocol === "file:"
  ? "http://127.0.0.1:8765"
  : _API_URL ?? window.location.origin
