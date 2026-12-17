# Distribution Management System — Video Manual

Welcome to the official video walkthrough manual for the **Distribution Management System (DMS)**. This document indexes all step-by-step product walkthrough `.webm` videos located in `docs/videos/`. Each video demonstrates core workflows, featuring live navigation, inventory management, purchasing, sales, payments, returns, reporting, and enterprise settings.

---

## Video Index

### 1. Login & Dashboard (`01-login-and-dashboard.webm`)
* **File Path:** `docs/videos/01-login-and-dashboard.webm`
* **Description:** Demonstrates signing into the system as the owner, inspecting the real-time executive dashboard KPIs (revenue, orders, low stock alerts, sales charts), and switching company tenants via the tenant switcher.
* **Step-by-Step Captions:**
  1. **Sign in to DMS:** Enter owner credentials (`owner@test.com` / `SecureAdminPassword123!`).
  2. **Authenticate & Enter:** Authenticate securely via Better Auth and land on the main workspace.
  3. **Dashboard KPIs & Charts:** Review real-time sales overview, revenue metrics, top-selling products, and inventory stock alerts.
  4. **Company Tenant Switcher:** Open the company switcher dropdown to view and switch between active corporate entities.

---

### 2. Products & Inventory (`02-products-and-inventory.webm`)
* **File Path:** `docs/videos/02-products-and-inventory.webm`
* **Description:** Explores the product catalog, SKU management, categories, brands, inventory batch tracking across warehouses, and the stock adjustment dialog.
* **Step-by-Step Captions:**
  1. **Products Catalog:** View all SKUs, pricing tiers, units of measure, categories, and brands.
  2. **Inventory & Batches:** Inspect stock levels on-hand across warehouses and batch expiration tracking.
  3. **Stock Adjustment:** Open the stock adjustment dialog to audit, adjust, or reconcile physical counts.

---

### 3. Purchases & Suppliers (`03-purchases-and-suppliers.webm`)
* **File Path:** `docs/videos/03-purchases-and-suppliers.webm`
* **Description:** Covers the procurement lifecycle, purchase orders, supplier directories, credit terms, and itemized vendor ledgers.
* **Step-by-Step Captions:**
  1. **Purchases List:** Review historical purchase orders, inbound shipments, and receiving statuses.
  2. **Suppliers Directory:** Manage vendor profiles, contact information, and payable balances.
  3. **Supplier Ledger & Statement:** Open a supplier ledger to inspect itemized bills, purchase history, and settled payments.

---

### 4. Sales & Payments (`04-sales-and-payments.webm`)
* **File Path:** `docs/videos/04-sales-and-payments.webm`
* **Description:** Demonstrates sales order entry, invoicing, payment collection across cash and bank channels, customer accounts, and customer aging/ledgers.
* **Step-by-Step Captions:**
  1. **Sales Invoices List:** View order fulfillment, delivery statuses, and invoice totals.
  2. **Payments & Collections:** Track incoming customer payments, cash receipts, and transaction references.
  3. **Customers & Customer Ledger:** Inspect buyer directories and open individual customer ledgers for outstanding balances and payment history.

---

### 5. Returns, Reports & Settings (`05-returns-reports-and-settings.webm`)
* **File Path:** `docs/videos/05-returns-reports-and-settings.webm`
* **Description:** Explores returns processing, financial and inventory reporting tabs with CSV exports, team member roles, and company configuration settings.
* **Step-by-Step Captions:**
  1. **Returns & Claims:** Handle damaged or returned goods, refunds, and replacement workflows.
  2. **Reports & Analytics:** Navigate financial reports, sales summaries, and export data via CSV.
  3. **Company Settings & Team:** Manage user permissions, role-based access control, order bookers, and enterprise profile settings.

---

## Technical Specifications

- **Resolution:** 1280 x 720 HD
- **Container / Format:** WebM (`.webm`)
- **Recording Engine:** Playwright (`recordVideo`) with on-screen step banners (`waitForTimeout(1200)` and `slowMo: 450`).
- **Ports Used during Generation:** API Server on `:4111`, Web App on `:5181`.
