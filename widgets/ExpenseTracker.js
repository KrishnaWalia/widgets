// ExpenseTracker.js
// Single-file Scriptable expense tracker widget (Medium & Large).
// Stores files under iCloud Drive/Scriptable/expenses/:
//   - YYYY-summary.txt               (plain-text yearly summary)
//   - YYYY-MM/budget.json            (monthly budget)
//   - YYYY-MM/YYYY-MM-DD.csv         (daily entries + TOTAL; Numbers/CSV only, no daily .txt)
//   - YYYY-MM/YYYY-MM-summary.csv    (monthly totals, category totals, ledger; opens in Numbers)
//   - YYYY-MM/YYYY-MM-summary.txt    (plain-text monthly preview)

// ===== Settings =====
const ROOT_FOLDER = "expenses";
const WIDGET_CACHE_FILE = "expense_tracker_widget_cache.json";
const WIDGET_REFRESH_MINUTES = 5;
const SHORTCUT_NAME = "Add Expense";
const DEFAULT_MONTHLY_BUDGET = 0; // Or set in-app via "Set Monthly Budget"
const CATEGORIES = [
  "Food",
  "Transport",
  "Shopping",
  "Bills",
  "Health",
  "Entertainment",
  "Other",
];

const COLORS = {
  bg: "#0f1115",
  text: "#ffffff",
  accent: "#7dd3a8",
  muted: "#8b93a1",
};

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// ===== Date & Formatting Helpers =====
function pad2(n) {
  return String(n).padStart(2, "0");
}

function getLocalDateParts(date) {
  const d = date || new Date();
  const year = d.getFullYear();
  const month = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const hour = pad2(d.getHours());
  const minute = pad2(d.getMinutes());
  return {
    yearKey: String(year),
    monthKey: year + "-" + month,
    dateKey: year + "-" + month + "-" + day,
    timeKey: hour + ":" + minute,
    monthLabel: MONTH_NAMES[d.getMonth()] + " " + year,
  };
}

function roundMoney(n) {
  return Math.round(n * 100) / 100;
}

function parseAmount(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? roundMoney(value) : NaN;
  }
  if (typeof value !== "string") return NaN;
  const cleaned = value.replace(/[₹,\s]/g, "");
  if (!cleaned) return NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? roundMoney(parsed) : NaN;
}

function formatIndianInteger(intStr) {
  if (intStr.length <= 3) return intStr;
  const lastThree = intStr.slice(-3);
  const rest = intStr.slice(0, -3);
  const grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return grouped + "," + lastThree;
}

function formatINR(amount) {
  const rounded = roundMoney(Number(amount) || 0);
  const negative = rounded < 0;
  const abs = Math.abs(rounded);
  const hasPaise = Math.round(abs * 100) % 100 !== 0;
  const fixed = hasPaise ? abs.toFixed(2) : String(Math.round(abs));
  const parts = fixed.split(".");
  const formatted = formatIndianInteger(parts[0]) + (parts[1] ? "." + parts[1] : "");
  return (negative ? "-₹" : "₹") + formatted;
}

// ===== CSV Helpers (RFC-4180) =====
function csvEscape(value) {
  const str = String(value === null || value === undefined ? "" : value);
  if (/[",\r\n]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function csvRow(fields) {
  return fields.map(csvEscape).join(",");
}

function parseCSV(text) {
  if (!text) return [];
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// ===== Storage (iCloud Drive/Scriptable/expenses/YYYY-MM/) =====
function getFileManager() {
  return FileManager.iCloud();
}

function writeLocalCache(now, stats) {
  try {
    const localFm = FileManager.local();
    const cachePath = localFm.joinPath(
      localFm.documentsDirectory(),
      WIDGET_CACHE_FILE
    );
    const payload = {
      monthKey: now.monthKey,
      dateKey: now.dateKey,
      budget: stats.budget,
      monthTotal: stats.monthTotal,
      todayTotal: stats.todayTotal,
      remaining: stats.remaining,
      pctUsed: stats.pctUsed,
      updatedAt: Date.now(),
    };
    localFm.writeString(cachePath, JSON.stringify(payload));
  } catch (_) {
    // Non-fatal: iCloud remains the primary store
  }
}

function readLocalCache() {
  try {
    const localFm = FileManager.local();
    const cachePath = localFm.joinPath(
      localFm.documentsDirectory(),
      WIDGET_CACHE_FILE
    );
    if (!localFm.fileExists(cachePath)) return null;
    const raw = localFm.readString(cachePath);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function ensureMonthDirectory(fm, monthKey) {
  const baseDir = fm.joinPath(fm.documentsDirectory(), ROOT_FOLDER);
  if (!fm.fileExists(baseDir)) {
    fm.createDirectory(baseDir);
  }
  const monthDir = fm.joinPath(baseDir, monthKey);
  if (!fm.fileExists(monthDir)) {
    fm.createDirectory(monthDir);
  }
  return monthDir;
}

function downloadWithTimeout(fm, filePath, ms) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = Timer.schedule(ms, false, () => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    });
    Promise.resolve(fm.downloadFileFromiCloud(filePath))
      .then(() => {
        if (!settled) {
          settled = true;
          timer.invalidate();
          resolve(true);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          timer.invalidate();
          resolve(false);
        }
      });
  });
}

async function readTextFileSafe(fm, filePath) {
  if (!fm.fileExists(filePath)) return null;
  try {
    if (!fm.isFileDownloaded(filePath)) {
      await downloadWithTimeout(fm, filePath, 2000);
    }
    return fm.readString(filePath);
  } catch (_) {
    return null;
  }
}

async function loadBudget(fm, monthDir) {
  const budgetPath = fm.joinPath(monthDir, "budget.json");
  const raw = await readTextFileSafe(fm, budgetPath);
  if (!raw) return roundMoney(DEFAULT_MONTHLY_BUDGET);
  try {
    const parsed = JSON.parse(raw);
    const val = parseAmount(parsed && parsed.budget);
    return Number.isFinite(val) && val >= 0 ? val : roundMoney(DEFAULT_MONTHLY_BUDGET);
  } catch (_) {
    return roundMoney(DEFAULT_MONTHLY_BUDGET);
  }
}

function saveBudget(fm, monthDir, monthKey, budget) {
  const budgetPath = fm.joinPath(monthDir, "budget.json");
  const payload = {
    month: monthKey,
    budget: roundMoney(budget),
    updatedAt: new Date().toISOString(),
  };
  fm.writeString(budgetPath, JSON.stringify(payload, null, 2));
}

function parseDailyEntries(csvText) {
  const rows = parseCSV(csvText);
  const entries = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < 4) continue;
    const first = (r[0] || "").trim();
    if (!first || first === "Date" || first === "TOTAL") continue;
    const amount = parseAmount(r[2]);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    entries.push({
      date: first,
      time: (r[1] || "").trim(),
      amount: amount,
      category: (r[3] || "Other").trim() || "Other",
      subcategory: (r[4] || "").trim(),
    });
  }
  return entries;
}

function writeDailyCSV(fm, monthDir, dateKey, entries) {
  const dayTotal = roundMoney(entries.reduce((sum, e) => sum + e.amount, 0));
  const lines = [csvRow(["Date", "Time", "Amount", "Category", "Subcategory"])];
  for (const e of entries) {
    lines.push(
      csvRow([e.date, e.time, e.amount.toFixed(2), e.category, e.subcategory])
    );
  }
  lines.push(csvRow(["TOTAL", "", dayTotal.toFixed(2), "", ""]));
  const dailyPath = fm.joinPath(monthDir, dateKey + ".csv");
  fm.writeString(dailyPath, lines.join("\n") + "\n");
}

async function loadMonthEntries(fm, monthDir) {
  if (!fm.fileExists(monthDir)) return [];
  let names = [];
  try {
    names = fm.listContents(monthDir);
  } catch (_) {
    return [];
  }

  const dailyFiles = names
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.csv$/.test(name))
    .sort();

  const all = [];
  for (const fileName of dailyFiles) {
    const filePath = fm.joinPath(monthDir, fileName);
    const raw = await readTextFileSafe(fm, filePath);
    if (!raw) continue;
    const dayEntries = parseDailyEntries(raw);
    for (const entry of dayEntries) {
      all.push(entry);
    }
  }
  return all;
}

function computeStats(entries, budget, todayKey) {
  let monthTotal = 0;
  let todayTotal = 0;
  const byCategory = {};
  const byDay = {};

  for (const e of entries) {
    monthTotal = roundMoney(monthTotal + e.amount);
    if (e.date === todayKey) {
      todayTotal = roundMoney(todayTotal + e.amount);
    }
    if (!byCategory[e.category]) {
      byCategory[e.category] = { total: 0, count: 0 };
    }
    byCategory[e.category].total = roundMoney(byCategory[e.category].total + e.amount);
    byCategory[e.category].count += 1;

    if (!byDay[e.date]) {
      byDay[e.date] = { total: 0, count: 0 };
    }
    byDay[e.date].total = roundMoney(byDay[e.date].total + e.amount);
    byDay[e.date].count += 1;
  }

  const remaining = budget > 0 ? roundMoney(budget - monthTotal) : 0;
  const pctUsed = budget > 0 ? Math.round((monthTotal / budget) * 100) : 0;

  return {
    budget: roundMoney(budget),
    monthTotal,
    todayTotal,
    remaining,
    pctUsed,
    byCategory,
    byDay,
  };
}

function writeMonthlyReports(fm, monthDir, monthKey, entries, stats) {
  const categoryList = Object.keys(stats.byCategory).sort(
    (a, b) => stats.byCategory[b].total - stats.byCategory[a].total
  );
  const dayList = Object.keys(stats.byDay).sort();

  // 1. Monthly CSV (opens cleanly in Apple Numbers)
  const csvLines = [
    csvRow(["Month", monthKey]),
    csvRow(["Monthly Budget", stats.budget.toFixed(2)]),
    csvRow(["Total Spent", stats.monthTotal.toFixed(2)]),
    csvRow(["Remaining", stats.remaining.toFixed(2)]),
    "",
    csvRow(["Category", "Total", "Count"]),
  ];

  for (const cat of categoryList) {
    csvLines.push(
      csvRow([cat, stats.byCategory[cat].total.toFixed(2), stats.byCategory[cat].count])
    );
  }

  csvLines.push("");
  csvLines.push(csvRow(["Date", "Time", "Amount", "Category", "Subcategory"]));
  for (const e of entries) {
    csvLines.push(
      csvRow([e.date, e.time, e.amount.toFixed(2), e.category, e.subcategory])
    );
  }
  csvLines.push(csvRow(["TOTAL", "", stats.monthTotal.toFixed(2), "", ""]));

  fm.writeString(
    fm.joinPath(monthDir, monthKey + "-summary.csv"),
    csvLines.join("\n") + "\n"
  );

  // 2. Monthly TXT preview
  const txtLines = [
    "EXPENSE SUMMARY — " + monthKey,
    "========================================",
    "Monthly Budget : " + (stats.budget > 0 ? formatINR(stats.budget) : "Not set"),
    "Total Spent    : " + formatINR(stats.monthTotal),
    "Remaining      : " +
      (stats.budget > 0
        ? formatINR(stats.remaining) + " (" + stats.pctUsed + "% used)"
        : "N/A"),
    "",
    "BY CATEGORY",
    "----------------------------------------",
  ];

  if (categoryList.length === 0) {
    txtLines.push("(No expenses yet)");
  } else {
    for (const cat of categoryList) {
      const info = stats.byCategory[cat];
      txtLines.push(
        cat.padEnd(15, " ") + ": " + formatINR(info.total) + " (" + info.count + ")"
      );
    }
  }

  txtLines.push("");
  txtLines.push("DAILY TOTALS");
  txtLines.push("----------------------------------------");
  if (dayList.length === 0) {
    txtLines.push("(No expenses yet)");
  } else {
    for (const day of dayList) {
      const info = stats.byDay[day];
      txtLines.push(
        day + "     : " + formatINR(info.total) + " (" + info.count + ")"
      );
    }
  }

  txtLines.push("");
  txtLines.push("ENTRIES");
  txtLines.push("----------------------------------------");
  if (entries.length === 0) {
    txtLines.push("(No expenses yet)");
  } else {
    for (const e of entries) {
      const note = e.subcategory ? " | " + e.subcategory : "";
      txtLines.push(
        e.date +
          " " +
          (e.time || "--:--") +
          " | " +
          formatINR(e.amount) +
          " | " +
          e.category +
          note
      );
    }
  }

  fm.writeString(
    fm.joinPath(monthDir, monthKey + "-summary.txt"),
    txtLines.join("\n") + "\n"
  );
}

async function writeYearlyReport(fm, yearKey, currentMonthCache) {
  const baseDir = fm.joinPath(fm.documentsDirectory(), ROOT_FOLDER);
  if (!fm.fileExists(baseDir)) {
    fm.createDirectory(baseDir);
  }

  let names = [];
  try {
    names = fm.listContents(baseDir);
  } catch (_) {
    names = [];
  }

  const monthPattern = new RegExp("^" + yearKey + "-\\d{2}$");
  const monthFolders = names
    .filter((name) => {
      if (!monthPattern.test(name)) return false;
      const full = fm.joinPath(baseDir, name);
      return fm.isDirectory(full);
    })
    .sort();

  let yearTotal = 0;
  let yearBudget = 0;
  let totalEntries = 0;
  const byCategory = {};
  const monthRows = [];

  for (const monthKey of monthFolders) {
    const mDir = fm.joinPath(baseDir, monthKey);
    const useCache =
      currentMonthCache && currentMonthCache.monthKey === monthKey;
    const budget = useCache
      ? currentMonthCache.budget
      : await loadBudget(fm, mDir);
    const entries = useCache
      ? currentMonthCache.entries
      : await loadMonthEntries(fm, mDir);

    let monthSpent = 0;
    for (const e of entries) {
      monthSpent = roundMoney(monthSpent + e.amount);
      if (!byCategory[e.category]) {
        byCategory[e.category] = { total: 0, count: 0 };
      }
      byCategory[e.category].total = roundMoney(
        byCategory[e.category].total + e.amount
      );
      byCategory[e.category].count += 1;
    }

    yearTotal = roundMoney(yearTotal + monthSpent);
    if (budget > 0) {
      yearBudget = roundMoney(yearBudget + budget);
    }
    totalEntries += entries.length;
    monthRows.push({
      monthKey: monthKey,
      spent: monthSpent,
      budget: budget,
      count: entries.length,
    });
  }

  const yearRemaining = yearBudget > 0 ? roundMoney(yearBudget - yearTotal) : 0;
  const yearPct = yearBudget > 0 ? Math.round((yearTotal / yearBudget) * 100) : 0;
  const categoryList = Object.keys(byCategory).sort(
    (a, b) => byCategory[b].total - byCategory[a].total
  );

  const txtLines = [
    "YEARLY EXPENSE SUMMARY — " + yearKey,
    "========================================",
    "Total Budget   : " + (yearBudget > 0 ? formatINR(yearBudget) : "Not set"),
    "Total Spent    : " + formatINR(yearTotal),
    "Remaining      : " +
      (yearBudget > 0
        ? formatINR(yearRemaining) + " (" + yearPct + "% used)"
        : "N/A"),
    "Entries        : " + totalEntries,
    "",
    "BY MONTH",
    "----------------------------------------",
  ];

  if (monthRows.length === 0) {
    txtLines.push("(No monthly data yet)");
  } else {
    for (const m of monthRows) {
      const budgetPart = m.budget > 0 ? " / " + formatINR(m.budget) : "";
      txtLines.push(
        m.monthKey +
          "        : " +
          formatINR(m.spent) +
          budgetPart +
          " (" +
          m.count +
          ")"
      );
    }
  }

  txtLines.push("");
  txtLines.push("BY CATEGORY");
  txtLines.push("----------------------------------------");
  if (categoryList.length === 0) {
    txtLines.push("(No expenses yet)");
  } else {
    for (const cat of categoryList) {
      const info = byCategory[cat];
      txtLines.push(
        cat.padEnd(15, " ") +
          ": " +
          formatINR(info.total) +
          " (" +
          info.count +
          ")"
      );
    }
  }

  fm.writeString(
    fm.joinPath(baseDir, yearKey + "-summary.txt"),
    txtLines.join("\n") + "\n"
  );
}

async function addExpense(amountInput, categoryInput, subcategoryInput) {
  const amount = parseAmount(amountInput);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Amount must be a number greater than 0.");
  }

  const category = String(categoryInput || "").trim() || "Other";
  const subcategory = String(subcategoryInput || "").trim();

  const fm = getFileManager();
  const now = getLocalDateParts(new Date());
  const monthDir = ensureMonthDirectory(fm, now.monthKey);

  const dailyPath = fm.joinPath(monthDir, now.dateKey + ".csv");
  const existingRaw = await readTextFileSafe(fm, dailyPath);
  const dayEntries = existingRaw ? parseDailyEntries(existingRaw) : [];

  dayEntries.push({
    date: now.dateKey,
    time: now.timeKey,
    amount: amount,
    category: category,
    subcategory: subcategory,
  });

  writeDailyCSV(fm, monthDir, now.dateKey, dayEntries);

  const budget = await loadBudget(fm, monthDir);
  const allEntries = await loadMonthEntries(fm, monthDir);
  const stats = computeStats(allEntries, budget, now.dateKey);
  writeMonthlyReports(fm, monthDir, now.monthKey, allEntries, stats);
  await writeYearlyReport(fm, now.yearKey, {
    monthKey: now.monthKey,
    budget,
    entries: allEntries,
  });
  writeLocalCache(now, stats);

  return { entry: dayEntries[dayEntries.length - 1], stats, now };
}

async function updateMonthlyBudget(budgetInput) {
  const budget = parseAmount(budgetInput);
  if (!Number.isFinite(budget) || budget < 0) {
    throw new Error("Budget must be 0 or greater.");
  }

  const fm = getFileManager();
  const now = getLocalDateParts(new Date());
  const monthDir = ensureMonthDirectory(fm, now.monthKey);

  saveBudget(fm, monthDir, now.monthKey, budget);

  const allEntries = await loadMonthEntries(fm, monthDir);
  const stats = computeStats(allEntries, budget, now.dateKey);
  writeMonthlyReports(fm, monthDir, now.monthKey, allEntries, stats);
  await writeYearlyReport(fm, now.yearKey, {
    monthKey: now.monthKey,
    budget,
    entries: allEntries,
  });
  writeLocalCache(now, stats);

  return { stats, now };
}

// ===== Widget Builder (Medium & Large) =====
async function buildWidget(familyOverride) {
  const fm = getFileManager();
  const now = getLocalDateParts(new Date());
  const monthDir = ensureMonthDirectory(fm, now.monthKey);

  const budget = await loadBudget(fm, monthDir);
  const entries = await loadMonthEntries(fm, monthDir);
  let stats = computeStats(entries, budget, now.dateKey);

  const localCache = readLocalCache();
  if (
    localCache &&
    localCache.monthKey === now.monthKey &&
    localCache.dateKey === now.dateKey &&
    typeof localCache.updatedAt === "number"
  ) {
    const summaryPath = fm.joinPath(monthDir, now.monthKey + "-summary.txt");
    let icloudModMs = 0;
    if (fm.fileExists(summaryPath)) {
      try {
        const modDate = fm.modificationDate(summaryPath);
        if (modDate) icloudModMs = modDate.getTime();
      } catch (_) {}
    }
    if (localCache.updatedAt > icloudModMs) {
      stats = {
        budget: roundMoney(localCache.budget),
        monthTotal: roundMoney(localCache.monthTotal),
        todayTotal: roundMoney(localCache.todayTotal),
        remaining: roundMoney(localCache.remaining),
        pctUsed: localCache.pctUsed,
        byCategory: stats.byCategory,
        byDay: stats.byDay,
      };
    }
  }

  const family = familyOverride || config.widgetFamily || "medium";
  const isLarge = family === "large";

  const widget = new ListWidget();
  widget.backgroundColor = new Color(COLORS.bg);
  widget.refreshAfterDate = new Date(
    Date.now() + 1000 * 60 * WIDGET_REFRESH_MINUTES
  );
  widget.setPadding(
    isLarge ? 24 : 18,
    isLarge ? 24 : 20,
    isLarge ? 24 : 18,
    isLarge ? 24 : 20
  );

  if (SHORTCUT_NAME) {
    widget.url =
      "shortcuts://run-shortcut?name=" + encodeURIComponent(SHORTCUT_NAME);
  }

  widget.addSpacer();

  // Main number (1 line)
  let mainString;
  if (stats.budget > 0) {
    mainString =
      stats.remaining >= 0
        ? formatINR(stats.remaining) + " left"
        : formatINR(stats.remaining) + " over";
  } else {
    mainString = formatINR(stats.monthTotal) + " spent";
  }

  const mainText = widget.addText(mainString);
  mainText.textColor = new Color(COLORS.text);
  mainText.font = Font.boldSystemFont(isLarge ? 42 : 32);
  mainText.lineLimit = 1;
  mainText.minimumScaleFactor = 0.55;

  widget.addSpacer(isLarge ? 12 : 8);

  // Supporting line 1 (accent)
  const line1String =
    stats.budget > 0
      ? "Spent " +
        formatINR(stats.monthTotal) +
        " / " +
        formatINR(stats.budget) +
        " (" +
        stats.pctUsed +
        "%)"
      : "No monthly budget set";

  const line1 = widget.addText(line1String);
  line1.textColor = new Color(COLORS.accent);
  line1.font = Font.boldSystemFont(isLarge ? 17 : 14);
  line1.lineLimit = 1;
  line1.minimumScaleFactor = 0.65;

  widget.addSpacer(isLarge ? 6 : 4);

  // Supporting line 2 (muted)
  const line2String =
    stats.budget > 0
      ? "Today " + formatINR(stats.todayTotal) + " · " + now.monthLabel
      : "Today " + formatINR(stats.todayTotal) + " · Open app to set budget";

  const line2 = widget.addText(line2String);
  line2.textColor = new Color(COLORS.muted);
  line2.font = Font.systemFont(isLarge ? 15 : 13);
  line2.lineLimit = 1;
  line2.minimumScaleFactor = 0.65;

  widget.addSpacer();

  return widget;
}

// ===== Shortcut Input Handler =====
function getFieldCaseInsensitive(obj, keyName) {
  if (!obj || typeof obj !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, keyName)) {
    return obj[keyName];
  }
  const target = keyName.toLowerCase();
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target) {
      return obj[keys[i]];
    }
  }
  return undefined;
}

function parseShortcutPayload(rawInput) {
  if (Array.isArray(rawInput)) {
    return rawInput.length > 0 ? parseShortcutPayload(rawInput[0]) : null;
  }
  if (rawInput && typeof rawInput === "object") {
    return rawInput;
  }
  if (typeof rawInput === "string") {
    const trimmed = rawInput.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") return parsed;
    } catch (_) {
      // Fallback: "amount|category|subcategory"
      const parts = trimmed.split("|");
      if (parts.length >= 2) {
        return {
          amount: parts[0],
          category: parts[1],
          subcategory: parts.slice(2).join("|"),
        };
      }
    }
  }
  return null;
}

async function handleShortcut(rawInput) {
  try {
    const payload = parseShortcutPayload(rawInput);
    if (!payload) {
      throw new Error(
        "Invalid shortcut input (" +
          typeof rawInput +
          "). Expected Dictionary { amount, category, subcategory }."
      );
    }

    if (getFieldCaseInsensitive(payload, "action") === "setBudget") {
      const res = await updateMonthlyBudget(
        getFieldCaseInsensitive(payload, "budget")
      );
      Script.setShortcutOutput(
        "Budget set to " + formatINR(res.stats.budget) + " for " + res.now.monthKey
      );
      return;
    }

    const res = await addExpense(
      getFieldCaseInsensitive(payload, "amount"),
      getFieldCaseInsensitive(payload, "category"),
      getFieldCaseInsensitive(payload, "subcategory")
    );
    const tail =
      res.stats.budget > 0
        ? "Left: " + formatINR(res.stats.remaining)
        : "Month: " + formatINR(res.stats.monthTotal);
    Script.setShortcutOutput(
      "Saved " + formatINR(res.entry.amount) + " (" + res.entry.category + ") · " + tail
    );
  } catch (err) {
    Script.setShortcutOutput("Error: " + (err.message || String(err)));
  }
}

// ===== In-App UI Helpers =====
async function showAlert(title, message) {
  const alert = new Alert();
  alert.title = title;
  alert.message = message;
  alert.addAction("OK");
  await alert.present();
}

async function promptAddExpenseInApp() {
  const amountAlert = new Alert();
  amountAlert.title = "Add Expense";
  amountAlert.message = "Enter amount in ₹ and optional note.";
  amountAlert.addTextField("Amount (e.g. 250)");
  amountAlert.addTextField("Subcategory / note (optional)");
  amountAlert.addAction("Next: Category");
  amountAlert.addCancelAction("Cancel");

  const nextIdx = await amountAlert.present();
  if (nextIdx === -1) return;

  const amountRaw = amountAlert.textFieldValue(0);
  const subcategory = amountAlert.textFieldValue(1);

  const catAlert = new Alert();
  catAlert.title = "Choose Category";
  for (const cat of CATEGORIES) {
    catAlert.addAction(cat);
  }
  catAlert.addCancelAction("Cancel");

  const catIdx = await catAlert.presentSheet();
  if (catIdx === -1) return;

  const category = CATEGORIES[catIdx] || "Other";

  try {
    const res = await addExpense(amountRaw, category, subcategory);
    const summary =
      res.stats.budget > 0
        ? "Remaining: " + formatINR(res.stats.remaining)
        : "Month total: " + formatINR(res.stats.monthTotal);
    await showAlert(
      "Expense Saved",
      formatINR(res.entry.amount) + " · " + res.entry.category + "\n" + summary
    );
  } catch (err) {
    await showAlert("Could Not Save", err.message || String(err));
  }
}

async function promptBudgetInApp() {
  const fm = getFileManager();
  const now = getLocalDateParts(new Date());
  const monthDir = ensureMonthDirectory(fm, now.monthKey);
  const current = await loadBudget(fm, monthDir);

  const alert = new Alert();
  alert.title = "Monthly Budget (" + now.monthLabel + ")";
  alert.message = "Enter your monthly budget in ₹.";
  alert.addTextField("e.g. 30000", current > 0 ? String(current) : "");
  alert.addAction("Save Budget");
  alert.addCancelAction("Cancel");

  const idx = await alert.present();
  if (idx === -1) return;

  try {
    const res = await updateMonthlyBudget(alert.textFieldValue(0));
    await showAlert(
      "Budget Updated",
      now.monthLabel + ": " + formatINR(res.stats.budget)
    );
  } catch (err) {
    await showAlert("Invalid Budget", err.message || String(err));
  }
}

async function showMonthlyTxtInApp() {
  const fm = getFileManager();
  const now = getLocalDateParts(new Date());
  const monthDir = ensureMonthDirectory(fm, now.monthKey);
  const txtPath = fm.joinPath(monthDir, now.monthKey + "-summary.txt");
  const content = await readTextFileSafe(fm, txtPath);
  if (!content) {
    await showAlert(
      "No Summary Yet",
      "Add an expense or set a budget to generate " + now.monthKey + "-summary.txt."
    );
    return;
  }
  await showAlert(now.monthKey + " Summary", content);
}

async function showYearlyTxtInApp() {
  const fm = getFileManager();
  const now = getLocalDateParts(new Date());
  const baseDir = fm.joinPath(fm.documentsDirectory(), ROOT_FOLDER);
  const txtPath = fm.joinPath(baseDir, now.yearKey + "-summary.txt");
  const content = await readTextFileSafe(fm, txtPath);
  if (!content) {
    await showAlert(
      "No Yearly Summary Yet",
      "Add an expense or set a budget to generate " +
        now.yearKey +
        "-summary.txt."
    );
    return;
  }
  await showAlert(now.yearKey + " Yearly Summary", content);
}

async function runInAppMenu() {
  const menu = new Alert();
  menu.title = "ExpenseTracker";
  menu.message = "Choose an action:";
  menu.addAction("Add Expense");
  menu.addAction("Set Monthly Budget");
  menu.addAction("Preview Medium Widget");
  menu.addAction("Preview Large Widget");
  menu.addAction("View Monthly Summary (.txt)");
  menu.addAction("View Yearly Summary (.txt)");
  menu.addCancelAction("Cancel");

  const choice = await menu.presentSheet();
  if (choice === 0) {
    await promptAddExpenseInApp();
  } else if (choice === 1) {
    await promptBudgetInApp();
  } else if (choice === 2) {
    const w = await buildWidget("medium");
    await w.presentMedium();
  } else if (choice === 3) {
    const w = await buildWidget("large");
    await w.presentLarge();
  } else if (choice === 4) {
    await showMonthlyTxtInApp();
  } else if (choice === 5) {
    await showYearlyTxtInApp();
  }
}

// ===== Entry Point =====
function getShortcutInput() {
  if (args.shortcutParameter !== null && args.shortcutParameter !== undefined) {
    return args.shortcutParameter;
  }
  if (Array.isArray(args.plainTexts) && args.plainTexts.length > 0) {
    return args.plainTexts[0];
  }
  return null;
}

async function main() {
  const shortcutInput = getShortcutInput();
  if (shortcutInput !== null) {
    await handleShortcut(shortcutInput);
    Script.complete();
    return;
  }

  if (config.runsWithSiri) {
    Script.setShortcutOutput(
      "Error: No input received. In Run Script, set Parameter to Dictionary."
    );
    Script.complete();
    return;
  }

  if (config.runsInWidget) {
    const widget = await buildWidget();
    Script.setWidget(widget);
    Script.complete();
    return;
  }

  await runInAppMenu();
  Script.complete();
}

await main();
