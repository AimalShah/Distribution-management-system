/**
 * scripts/record-manual-videos.mjs
 *
 * Records client video manuals (.webm) using Playwright with `recordVideo`.
 * Spawns API (port 4111) and Web (port 5181), authenticates via the real UI
 * using the local-dev seed owner (owner@test.com / admin123), and records:
 *   1. 01-login-and-dashboard.webm
 *   2. 02-products-and-inventory.webm
 *   3. 03-purchases-and-suppliers.webm
 *   4. 04-sales-and-payments.webm
 *   5. 05-returns-reports-and-settings.webm
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const VIDEOS_DIR = path.join(REPO, "docs", "videos");
const TMP_VIDEO_DIR = path.join(VIDEOS_DIR, ".tmp");

fs.mkdirSync(VIDEOS_DIR, { recursive: true });
fs.mkdirSync(TMP_VIDEO_DIR, { recursive: true });

const API_PORT = 4111;
const WEB_PORT = 5181;
const API_URL = `http://localhost:${API_PORT}`;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const LOCAL_DB_URL =
  process.env.QA_TEST_DATABASE_URL?.trim().replace(/^["']|["']$/g, "") ||
  "postgresql://medusa_db:pass1234@localhost:5432/dms_qa_test";
const EMAIL = process.env.QA_EMAIL ?? "owner@test.com";
const PASSWORD = process.env.QA_PASSWORD ?? "admin123";

const log = (msg) => console.log(`[VideoManual] ${msg}`);

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(`Server at ${url} did not start within ${timeoutMs}ms`);
}

function assertNotOnLogin(page, label) {
  if (page.url().includes("/login")) {
    throw new Error(`Redirected to /login during "${label}" — authentication failed`);
  }
}

async function showStep(page, title, subtitle = "") {
  log(`  -> ${title}${subtitle ? ` (${subtitle})` : ""}`);
  await page.evaluate(
    ({ t, s }) => {
      let banner = document.getElementById("__video_step_banner");
      if (!banner) {
        banner = document.createElement("div");
        banner.id = "__video_step_banner";
        banner.style.position = "fixed";
        banner.style.bottom = "24px";
        banner.style.left = "24px";
        banner.style.zIndex = "999999";
        banner.style.background = "rgba(15, 23, 42, 0.92)";
        banner.style.color = "#f8fafc";
        banner.style.padding = "12px 20px";
        banner.style.borderRadius = "10px";
        banner.style.fontFamily = "system-ui, -apple-system, sans-serif";
        banner.style.boxShadow = "0 12px 28px -6px rgba(0, 0, 0, 0.4)";
        banner.style.border = "1px solid rgba(255, 255, 255, 0.14)";
        banner.style.maxWidth = "460px";
        banner.style.pointerEvents = "none";
        document.body.appendChild(banner);
      }
      banner.innerHTML = `<div style="font-weight:700;font-size:14px;color:#38bdf8;margin-bottom:2px;">${t}</div>${
        s ? `<div style="font-size:12px;color:#cbd5e1;">${s}</div>` : ""
      }`;
    },
    { t: title, s: subtitle }
  );
}

async function goAndShow(page, route, title, subtitle, dwellMs = 2400) {
  await page.goto(`${WEB_URL}${route}`, { waitUntil: "networkidle", timeout: 20000 }).catch(async () => {
    await page.waitForLoadState("domcontentloaded");
    await page.waitForTimeout(1000);
  });
  await page.waitForTimeout(600);
  assertNotOnLogin(page, `${title} (${route})`);
  await showStep(page, title, subtitle);
  await page.waitForTimeout(dwellMs);
}

async function recordScenario(browser, filename, storageState, fn) {
  log(`Recording ${filename}...`);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    storageState: storageState ?? undefined,
    recordVideo: {
      dir: TMP_VIDEO_DIR,
      size: { width: 1280, height: 720 },
    },
  });
  const page = await context.newPage();

  let savedState = null;
  try {
    await fn(page, context);
    if (!storageState) {
      savedState = await context.storageState();
    }
  } finally {
    const videoObj = page.video();
    const videoPath = videoObj ? await videoObj.path() : null;
    await context.close();

    if (videoPath && fs.existsSync(videoPath)) {
      const dest = path.join(VIDEOS_DIR, filename);
      fs.renameSync(videoPath, dest);
      const stats = fs.statSync(dest);
      log(`✔ Saved ${filename} (${(stats.size / 1024).toFixed(0)} KB)`);
    } else {
      throw new Error(`No video generated for ${filename}`);
    }
  }
  return savedState;
}

async function main() {
  log("Starting API and Web servers on dedicated ports...");

  const apiEnv = {
    ...process.env,
    PORT: String(API_PORT),
    NODE_ENV: "development",
    DATABASE_URL: LOCAL_DB_URL,
    DATABASE_URL_UNPOOLED: LOCAL_DB_URL,
    CORS_ORIGINS: WEB_URL,
    DMS_ALLOWED_ORIGINS: WEB_URL,
    TRUSTED_ORIGINS: WEB_URL,
    BETTER_AUTH_URL: API_URL,
  };

  const serverEntry = path.join(REPO, "apps", "server", "dist", "index.mjs");
  const apiProcess = fs.existsSync(serverEntry)
    ? spawn("node", [serverEntry], { cwd: REPO, env: apiEnv, stdio: "pipe" })
    : spawn("pnpm", ["--filter", "@dms/server", "dev"], { cwd: REPO, env: apiEnv, stdio: "pipe" });

  apiProcess.stderr.on("data", (d) => {
    const text = d.toString().trim();
    if (text) console.error(`[API] ${text}`);
  });

  const webProcess = spawn("pnpm", ["--filter", "@dms/web", "dev", "--port", String(WEB_PORT), "--strictPort"], {
    cwd: REPO,
    env: {
      ...process.env,
      VITE_API_URL: `${API_URL}/api`,
      VITE_SERVER_URL: API_URL,
      VITE_BETTER_AUTH_URL: API_URL,
    },
    stdio: "pipe",
  });

  webProcess.stderr.on("data", (d) => {
    const text = d.toString().trim();
    if (text) console.error(`[WEB] ${text}`);
  });

  try {
    log(`Waiting for API at ${API_URL}/api/health ...`);
    await waitForServer(`${API_URL}/api/health`, 45000);

    log(`Waiting for Web at ${WEB_URL}/login ...`);
    await waitForServer(`${WEB_URL}/login`, 45000);

    const browser = await chromium.launch({ headless: true, slowMo: 250 });

    // 1. Login & Dashboard (captures authenticated storageState for videos 2-5)
    const storageState = await recordScenario(browser, "01-login-and-dashboard.webm", null, async (page) => {
      await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
      await showStep(page, "Step 1: Sign In", "Signing in with organization owner credentials");
      await page.getByPlaceholder(/Enter your username|Enter your email/i).fill(EMAIL);
      await page.getByPlaceholder("Enter your password").fill(PASSWORD);
      await page.waitForTimeout(800);
      await page.getByRole("button", { name: /Sign In/i }).click();

      await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 20000 });
      await page.waitForTimeout(1500);

      // If landed on onboarding, select first organization
      if (page.url().includes("/onboarding")) {
        const selectBtn = page.getByRole("button", { name: /Select|Open|Continue/i }).first();
        if (await selectBtn.count()) {
          await selectBtn.click();
          await page.waitForURL((url) => !url.pathname.includes("/onboarding"), { timeout: 15000 });
        }
      }

      assertNotOnLogin(page, "Dashboard after login");
      await showStep(page, "Step 2: Dashboard Overview", "Live KPIs: revenue, outstanding balance, and alerts");
      await page.waitForTimeout(2600);

      await page.evaluate(() => window.scrollBy({ top: 380, behavior: "smooth" }));
      await showStep(page, "Step 3: Alerts & Activity", "Monitoring low stock, expiring batches, and overdue accounts");
      await page.waitForTimeout(2400);

      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
      await page.waitForTimeout(800);
    });

    // 2. Products & Inventory
    await recordScenario(browser, "02-products-and-inventory.webm", storageState, async (page) => {
      await goAndShow(page, "/products", "Step 1: Products Catalog", "Browse SKUs, retail/wholesale pricing, brands & GST");
      await goAndShow(page, "/inventory", "Step 2: Inventory Stock Levels", "Track stock on hand, reorder alerts & movement logs");
      await goAndShow(page, "/inventory/batches", "Step 3: Batch & Expiry Tracking", "Monitor FEFO lots and upcoming expiry dates");
    });

    // 3. Purchases & Suppliers (including new Supplier Ledger)
    await recordScenario(browser, "03-purchases-and-suppliers.webm", storageState, async (page) => {
      await goAndShow(page, "/purchases", "Step 1: Purchases & GRN", "Review purchase orders, bills, and stock receipts");
      await goAndShow(page, "/suppliers", "Step 2: Suppliers Directory", "Manage vendors and access each supplier's ledger");

      // Click first Ledger / Statement link if available
      const ledgerLink = page.locator('a[href*="/suppliers/"][href*="/ledger"]').first();
      if (await ledgerLink.count()) {
        await ledgerLink.click();
        await page.waitForLoadState("networkidle").catch(() => {});
        await page.waitForTimeout(1000);
        assertNotOnLogin(page, "Supplier Ledger");
        await showStep(page, "Step 3: Supplier Ledger & Payments", "Track payables, record supplier payments & export statements");
        await page.waitForTimeout(2800);
      }
    });

    // 4. Sales, Payments & Customer Ledger
    await recordScenario(browser, "04-sales-and-payments.webm", storageState, async (page) => {
      await goAndShow(page, "/sales", "Step 1: Sales Invoices", "Create GST invoices, thermal receipts & A4 PDFs");
      await goAndShow(page, "/payments", "Step 2: Customer Payments", "Record allocated, unallocated & store-credit payments");
      await goAndShow(page, "/customers", "Step 3: Customers & Credit", "Manage retailers, credit limits & account ledgers");

      const custLedger = page.locator('a[href*="/customers/"][href*="/ledger"]').first();
      if (await custLedger.count()) {
        await custLedger.click();
        await page.waitForLoadState("networkidle").catch(() => {});
        await page.waitForTimeout(1000);
        assertNotOnLogin(page, "Customer Ledger");
        await showStep(page, "Step 4: Customer Statement", "Running balance ledger with PDF export & WhatsApp share");
        await page.waitForTimeout(2600);
      }
    });

    // 5. Returns, Reports, Team & Company Settings
    await recordScenario(browser, "05-returns-reports-and-settings.webm", storageState, async (page) => {
      await goAndShow(page, "/returns", "Step 1: Returns & Credit Notes", "Process sale/purchase returns and issue credit notes");
      await goAndShow(page, "/reports", "Step 2: Reports & CSV Export", "Sales, purchase, inventory, brand & aging analytics");
      await goAndShow(page, "/users", "Step 3: Team & Salesmen", "Manage staff accounts, roles, order bookers & commissions");
      await goAndShow(page, "/settings/company", "Step 4: Company Settings", "Configure SKU format, invoice prefix & return policies");
    });

    await browser.close();
    log("All 5 manual videos recorded successfully!");
  } finally {
    log("Cleaning up server processes & temp directory...");
    try {
      apiProcess.kill("SIGTERM");
    } catch {}
    try {
      webProcess.kill("SIGTERM");
    } catch {}
    try {
      fs.rmSync(TMP_VIDEO_DIR, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error("[VideoManual] FATAL:", err);
  process.exit(1);
});
