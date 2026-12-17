import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SWRConfig } from "swr";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PermissionPage from "./PermissionPage";

const { apiGet } = vi.hoisted(() => ({
  apiGet: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  fetcher: apiGet,
  api: { get: apiGet, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  failureMessage: (_err: unknown, fallback: string) => fallback,
}));

beforeEach(() => {
  vi.clearAllMocks();
  apiGet.mockImplementation((url: string) => {
    if (url.startsWith("/roles")) {
      return Promise.resolve({
        data: [
          {
            id: "role-1",
            name: "Admin",
            description: "Full access",
            isSystem: true,
            permissions: [],
            _count: { users: 1 },
          },
        ],
      });
    }

    if (url.startsWith("/permissions")) {
      return Promise.resolve({ data: [] });
    }

    return Promise.resolve({ data: [] });
  });
});

describe("PermissionPage", () => {
  it("renders permission matrix without the ABAC Coming Soon notice", async () => {
    render(
      <MemoryRouter>
        <SWRConfig value={{ provider: () => new Map() }}>
          <PermissionPage />
        </SWRConfig>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(
        screen.getByText(/resource-level permission matrix comparing access across all defined roles/i)
      ).toBeInTheDocument();
    });

    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/abac/i)).not.toBeInTheDocument();
  });
});
