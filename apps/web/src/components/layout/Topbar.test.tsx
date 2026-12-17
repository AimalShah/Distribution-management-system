import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Topbar } from "./Topbar";

const { apiGet } = vi.hoisted(() => ({
  apiGet: vi.fn(),
}));

vi.mock("../../lib/api", () => ({
  api: { get: apiGet },
}));

vi.mock("../../lib/auth", () => ({
  useAuth: () => ({
    user: { username: "admin", name: "Admin User" },
    logout: vi.fn(),
  }),
}));

vi.mock("./CompanySwitcher", () => ({
  CompanySwitcher: () => <div data-testid="company-switcher" />,
}));

function renderTopbar() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Topbar />
      <Routes>
        <Route path="/" element={<div>Home</div>} />
        <Route path="/products/:id/edit" element={<div>Product Edit Page</div>} />
        <Route path="/customers/:id/ledger" element={<div>Customer Ledger Page</div>} />
        <Route path="/sales/:id/edit" element={<div>Sale Edit Page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  apiGet.mockImplementation((url: string) => {
    if (url.startsWith("/products")) {
      return Promise.resolve({
        data: [{ id: "p-1", name: "Cola 500ml", productCode: "COL-500", sellingPrice: 120 }],
      });
    }

    if (url.startsWith("/customers")) {
      return Promise.resolve({
        data: [{ id: "c-1", name: "Acme Mart", customerCode: "CUST-01", city: "Lahore" }],
      });
    }

    if (url.startsWith("/sales")) {
      return Promise.resolve({
        data: [
          {
            id: "s-1",
            saleCode: "INV-2026-001",
            totalAmount: 4500,
            customer: { name: "Acme Mart" },
          },
        ],
      });
    }

    return Promise.resolve({ data: [] });
  });
});

describe("Topbar", () => {
  it("does not show a Billing link in the user menu", async () => {
    const user = userEvent.setup();
    renderTopbar();

    await user.click(screen.getByRole("button", { name: /admin user/i }));

    expect(screen.getByRole("button", { name: /^profile$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /team & users/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /billing/i })).not.toBeInTheDocument();
  });

  it("queries products, customers, and sales via API with debounce and navigates to results", async () => {
    const user = userEvent.setup();
    renderTopbar();

    const searchInput = screen.getByPlaceholderText(/search orders, products, customers/i);
    await user.type(searchInput, "Cola");

    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith("/products?page=1&pageSize=5&search=Cola");
      expect(apiGet).toHaveBeenCalledWith("/customers?page=1&pageSize=5&search=Cola");
      expect(apiGet).toHaveBeenCalledWith("/sales?page=1&pageSize=5&search=Cola");
    });

    expect(await screen.findByText("Cola 500ml")).toBeInTheDocument();
    expect(screen.getByText("CUST-01")).toBeInTheDocument();
    expect(screen.getByText("INV-2026-001")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /cola 500ml/i }));
    expect(await screen.findByText("Product Edit Page")).toBeInTheDocument();
  });

  it("navigates to customer ledger and sale edit from search results", async () => {
    const user = userEvent.setup();
    renderTopbar();

    const searchInput = screen.getByPlaceholderText(/search orders, products, customers/i);
    await user.type(searchInput, "Acme");

    await user.click(await screen.findByRole("button", { name: /acme mart.*cust-01/i }));
    expect(await screen.findByText("Customer Ledger Page")).toBeInTheDocument();

    await user.type(searchInput, "INV");
    await user.click(await screen.findByRole("button", { name: /inv-2026-001/i }));
    expect(await screen.findByText("Sale Edit Page")).toBeInTheDocument();
  });
});
