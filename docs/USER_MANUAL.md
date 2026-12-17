# AM-Enterprise DMS — User Manual

Welcome to **AM-Enterprise**, your Distribution Management System. This guide explains how to use each part of the application in plain language.

---

## 1. Signing In & Switching Companies

1. Open the web application and sign in with your **email** and **password**.
2. **First-time staff sign-in:** If an administrator created your account with a temporary password, you will be asked to choose a new personal password before accessing any company data.
3. **Forgot password:** Use the **Forgot Password** link on the sign-in screen to receive a password reset link by email.
4. **Switching companies:** If your account belongs to more than one distribution company, use the **Company Switcher** at the top of the screen to switch between them. Every company's products, stock, invoices, customers, and reports are completely separate.

---

## 2. Dashboard (Operational Cockpit)

The **Dashboard** gives you a quick daily snapshot of your active company:

- **Key metrics:** Total sales revenue, purchases, receivables/balances due, and low-stock or expiring-batch alerts.
- **Trends & charts:** Recent sales and operational activity at a glance.
- **Quick navigation:** Jump straight into creating invoices, recording purchases, or checking stock alerts.

---

## 3. Products

Go to **Catalog → Products** to manage the items you buy and sell.

- **Adding a product:** Click **New Product**, enter the product name, select a **Category** and **Brand**, choose the unit (e.g., piece, pack, carton), set **Unit Cost**, **Retail Price**, and **Wholesale Price**, and configure GST applicability and tax rate if needed.
- **Automatic SKU:** Every new product receives a unique, permanent **SKU** generated automatically from your company's SKU format (configured in Company Settings).
- **Editing & status:** Open any product to update pricing, tax settings, or mark it inactive so it no longer appears in new transactions while preserving historical invoices.
- **Search & filter:** Search by product name or SKU, or filter by category and brand.

---

## 4. Inventory & Batches

### Stock Adjustments (`Catalog → Stock Adjustments`)

The **Stock & Inventory** screen has three tabs:

1. **Inventory:** Shows each product's current on-hand quantity, reorder level, and stock status.
   - Use **Adjust Stock** (Stock Correction) when physical warehouse counts differ from the system due to breakage, spoilage, or count variance. Always enter a clear reason—the system will refuse any adjustment that would take stock below zero.
2. **Batches:** Shows all stock batches for your products along with batch numbers, unit cost, remaining quantity, and expiry dates.
3. **Movement Logs:** A complete chronological **movement ledger** showing every stock increase or decrease (purchases, sales, returns, adjustments), who made it, and the exact quantity before and after.

### Batches (`Catalog → Batches`)

The dedicated **Batches** screen highlights shelf-life and expiry status across your warehouse:

- **FEFO (First-Expiry-First-Out):** When you complete a sale, the system automatically deducts stock from the batch expiring soonest first.
- **Expiry warnings:** Quickly spot batches that are expired or expiring soon so you can prioritize dispatch or write off damaged goods.

---

## 5. Purchases & Suppliers

### Suppliers (`Contacts → Suppliers`)

Go to **Contacts → Suppliers** to maintain your vendor directory (company name, contact person, phone, email, address, and city). Add suppliers here before recording purchases from them.

### Purchases (`Operations → Purchases`)

Go to **Operations → Purchases** to record incoming stock from suppliers:

1. Click **New Purchase** and select the **Supplier**.
2. Add one or more products with received quantities, unit costs, tax, and batch/expiry details (when applicable).
3. Save the purchase. Completed purchases automatically add stock to your inventory and create/update stock batches.
4. **Edit or download PDF:** Open a purchase to review or edit details, or download a formatted **Purchase Order PDF** for your records or vendor.

---

## 6. Sales & Invoices

Go to **Operations → Sales & Invoices** to bill customers and dispatch stock.

### Creating a Sale Invoice

1. Click **New Sale**.
2. Select the **Customer** and choose the **Pricing Tier** (`Retail` or `Wholesale`). Line-item prices pre-fill from the product catalog and can still be adjusted if needed.
3. Optionally assign a **Salesman** (for pack commission tracking) and an **Order Booker** (field agent who booked the order).
4. Choose whether the invoice is a **Cash** or **Credit** sale:
   - Credit sales automatically calculate a **Due Date** using the customer's credit term (or the company default).
   - If the invoice pushes the customer over their **Credit Limit**, the system displays a warning (authorized users can override if permitted).
5. Add line items, quantities, and any discount. Subtotal, GST split (CGST/SGST or IGST for inter-state sales), and final total are calculated automatically.
6. Save the invoice. The server assigns the official sequential invoice code and deducts stock using FEFO batch allocation.

### Managing Invoices

- **Download Invoice PDF / Print Receipt:** Generate a clean A4 tax invoice PDF or thermal-style receipt directly from the invoice list or detail view.
- **Edit / Cancel / Recover:** Authorized users can edit eligible invoices, cancel or soft-delete an invoice (which reverses its stock impact), or recover a cancelled/deleted invoice if sufficient stock is available.

---

## 7. Payments

Go to **Operations → Payments** to record money received from customers.

- **Recording a payment:** Click **Record Payment**, select the **Customer** and the **Sale Invoice** being settled, enter the amount received, and choose the payment method (e.g., Cash, Bank Transfer, Cheque).
- **Partial payments:** You can record multiple partial payments against a single invoice. The remaining unpaid amount stays visible as the invoice's **Balance Due** until paid in full.
- **Payment Receipt PDF:** Download or print a payment receipt PDF for the customer after recording a payment.

---

## 8. Returns

Go to **Operations → Returns** to process customer returns within your company's configured **Return Window** (30 days by default).

1. Click **New Return** and select the original **Sale Invoice**.
2. Click **Populate items from invoice** to pull in the invoiced products, quantities, prices, tax, and proportional discount automatically.
3. Adjust the returned quantities and mark each line's **Condition** (good/restockable vs. damaged).
   - Restockable items return to your sellable inventory; damaged items are logged without inflating sellable stock.
4. Review the **Estimated Return Value** and click **Process Return**.
5. **Store Credit:** Completed returns automatically credit the customer's account as **Store Credit**, reducing their balance due (or creating available credit for future purchases).
6. Download a formatted return document PDF from the returns list if needed.

---

## 9. Customers, Credit & Ledger

### Customers (`Contacts → Customers`)

Manage your customer directory with contact details, address, **Credit Limit**, and custom **Credit Term (days)** overrides.

### Credit (`Money → Credit`)

Track receivables across two tabs:

- **Customers:** Lists every customer's current **Balance Due**, **Overdue** amount, and available **Store Credit**.
- **Outstanding Invoices:** Lists unpaid and partially paid invoices with their due dates so your team can follow up on collections.

### Customer Ledger & Statements

Click any customer to open their **Customer Ledger**:

- View a chronological account of all invoices, returns (credits), and payments with a running balance.
- Filter by date range to prepare a **Customer Statement**.
- **Download Statement PDF** or use **Share on WhatsApp** to send the customer their current statement and balance due quickly.

---

## 10. Reports & Analytics

Go to **Reports → Analytics** for management reporting across five tabs:

- **Sales Report:** Revenue, tax, discounts, and invoice volume over any date range.
- **Purchase Report:** Procurement spend and incoming volume by supplier and period.
- **Inventory Report:** Current stock levels, stock valuation, and low-stock items.
- **Brand Report:** Sales and stock performance broken down by product brand.
- **Aging Report:** Overdue customer balances grouped into **0–30**, **31–60**, **61–90**, and **90+ day** aging buckets for collection follow-up.

---

## 11. Team, Roles & Permissions

### Team (`Settings → Team`)

Manage staff and field personnel across three tabs:

1. **Members & Staff:**
   - **Add staff account:** Enter the staff member's name, email, and role. A one-time temporary password is displayed once—share it privately with the staff member. They will be required to change it on first sign-in.
   - **Change role:** Reassign a member to a different built-in or custom role at any time.
   - **Deactivate / Reactivate:** Deactivating a staff member immediately signs them out and blocks access while keeping their audit history intact. At least one active owner must always remain.
2. **Order Bookers:** Add and manage field order bookers (name, phone, area) without needing software login accounts. Active order bookers can be selected on sale invoices.
3. **Commission:** Calculate **Salesman Commission** on demand for any date range using `Total Packs Sold × Commission Rate Per Pack` across completed invoices.

### Permissions (`Settings → Permissions`)

- **Owner** and **Admin** are built-in roles.
- Create custom roles (for example, *Warehouse Clerk*, *Cashier*, or *Sales Manager*) and toggle exact permissions per module (view, create, edit, delete, credit limit override, etc.).

### Profile (`Settings → Profile`)

Update your own display name and change your account password.

---

## 12. Company Settings

Go to **Settings → Companies** to configure your active company across five tabs:

- **Profile:** Set the company's **Display Name**, **Address**, and **GSTIN** printed on all invoices, receipts, purchase orders, and customer statements.
- **SKU Format:** Configure the template and separator (for example `{BRAND}-{CATEGORY}-{SEQ:5}`) used to generate SKUs for new products. Changing the format applies only to newly created products.
- **Policies:** Configure the **Return Window (days)**, enable or disable returns, and set the company-wide default **Credit Term (days)** (default: 30 days).
- **Brands:** Manage product brands and their short codes used in SKUs and brand reporting.
- **Audit Log:** Review a chronological record of important administrative and operational actions taken within your company.
