import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { ORGANIZATION_HEADER, USER_HEADER } from "../middleware/auth-context";

const { models, transaction } = vi.hoisted(() => {
  const models = {
    documentSequence: { upsert: vi.fn().mockResolvedValue({ lastNumber: 1 }) },
    member: { findFirst: async () => ({ role: "owner" }) },
    supplierPayment: {
      findMany: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    supplier: { findFirst: vi.fn() },
    purchase: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  };

  const transaction = vi.fn(
    async (callback: (tx: typeof models) => Promise<unknown>) => callback(models)
  );

  return { models, transaction };
});

vi.mock("@dms/db", () => ({
  default: { ...models, $transaction: transaction },
  prisma: { ...models, $transaction: transaction },
}));

const app = createApp();

const ORG = "org_1";

const USER = "user_1";

const auth = () => ({
  [ORGANIZATION_HEADER]: ORG,
  [USER_HEADER]: USER,
});

const supplierPaymentFixture = (overrides: Record<string, unknown> = {}) => ({
  id: "sp_1",
  paymentCode: "SPMT-00001",
  organizationId: ORG,
  supplierId: "sup_1",
  purchaseId: "pur_1",
  amount: 250,
  paymentMethod: "Bank Transfer",
  referenceNumber: "TXN-123",
  notes: "Partial settlement",
  paymentDate: new Date("2026-01-10T00:00:00.000Z"),
  createdById: USER,
  deletedAt: null,
  supplier: {
    id: "sup_1",
    supplierCode: "SUP-001",
    companyName: "Acme Wholesale",
    contactPerson: "Jane",
    phone: "555-0100",
  },
  purchase: {
    id: "pur_1",
    purchaseCode: "PO-00001",
    totalAmount: 1000,
    amountPaid: 250,
    status: "Completed",
  },
  createdBy: { name: "Owner", email: "owner@example.test" },
  ...overrides,
});

const purchaseFixture = (overrides: Record<string, unknown> = {}) => ({
  id: "pur_1",
  purchaseCode: "PO-00001",
  supplierId: "sup_1",
  status: "Completed",
  totalAmount: 1000,
  amountPaid: 200,
  deletedAt: null,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  models.supplierPayment.findMany.mockResolvedValue([supplierPaymentFixture()]);
  models.supplierPayment.count.mockResolvedValue(1);
  models.supplierPayment.findFirst.mockResolvedValue(supplierPaymentFixture());
  models.supplierPayment.create.mockResolvedValue(supplierPaymentFixture());
  models.supplierPayment.update.mockResolvedValue(
    supplierPaymentFixture({ deletedAt: new Date("2026-01-11T00:00:00.000Z") })
  );
  models.supplier.findFirst.mockResolvedValue({ id: "sup_1" });
  models.purchase.findFirst.mockResolvedValue(purchaseFixture());
  models.purchase.updateMany.mockResolvedValue({ count: 1 });
});

describe("GET /api/supplier-payments", () => {
  it("lists supplier payments scoped to organization", async () => {
    const res = await request(app).get("/api/supplier-payments").set(auth());

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.total).toBe(1);
    expect(models.supplierPayment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: ORG, deletedAt: null },
      })
    );
  });

  it("filters by supplierId and deleted=true", async () => {
    const res = await request(app)
      .get("/api/supplier-payments?supplierId=sup_1&deleted=true")
      .set(auth());

    expect(res.status).toBe(200);
    expect(models.supplierPayment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: ORG, supplierId: "sup_1", deletedAt: { not: null } },
      })
    );
  });
});

describe("POST /api/supplier-payments", () => {
  it("creates an allocated supplier payment and increments purchase.amountPaid", async () => {
    const res = await request(app)
      .post("/api/supplier-payments")
      .set(auth())
      .send({
        supplierId: "sup_1",
        purchaseId: "pur_1",
        amount: 250,
        paymentMethod: "Bank Transfer",
        referenceNumber: "TXN-123",
      });

    expect(res.status).toBe(201);
    expect(models.purchase.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "pur_1",
          organizationId: ORG,
          deletedAt: null,
          amountPaid: { lte: "750.00" },
        }),
        data: { amountPaid: { increment: "250.00" } },
      })
    );
    expect(models.supplierPayment.create).toHaveBeenCalledTimes(1);
  });

  it("creates an unallocated supplier payment without touching purchase", async () => {
    const res = await request(app)
      .post("/api/supplier-payments")
      .set(auth())
      .send({
        supplierId: "sup_1",
        amount: 500,
        paymentMethod: "Cash",
      });

    expect(res.status).toBe(201);
    expect(models.purchase.findFirst).not.toHaveBeenCalled();
    expect(models.purchase.updateMany).not.toHaveBeenCalled();
    expect(models.supplierPayment.create).toHaveBeenCalledTimes(1);
  });

  it("rejects overpayment against a purchase with 409 PAYMENT_EXCEEDS_BALANCE", async () => {
    // Purchase total = 1000, amountPaid = 200 -> remaining = 800; requesting 850
    const res = await request(app)
      .post("/api/supplier-payments")
      .set(auth())
      .send({
        supplierId: "sup_1",
        purchaseId: "pur_1",
        amount: 850,
        paymentMethod: "Cash",
      });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PAYMENT_EXCEEDS_BALANCE");
    expect(res.body.details).toMatchObject({ remaining: 800, requested: 850 });
    expect(models.supplierPayment.create).not.toHaveBeenCalled();
  });

  it("rejects overpayment when concurrent conditional update returns count 0", async () => {
    models.purchase.updateMany.mockResolvedValue({ count: 0 });

    const res = await request(app)
      .post("/api/supplier-payments")
      .set(auth())
      .send({
        supplierId: "sup_1",
        purchaseId: "pur_1",
        amount: 500,
        paymentMethod: "Cash",
      });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PAYMENT_EXCEEDS_BALANCE");
    expect(models.supplierPayment.create).not.toHaveBeenCalled();
  });

  it("rejects payment against a deleted purchase", async () => {
    models.purchase.findFirst.mockResolvedValue(
      purchaseFixture({ deletedAt: new Date("2026-01-05T00:00:00.000Z") })
    );

    const res = await request(app)
      .post("/api/supplier-payments")
      .set(auth())
      .send({
        supplierId: "sup_1",
        purchaseId: "pur_1",
        amount: 100,
        paymentMethod: "Cash",
      });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PURCHASE_DELETED");
  });

  it("rejects payment against a cancelled purchase", async () => {
    models.purchase.findFirst.mockResolvedValue(purchaseFixture({ status: "Cancelled" }));

    const res = await request(app)
      .post("/api/supplier-payments")
      .set(auth())
      .send({
        supplierId: "sup_1",
        purchaseId: "pur_1",
        amount: 100,
        paymentMethod: "Cash",
      });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PURCHASE_CANCELLED");
  });

  it("rejects payment when purchase belongs to a different supplier", async () => {
    models.purchase.findFirst.mockResolvedValue(purchaseFixture({ supplierId: "sup_other" }));

    const res = await request(app)
      .post("/api/supplier-payments")
      .set(auth())
      .send({
        supplierId: "sup_1",
        purchaseId: "pur_1",
        amount: 100,
        paymentMethod: "Cash",
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("PURCHASE_SUPPLIER_MISMATCH");
  });
});

describe("DELETE /api/supplier-payments/:id", () => {
  it("soft-deletes an allocated supplier payment and reverses purchase.amountPaid", async () => {
    const res = await request(app)
      .delete("/api/supplier-payments/sp_1")
      .set(auth());

    expect(res.status).toBe(200);
    expect(models.purchase.updateMany).toHaveBeenCalledWith({
      where: {
        id: "pur_1",
        organizationId: ORG,
        amountPaid: { gte: 250 },
      },
      data: { amountPaid: { decrement: 250 } },
    });
    expect(models.supplierPayment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "sp_1", organizationId: ORG },
        data: { deletedAt: expect.any(Date) },
      })
    );
  });

  it("rejects reversing an already deleted payment", async () => {
    models.supplierPayment.findFirst.mockResolvedValue(
      supplierPaymentFixture({ deletedAt: new Date("2026-01-11T00:00:00.000Z") })
    );

    const res = await request(app)
      .delete("/api/supplier-payments/sp_1")
      .set(auth());

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SUPPLIER_PAYMENT_ALREADY_DELETED");
  });

  it("rejects reversal if purchase balance would underflow", async () => {
    models.purchase.updateMany.mockResolvedValue({ count: 0 });

    const res = await request(app)
      .delete("/api/supplier-payments/sp_1")
      .set(auth());

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PAYMENT_BALANCE_UNDERFLOW");
    expect(models.supplierPayment.update).not.toHaveBeenCalled();
  });
});
