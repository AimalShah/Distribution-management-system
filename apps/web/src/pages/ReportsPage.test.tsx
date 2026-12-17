import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { SWRConfig } from "swr";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ReportsPage from "./ReportsPage";

const { apiGet, exportToCsv } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  exportToCsv: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  fetcher: apiGet,
  api: { get: apiGet },
  failureMessage: (err: { message?: string } | undefined, fallback: string) =>
    err?.message ?? fallback,
}));

vi.mock("../lib/csv", () => ({
  exportToCsv,
}));

beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};

  Element.prototype.releasePointerCapture = () => {};

  Element.prototype.scrollIntoView = () => {};
});

function renderReportsPage() {
  return render(
    <MemoryRouter>
      <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
        <ReportsPage />
      </SWRConfig>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  apiGet.mockImplementation((url: string) => {
    if (url.startsWith("/brands")) {
      return Promise.resolve({ data: [{ id: "b1", name: "Next Cola" }] });
    }

    if (url.startsWith("/reports/sales/full")) {
      return Promise.resolve({
        basic: {
          totalSales: 5000,
          totalOrders: 10,
          uniqueCustomers: 4,
          totalQuantity: 50,
          dailyTotals: [{ date: "2026-05-01", total: 5000 }],
        },
        byCustomer: [{ customerId: "c1", name: "Acme Retail", orders: 2, totalAmount: 5000 }],
        byProduct: [{ productId: "p1", name: "Cola 500ml", quantity: 50, totalPrice: 5000 }],
      });
    }

    if (url.startsWith("/reports/purchase/full")) {
      return Promise.resolve({
        basic: {
          totalPurchaseAmount: 3000,
          totalOrders: 3,
          uniqueSuppliers: 2,
          totalQuantity: 100,
          dailyTotals: [{ date: "2026-05-01", total: 3000 }],
        },
        bySupplier: [{ supplierId: "sup1", companyName: "Apex Supply", orders: 3, totalAmount: 3000 }],
        byProduct: [{ productId: "p1", name: "Cola 500ml", quantity: 100, totalCost: 3000 }],
      });
    }

    if (url.startsWith("/reports/inventory/full")) {
      return Promise.resolve({
        basic: [{ id: "i1", quantityOnHand: 40 }],
        movements: [],
        lowStock: [],
        stockValuation: {
          totalValue: 2000,
          items: [
            { id: "p1", name: "Cola 500ml", unit: "pcs", quantityOnHand: 40, averageUnitCost: 50, totalValue: 2000 },
          ],
        },
      });
    }

    if (url.startsWith("/reports/sales/by-brand")) {
      return Promise.resolve([
        { brandId: "b1", brandName: "Next Cola", productCount: 2, quantity: 50, totalAmount: 5000, lineItems: 5 },
      ]);
    }

    if (url.startsWith("/reports/purchase/by-brand")) {
      return Promise.resolve([
        { brandId: "b1", brandName: "Next Cola", productCount: 2, quantity: 100, totalCost: 3000, lineItems: 3 },
      ]);
    }

    if (url.startsWith("/reports/sales/aging")) {
      return Promise.resolve({
        asOfDate: "2026-06-01T00:00:00.000Z",
        totalOutstanding: 1000,
        totalOverdue: 500,
        current: 500,
        buckets: { "0-30": 500, "31-60": 0, "61-90": 0, "90+": 0 },
        summary: {
          totalOutstanding: 1000,
          totalOverdue: 500,
          current: 500,
          buckets: { "0-30": 500, "31-60": 0, "61-90": 0, "90+": 0 },
        },
        byCustomer: [],
        invoices: [
          {
            id: "inv1",
            saleCode: "INV-001",
            customerId: "c1",
            customerName: "Acme Retail",
            saleDate: "2026-05-01T00:00:00.000Z",
            dueDate: "2026-05-15T00:00:00.000Z",
            totalAmount: 1000,
            amountPaid: 0,
            balance: 1000,
            daysOverdue: 10,
            bucket: "0-30",
          },
        ],
      });
    }

    return Promise.resolve({});
  });
});

describe("ReportsPage", () => {
  it("shows an error alert with retry when fetching brands fails", async () => {
    const user = userEvent.setup();
    let failBrands = true;
    apiGet.mockImplementation((url: string) => {
      if (url.startsWith("/brands")) {
        if (failBrands) return Promise.reject(new Error("Brands service down"));

        return Promise.resolve({ data: [{ id: "b1", name: "Next Cola" }] });
      }

      if (url.startsWith("/reports/sales/full")) {
        return Promise.resolve({ basic: {}, byCustomer: [], byProduct: [] });
      }

      return Promise.resolve({});
    });

    renderReportsPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(/brands service down/i);

    failBrands = false;
    await user.click(screen.getByRole("button", { name: /retry/i }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("brand-filter-select")).toBeInTheDocument();
  });

  it("exports CSV from each report tab", async () => {
    const user = userEvent.setup();
    renderReportsPage();

    // Sales Report (default tab)
    await user.click(await screen.findByRole("button", { name: /export csv/i }));
    expect(exportToCsv).toHaveBeenCalledWith("sales-report.csv", expect.any(Array));

    // Purchase Report
    await user.click(screen.getByRole("tab", { name: /purchase report/i }));
    await user.click(await screen.findByRole("button", { name: /export csv/i }));
    expect(exportToCsv).toHaveBeenCalledWith("purchase-report.csv", expect.any(Array));

    // Inventory Report
    await user.click(screen.getByRole("tab", { name: /inventory report/i }));
    await user.click(await screen.findByRole("button", { name: /export csv/i }));
    expect(exportToCsv).toHaveBeenCalledWith("inventory-report.csv", expect.any(Array));

    // Brand Report
    await user.click(screen.getByRole("tab", { name: /brand report/i }));
    await user.click(await screen.findByRole("button", { name: /export csv/i }));
    expect(exportToCsv).toHaveBeenCalledWith("brand-report.csv", expect.any(Array));

    // Aging Report
    await user.click(screen.getByRole("tab", { name: /aging report/i }));
    await user.click(await screen.findByRole("button", { name: /export csv/i }));
    expect(exportToCsv).toHaveBeenCalledWith("aging-report.csv", expect.any(Array));
  });
});
