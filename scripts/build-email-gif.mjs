// Gera public/email/orbit.gif (e o quadro parado orbit.png) usados pelo notify-email.yml.
// Requer Node 22+, ImageMagick e um navegador Chromium.
// Uso: node scripts/build-email-gif.mjs [comando-do-navegador]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const FRAMES = 60;
const out = fileURLToPath(new URL("../public/email/", import.meta.url));

// Roda no navegador. t vai de 0 a 1; tudo é periódico, então o loop não dá salto.
function draw(t) {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 180;
  const g = canvas.getContext("2d");
  const turn = Math.PI * 2;
  g.fillStyle = "#0f172a";
  g.fillRect(0, 0, 480, 180);

  for (let i = 0; i < 70; i++) {
    const x = (i * 137.5) % 480;
    const y = (i * 71.3) % 180;
    g.globalAlpha = 0.45 + 0.4 * Math.sin(turn * t * (1 + (i % 2)) + i);
    g.fillStyle = "#e2e8f0";
    g.fillRect(x, y, i % 9 ? 1.5 : 2.5, i % 9 ? 1.5 : 2.5);
  }
  g.globalAlpha = 1;

  function planet(x, y, r, light, mid, dark) {
    const fill = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    fill.addColorStop(0, light);
    fill.addColorStop(0.5, mid);
    fill.addColorStop(1, dark);
    g.fillStyle = fill;
    g.beginPath();
    g.arc(x, y, r, 0, turn);
    g.fill();
  }

  // Meia elipse: a parte de trás é desenhada antes do planeta, a da frente depois.
  function ring(x, y, rx, ry, from, to, color, width) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.ellipse(x, y, rx, ry, -0.24, from, to);
    g.stroke();
  }

  const bob = (phase) => Math.sin(turn * t + phase) * 3;

  ring(82, 58 + bob(0), 36, 9, Math.PI, turn, "#fcd34d", 3);
  planet(82, 58 + bob(0), 20, "#fef3c7", "#f59e0b", "#78350f");
  ring(82, 58 + bob(0), 36, 9, 0, Math.PI, "#fcd34d", 3);
  planet(410, 126 + bob(2), 15, "#fecaca", "#ef4444", "#7f1d1d");
  planet(372, 34 + bob(4), 7, "#ddd6fe", "#8b5cf6", "#3b0764");

  const cx = 240;
  const cy = 92;
  const angle = turn * t + Math.PI * 0.3; // o primeiro quadro tem a lua na frente
  const tilt = -0.24;
  const ex = 118 * Math.cos(angle);
  const ey = 34 * Math.sin(angle);
  const moon = () => planet(
    cx + ex * Math.cos(tilt) - ey * Math.sin(tilt),
    cy + ex * Math.sin(tilt) + ey * Math.cos(tilt),
    12 + 4 * Math.sin(angle), "#ffffff", "#cbd5e1", "#475569");

  ring(cx, cy, 118, 34, Math.PI, turn, "#64748b", 1.5);
  if (Math.sin(angle) < 0) moon();
  planet(cx, cy, 44, "#bae6fd", "#2563eb", "#172554");
  ring(cx, cy, 118, 34, 0, Math.PI, "#64748b", 1.5);
  if (Math.sin(angle) >= 0) moon();

  return canvas.toDataURL("image/png").split(",")[1];
}

const dir = mkdtempSync(join(tmpdir(), "y-ci-gif-"));
const browser = spawn(process.argv[2] ?? "brave-browser", [
  "--headless=new", `--user-data-dir=${join(dir, "perfil")}`,
  "--remote-debugging-port=9337", "--no-first-run", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  let target;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(500);
    try {
      const pages = await (await fetch("http://127.0.0.1:9337/json")).json();
      target = pages.find((page) => page.type === "page");
    } catch {
      // o navegador ainda está abrindo
    }
  }
  if (!target) throw new Error("navegador não respondeu");

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  const pending = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message.result);
  };
  const evaluate = (expression) => new Promise((resolve) => {
    pending.set(++id, (result) => resolve(result.result.value));
    socket.send(JSON.stringify(
      { id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
  });

  const frames = [];
  for (let i = 0; i < FRAMES; i++) {
    const file = join(dir, `${String(i).padStart(3, "0")}.png`);
    writeFileSync(file, Buffer.from(await evaluate(`(${draw})(${i / FRAMES})`), "base64"));
    frames.push(file);
  }
  socket.close();

  mkdirSync(out, { recursive: true });
  execFileSync("magick", [
    "-delay", "7", "-loop", "0", ...frames,
    "-dither", "FloydSteinberg", "-colors", "256", "-layers", "Optimize", join(out, "orbit.gif"),
  ]);
  execFileSync("magick", [frames[0], "-strip", join(out, "orbit.png")]);
} finally {
  browser.kill();
  await sleep(500);
  rmSync(dir, { recursive: true, force: true });
}
