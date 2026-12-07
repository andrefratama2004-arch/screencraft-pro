import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const PORTFOLIO_DIR = path.resolve(ROOT_DIR, "..", "portofolio");
const PORTFOLIO_APP_DIR = path.join(PORTFOLIO_DIR, "apps", "screencraft-pro");

const WATCH_TARGETS = ["src", "index.html", "style.css", "favicon.svg"];
const DEBOUNCE_MS = 4000;
const RUN_ONCE = process.argv.includes("--once");

let debounceTimer = null;
let isSyncing = false;
let hasPendingSync = false;

function timestamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(
    now.getHours()
  )}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function log(msg) {
  console.log(`[${timestamp()}] ${msg}`);
}

function runCmd(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function runBuild() {
  const tscBin = path.join(ROOT_DIR, "node_modules", "typescript", "bin", "tsc");
  runCmd(process.execPath, [tscBin], ROOT_DIR);
}

function hasGitOrigin(dir) {
  if (!fs.existsSync(path.join(dir, ".git"))) return false;
  try {
    const remote = runCmd("git", ["remote", "get-url", "origin"], dir);
    return Boolean(remote);
  } catch {
    return false;
  }
}

function copyAppToPortfolio() {
  if (!fs.existsSync(PORTFOLIO_DIR)) {
    log("Lewati sync portofolio (folder portofolio tidak ditemukan).");
    return false;
  }

  const targetDist = path.join(PORTFOLIO_APP_DIR, "dist");
  fs.mkdirSync(targetDist, { recursive: true });

  for (const file of ["index.html", "style.css", "favicon.svg"]) {
    const src = path.join(ROOT_DIR, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(PORTFOLIO_APP_DIR, file));
    }
  }

  const srcDist = path.join(ROOT_DIR, "dist");
  if (fs.existsSync(srcDist)) {
    for (const entry of fs.readdirSync(srcDist)) {
      if (entry.endsWith(".js")) {
        fs.copyFileSync(path.join(srcDist, entry), path.join(targetDist, entry));
      }
    }
  }
  return true;
}

function commitAndPush(dir, label, addPaths = ["."]) {
  if (!hasGitOrigin(dir)) {
    log(`ℹ️  ${label}: belum terhubung ke remote GitHub (origin), lewati push.`);
    return;
  }

  const status = runCmd("git", ["status", "--porcelain"], dir);
  if (!status) {
    log(`✓ ${label}: tidak ada perubahan baru.`);
    return;
  }

  runCmd("git", ["add", ...addPaths], dir);
  const staged = runCmd("git", ["diff", "--cached", "--name-only"], dir);
  if (!staged) {
    log(`✓ ${label}: tidak ada file staged untuk di-commit.`);
    return;
  }

  const msg = `chore: auto-sync ScreenCraft Pro (${timestamp()})`;
  runCmd("git", ["commit", "-m", msg], dir);
  runCmd("git", ["push", "origin", "HEAD"], dir);
  log(`🚀 ${label}: berhasil commit & push ke GitHub!`);
}

function performSync(reason) {
  if (isSyncing) {
    hasPendingSync = true;
    return;
  }

  isSyncing = true;
  hasPendingSync = false;

  try {
    log(`🔄 Memulai sync (${reason})...`);

    // 1. Build TypeScript (jika error, hentikan agar kode rusak tidak ter-push)
    runBuild();
    log("✅ Build TypeScript berhasil.");

    // 2. Push repo screencraft-pro (jika sudah terhubung ke GitHub)
    commitAndPush(ROOT_DIR, "screencraft-pro", ["."]);

    // 3. Salin hasil build ke portofolio & push ke GitHub Pages
    if (copyAppToPortfolio()) {
      commitAndPush(PORTFOLIO_DIR, "portofolio", ["apps/screencraft-pro"]);
    }
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : "";
    const stdout = err?.stdout ? String(err.stdout).trim() : "";
    log(`❌ Sync gagal: ${stderr || stdout || err.message}`);
  } finally {
    isSyncing = false;
    if (hasPendingSync) {
      scheduleSync("perubahan lanjutan");
    }
  }
}

function scheduleSync(reason) {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    performSync(reason);
  }, DEBOUNCE_MS);
}

if (RUN_ONCE) {
  performSync("manual sync");
} else {
  log("👀 Auto-Sync aktif! Menunggu perubahan kode di src/, index.html, style.css, favicon.svg...");
  log("   Setiap simpan kode → otomatis build, update portofolio, dan push ke GitHub (delay 4 detik).");
  log("   Tekan Ctrl+C untuk berhenti.\n");

  for (const relTarget of WATCH_TARGETS) {
    const fullPath = path.join(ROOT_DIR, relTarget);
    if (!fs.existsSync(fullPath)) continue;

    const isDir = fs.statSync(fullPath).isDirectory();
    fs.watch(fullPath, { recursive: isDir }, (_eventType, filename) => {
      const changed = filename ? `${relTarget}/${filename}` : relTarget;
      scheduleSync(`ubah ${changed}`);
    });
  }
}
