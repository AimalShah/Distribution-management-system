import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SupplierLedgerPage from "./SupplierLedgerPage";

const { apiGet, apiPost, apiDelete } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiDelete: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  fetcher: apiGet,
  api: { get: apiGet, post: apiPost, delete: apiDelete },
  downloadBlob: vi.fn(),
  printDocument: vi.fn(),
  failureMessage: (_err: unknown, fallback: string) => fallback,
}));

const ledger = {
  supplier: {
    id: "sup_1",
    supplierCode: "SUP-001",
    companyName: "Acme Wholesale",
    contactPerson: "Jane Okafor",
    phone: "03001234567",
    address: "1 Warehouse Way",
  },
  from: null,
  to: null,
  openingBalance: 0,
  entries: [
    {
      date: "2026-01-01T00:00:00.000Z",
      type: "purchase",
      reference: "PO-00001",
      description: "Purchase PO-00001",
      debit: 10000,
      credit: 0,
      balance: 10000,
    },
    {
      date: "2026-01-05T00:00:00.000Z",
      type: "payment",
      reference: "SPMT-00001",
      description: "Payment (Bank Transfer)",
      debit: 0,
      credit: 4000,
      balance: 6000,
      paymentId: "sp_1",
    },
  ],
  totals: { purchases: 10000, credits: 0, payments: 4000, closingBalance: 6000 },
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/suppliers/sup_1/ledger"]}>
      <Routes>
        <Route path="/suppliers/:id/ledger" element={<SupplierLedgerPage />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  apiGet.mockImplementation((url: string) => {
    if (url.startsWith("/purchases/supplier/")) {
      return Promise.resolve({
        data: [
          {
            id: "pur_1",
            purchaseCode: "PO-00001",
            purchaseDate: "2026-01-01T00:00:00.000Z",
            status: "Completed",
            totalAmount: 10000,
            amountPaid: 4000,
          },
        ],
      });
    }

    return Promise.resolve(ledger);
  });
  apiPost.mockResolvedValue({ id: "sp_2" });
  apiDelete.mockResolvedValue({ id: "sp_1" });
});

describe("SupplierLedgerPage", () => {
  it("renders summary tiles, ledger entries, and statement action buttons", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("PO-00001")).toBeInTheDocument();
      expect(screen.getByText("SPMT-00001")).toBeInTheDocument();
    });

    expect(screen.getByText("Total Purchased")).toBeInTheDocument();
    expect(screen.getByText("Total Paid")).toBeInTheDocument();
    expect(screen.getByText("Balance Payable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /record payment/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /download pdf/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /print/i })).toBeInTheDocument();
  });

  it("opens Record Payment modal and submits an unallocated payment", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /record payment/i })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole("button", { name: /record payment/i }));

    expect(screen.getByText("Record supplier payment")).toBeInTheDocument();

    const amountInput = screen.getByLabelText("Amount");
    fireEvent.change(amountInput, { target: { value: "1500" } });

    const submitButtons = screen.getAllByRole("button", { name: /record payment/i });
    const modalSubmit = submitButtons[submitButtons.length - 1]!;
    fireEvent.click(modalSubmit);

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        "/supplier-payments",
        expect.objectContaining({
          supplierId: "sup_1",
          amount: 1500,
          paymentMethod: "Cash",
        })
      );
    });
  });
});
