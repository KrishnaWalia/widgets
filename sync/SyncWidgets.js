// SyncWidgets.js
// Upload this file ONCE to iCloud Drive/Scriptable/ (via icloud.com/iclouddrive).
// Run it inside the Scriptable app on iPhone to pull all /widgets/*.js files
// from your public GitHub repository into iCloud Drive/Scriptable/.

// ===== Settings =====
const GITHUB_OWNER = "KrishnaWalia";
const GITHUB_REPO = "Iphone-widgets";
const GITHUB_BRANCH = "main";
const WIDGETS_PATH = "widgets";

const COLORS = {
  bg: "#0f1115",
  text: "#ffffff",
  accent: "#7dd3a8",
  muted: "#8b93a1",
};

// ===== Helpers =====
async function showMessage(title, message) {
  const alert = new Alert();
  alert.title = title;
  alert.message = message;
  alert.addAction("OK");
  await alert.present();
}

async function fetchWidgetsList() {
  const url =
    "https://api.github.com/repos/" +
    encodeURIComponent(GITHUB_OWNER) +
    "/" +
    encodeURIComponent(GITHUB_REPO) +
    "/contents/" +
    encodeURIComponent(WIDGETS_PATH).replace(/%2F/g, "/") +
    "?ref=" +
    encodeURIComponent(GITHUB_BRANCH);

  const req = new Request(url);
  req.headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Scriptable-SyncWidgets",
  };

  let raw;
  try {
    raw = await req.loadString();
  } catch (err) {
    throw new Error("Network error listing /" + WIDGETS_PATH + ": " + err.message);
  }

  const status = req.response ? req.response.statusCode : 0;
  if (status === 403) {
    throw new Error("GitHub API rate limit hit (HTTP 403). Try again later.");
  }
  if (status === 404) {
    throw new Error(
      "Not found (HTTP 404). Check that the repo is public and /" +
        WIDGETS_PATH +
        " exists on branch " +
        GITHUB_BRANCH +
        "."
    );
  }
  if (status !== 200) {
    throw new Error("GitHub API returned HTTP " + status + ".");
  }

  let entries;
  try {
    entries = JSON.parse(raw);
  } catch (_) {
    throw new Error("GitHub API returned invalid JSON.");
  }

  if (!Array.isArray(entries)) {
    throw new Error("/" + WIDGETS_PATH + " is not a directory.");
  }

  return entries.filter(
    (item) =>
      item &&
      item.type === "file" &&
      typeof item.name === "string" &&
      item.name.endsWith(".js") &&
      !item.name.includes("/") &&
      !item.name.includes("..")
  );
}

async function fetchRawFile(repoPath) {
  const encodedPath = encodeURIComponent(repoPath).replace(/%2F/g, "/");
  const url =
    "https://raw.githubusercontent.com/" +
    encodeURIComponent(GITHUB_OWNER) +
    "/" +
    encodeURIComponent(GITHUB_REPO) +
    "/" +
    encodeURIComponent(GITHUB_BRANCH) +
    "/" +
    encodedPath +
    "?t=" +
    Date.now();

  const req = new Request(url);
  req.headers = {
    "User-Agent": "Scriptable-SyncWidgets",
    "Cache-Control": "no-cache",
  };

  let content;
  try {
    content = await req.loadString();
  } catch (err) {
    throw new Error("Network error: " + err.message);
  }

  const status = req.response ? req.response.statusCode : 0;
  if (status !== 200) {
    throw new Error("HTTP " + status);
  }
  if (typeof content !== "string" || content.length === 0) {
    throw new Error("Empty file response");
  }

  return content;
}

async function runSync() {
  const files = await fetchWidgetsList();
  if (files.length === 0) {
    await showMessage(
      "Connected",
      "Reached " +
        GITHUB_OWNER +
        "/" +
        GITHUB_REPO +
        ", but /" +
        WIDGETS_PATH +
        " has no .js files yet."
    );
    return;
  }

  const fm = FileManager.iCloud();
  const rootDir = fm.documentsDirectory();
  const synced = [];
  const failed = [];

  for (const file of files) {
    try {
      const content = await fetchRawFile(file.path);
      const destPath = fm.joinPath(rootDir, file.name);
      fm.writeString(destPath, content);
      synced.push(file.name);
    } catch (err) {
      failed.push(file.name + " (" + err.message + ")");
    }
  }

  const lines = [];
  if (synced.length > 0) {
    lines.push("Synced (" + synced.length + "):\n- " + synced.join("\n- "));
  }
  if (failed.length > 0) {
    lines.push("Failed (" + failed.length + "):\n- " + failed.join("\n- "));
  }

  await showMessage(
    failed.length === 0 ? "Sync Complete" : "Sync Finished With Errors",
    lines.join("\n\n")
  );
}

// ===== Entry Point =====
async function main() {
  if (config.runsInWidget) {
    const w = new ListWidget();
    w.backgroundColor = new Color(COLORS.bg);
    const title = w.addText("SyncWidgets");
    title.textColor = new Color(COLORS.accent);
    title.font = Font.boldSystemFont(14);
    w.addSpacer(4);
    const sub = w.addText("Run in Scriptable app");
    sub.textColor = new Color(COLORS.muted);
    sub.font = Font.systemFont(12);
    Script.setWidget(w);
    Script.complete();
    return;
  }

  if (!GITHUB_OWNER || !GITHUB_REPO) {
    await showMessage(
      "Setup Required",
      "Set GITHUB_OWNER and GITHUB_REPO at the top of SyncWidgets.js."
    );
    Script.complete();
    return;
  }

  try {
    await runSync();
  } catch (err) {
    await showMessage("Sync Failed", err.message || String(err));
  }

  Script.complete();
}

await main();
