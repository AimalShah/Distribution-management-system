import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AdjustStockDialog } from "./AdjustStockDialog";

vi.mock("../../lib/api", () => ({
  api: { post: vi.fn() },
  shortfallLine: () => "",
  toFailure: (_err: unknown, fallback: string) => ({ message: fallback }),
}));

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};

  Element.prototype.releasePointerCapture = () => {};

  Element.prototype.scrollIntoView = () => {};
});

describe("AdjustStockDialog", () => {
  it("does not expose TRANSFER movement type", async () => {
    const user = userEvent.setup();

    render(
      <AdjustStockDialog
        open
        onOpenChange={vi.fn()}
        inventoryItem={{
          id: "inv-1",
          quantityOnHand: 25,
          product: { id: "prod-1", name: "Cola 500ml", productCode: "COL-500" },
        }}
        onSuccess={vi.fn()}
      />
    );

    const trigger = screen.getByRole("combobox");
    await user.click(trigger);

    expect(await screen.findByRole("option", { name: /add stock \(in\)/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /remove stock \(out\)/i })).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /physical count set \(adjustment\)/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /transfer/i })).not.toBeInTheDocument();
  });
});
