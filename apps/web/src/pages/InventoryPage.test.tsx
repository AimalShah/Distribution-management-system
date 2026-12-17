import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { SWRConfig } from "swr";
import { beforeEach, describe, expect, it, vi } from "vitest";
import InventoryPage from "./InventoryPage";

const { apiGet } = vi.hoisted(() => ({
  apiGet: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  fetcher: apiGet,
  api: { get: apiGet, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  failureMessage: (err: { message?: string } | undefined, fallback: string) =>
    err?.message ?? fallback,
  shortfallLine: () => "",
  toFailure: (_err: unknown, fallback: string) => ({ message: fallback }),
}));

function renderInventoryPage() {
  return render(
    <MemoryRouter>
      <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
        <InventoryPage />
      </SWRConfig>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("InventoryPage", () => {
  it("renders LoadErrorState when inventory fetch fails and retries on click", async () => {
    const user = userEvent.setup();
    let failInventory = true;
    apiGet.mockImplementation((url: string) => {
      if (url.startsWith("/inventory?")) {
        if (failInventory) return Promise.reject(new Error("Inventory API unavailable"));

        return Promise.resolve({ data: [], total: 0, pageCount: 1 });
      }

      if (url.startsWith("/inventory/logs")) {
        return Promise.resolve({ data: [], total: 0, pageCount: 1 });
      }

      return Promise.resolve({ data: [] });
    });

    renderInventoryPage();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/couldn’t load this data/i);
    expect(alert).toHaveTextContent(/inventory api unavailable/i);

    failInventory = false;
    await user.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("renders LoadErrorState on Movement Logs tab when logs fetch fails", async () => {
    const user = userEvent.setup();
    apiGet.mockImplementation((url: string) => {
      if (url.startsWith("/inventory?")) {
        return Promise.resolve({ data: [], total: 0, pageCount: 1 });
      }

      if (url.startsWith("/inventory/logs")) {
        return Promise.reject(new Error("Logs service failed"));
      }

      return Promise.resolve({ data: [] });
    });

    renderInventoryPage();

    await user.click(screen.getByRole("tab", { name: /movement logs/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/couldn’t load this data/i);
    expect(alert).toHaveTextContent(/logs service failed/i);
  });
});
