import prisma from "@dms/db";
import type { Prisma } from "@dms/db";
import type { SupplierInput, SupplierLedgerQuery, SupplierUpdateInput } from "@dms/shared";
import { fromPaise, toPaise } from "@dms/shared";
import { conflict, notFound } from "../http";
import {
  beforeWindow,
  purchaseScope,
  returnScope,
  statementWindow,
  supplierPaymentScope,
  type DateBound,
} from "./scope";

// The legacy list embedded every purchase a supplier had ever been billed on.
// That collection is unbounded, so the count goes on the list row and the
// purchases themselves stay on the detail route.
const listInclude = {
  _count: { select: { purchase: true } },
} satisfies Prisma.SupplierInclude;

// The legacy detail embedded every purchase the supplier had ever been billed on
// -- `purchase: true` against a `Purchase[]` relation, so the response grew with
// the supplier's entire history and never stopped. `getPurchasesBySupplier` on
// `GET /api/purchases/supplier/:supplierId` is the paginated equivalent, and the
// count on the list row already says how many there are.
const detailInclude = {} satisfies Prisma.SupplierInclude;

export type SupplierListArgs = {
  organizationId: string;
  page: number;
  pageSize: number;
  search?: string;
  isActive?: boolean;
};

export async function getSuppliers({
  organizationId,
  page,
  pageSize,
  search,
  isActive,
}: SupplierListArgs) {
  const where: Prisma.SupplierWhereInput = {
    organizationId,
  };

  // Absent means "both", so a list can show archived suppliers without a
  // second request.
  if (isActive !== undefined) {
    where.isActive = isActive;
  }

  if (search) {
    where.OR = [
      { companyName: { contains: search, mode: "insensitive" } },
      { supplierCode: { contains: search, mode: "insensitive" } },
      { contactPerson: { contains: search, mode: "insensitive" } },
    ];
  }

  const [data, total] = await Promise.all([
    prisma.supplier.findMany({
      where,
      include: listInclude,
      orderBy: { companyName: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.supplier.count({ where }),
  ]);

  return { data, pageCount: Math.ceil(total / pageSize), total };
}

// The legacy service had no single-supplier read at all — the actions file only
// exports list, create, update and delete — so the plan's detail route is new
// here rather than ported. Scoped by organization from the start: the other four
// routes were not, which is what the `updateMany`/`deleteMany` calls below are
// fixing.
export async function getSupplierById(id: string, organizationId: string) {
  const supplier = await prisma.supplier.findFirst({
    where: { id, organizationId },
    include: detailInclude,
  });

  if (!supplier) {
    throw notFound("Supplier not found", "SUPPLIER_NOT_FOUND");
  }

  return supplier;
}

export async function addSupplier(data: SupplierInput, organizationId: string) {
  return prisma.supplier.create({
    // The schema resolves every optional field to a value or null, so there is
    // nothing left to default here.
    data: { ...data, organizationId },
    include: detailInclude,
  });
}

// The legacy `updateSupplier` called `updateMany({ where: { id } })` and reported
// "Supplier not found or unauthorized" when the count came back 0, which is the
// only reason it looked guarded. Nothing supplied an organization, so it matched
// any tenant's row and a real cross-tenant edit reported itself as a missing
// supplier. It also returned no record, only a message.
//
// `update` is used instead so the route can answer with the updated supplier,
// and a foreign id raises P2025 for the central mapping to turn into a 404
// rather than a silent success.
export async function updateSupplier(
  id: string,
  data: SupplierUpdateInput,
  organizationId: string
) {
  return prisma.supplier.update({
    where: { id, organizationId },
    // Fields absent from the body stay `undefined` and are left untouched; fields
    // the client blanked arrived as `null` and are cleared.
    data,
    include: detailInclude,
  });
}

export async function removeSupplier(id: string, organizationId: string) {
  // `Purchase.supplierId` is a plain foreign key, so a supplier that has been
  // billed on cannot be deleted: the database refuses with P2003, which the
  // central mapping renders as "a referenced record does not exist or belongs to
  // another organization", a message that describes neither cause. The count is
  // for the error the caller reads, not for integrity — the database is still
  // what stops the delete.
  const purchaseCount = await prisma.purchase.count({
    where: { supplierId: id, organizationId },
  });

  if (purchaseCount > 0) {
    throw conflict(
      "This supplier has purchase history and cannot be deleted. Set isActive to false instead.",
      "SUPPLIER_HAS_PURCHASES",
      { purchaseCount }
    );
  }

  const paymentCount = await prisma.supplierPayment.count({
    where: { supplierId: id, organizationId },
  });

  if (paymentCount > 0) {
    throw conflict(
      "This supplier has payments on record and cannot be deleted. Set isActive to false instead.",
      "SUPPLIER_HAS_PAYMENTS",
      { paymentCount }
    );
  }

  // The legacy `deleteSupplier` had the same unscoped `deleteMany({ where: { id } })`
  // as the update, and returned the same "not found or unauthorized" message for
  // a row it would happily have deleted from another tenant.
  await prisma.supplier.delete({ where: { id, organizationId } });
}

/* -------------------------------------------------------------------------- */
/* Ledger                                                                      */
/* -------------------------------------------------------------------------- */

/** One line of a supplier statement. */
export interface SupplierLedgerEntry {
  date: string;
  type: "purchase" | "credit" | "payment";
  reference: string;
  description: string;
  /** What we owe the supplier more because of this line (purchase bill). */
  debit: number;
  /** What we owe the supplier less because of this line (return or payment). */
  credit: number;
  /** What we owe the supplier after this line, in chronological order. */
  balance: number;
  /** Set on payment entries so the UI can reverse a payment from the statement. */
  paymentId?: string;
}

export interface SupplierLedger {
  supplier: {
    id: string;
    supplierCode: string;
    companyName: string;
    contactPerson: string;
    phone: string | null;
    address: string | null;
  };
  from: string | null;
  to: string | null;
  openingBalance: number;
  entries: SupplierLedgerEntry[];
  totals: {
    purchases: number;
    credits: number;
    payments: number;
    /** openingBalance + purchases - credits - payments over the window. */
    closingBalance: number;
  };
}

/**
 * The supplier's account: purchase bills, purchase returns as credit entries,
 * and supplier payments.
 *
 * Derived on read from live rows (never stored separately):
 * - **Purchases** debit (increase payable): active (not cancelled, not soft-deleted) purchases.
 * - **Returns** credit (reduce payable): PURCHASE-type returns against this supplier's purchases.
 * - **Payments** credit (reduce payable): money paid to the supplier, allocated or on account,
 *   excluding soft-deleted corrections.
 *
 * Running balance uses `BigInt` paise arithmetic with NO 0-floor so advances
 * carry forward as a negative balance and offset subsequent purchases.
 */
export async function getSupplierLedger({
  supplierId,
  organizationId,
  from,
  to,
}: SupplierLedgerQuery & {
  supplierId: string;
  organizationId: string;
}): Promise<SupplierLedger> {
  const supplier = await prisma.supplier.findFirst({
    where: { id: supplierId, organizationId },
    select: {
      id: true,
      supplierCode: true,
      companyName: true,
      contactPerson: true,
      phone: true,
      address: true,
    },
  });

  if (!supplier) {
    throw notFound("Supplier not found", "SUPPLIER_NOT_FOUND");
  }

  const openingBound = from ? beforeWindow(from) : null;
  const windowBound = statementWindow(from, to);

  type DecimalAmount = number | { toString(): string };

  type PurchaseLine = { purchaseCode: string; purchaseDate: Date; totalAmount: DecimalAmount };

  type CreditLine = {
    returnCode: string;
    returnDate: Date;
    items: { quantity: number; unitPrice: DecimalAmount; taxAmount: DecimalAmount; discount: DecimalAmount }[];
  };

  type PaymentLine = {
    id: string;
    paymentCode: string;
    paymentDate: Date;
    amount: DecimalAmount;
    paymentMethod: string;
  };

  const purchaseSelect = { purchaseCode: true, purchaseDate: true, totalAmount: true } as const;

  const returnSelect = {
    returnCode: true,
    returnDate: true,
    items: { select: { quantity: true, unitPrice: true, taxAmount: true, discount: true } },
  } as const;

  const paymentSelect = {
    id: true,
    paymentCode: true,
    paymentDate: true,
    amount: true,
    paymentMethod: true,
  } as const;

  const purchaseWhere = (window: DateBound): Prisma.PurchaseWhereInput => ({
    ...purchaseScope({ organizationId, window }),
    supplierId,
    status: { not: "Cancelled" },
  });

  const creditWhere = (window: DateBound): Prisma.ReturnWhereInput => ({
    ...returnScope({ organizationId, window }),
    returnType: "PURCHASE",
    purchase: { supplierId },
  });

  const paymentWhere = (window: DateBound): Prisma.SupplierPaymentWhereInput => ({
    ...supplierPaymentScope({ organizationId, window }),
    supplierId,
  });

  const noPurchases: PurchaseLine[] = [];
  const noCredits: CreditLine[] = [];
  const noPayments: PaymentLine[] = [];

  const [
    openingPurchases,
    openingCredits,
    openingPayments,
    windowPurchases,
    windowCredits,
    windowPayments,
  ] = await Promise.all([
    openingBound
      ? prisma.purchase.findMany({ where: purchaseWhere(openingBound), select: purchaseSelect })
      : noPurchases,
    openingBound
      ? prisma.return.findMany({ where: creditWhere(openingBound), select: returnSelect })
      : noCredits,
    openingBound
      ? prisma.supplierPayment.findMany({ where: paymentWhere(openingBound), select: paymentSelect })
      : noPayments,
    prisma.purchase.findMany({ where: purchaseWhere(windowBound), select: purchaseSelect }),
    prisma.return.findMany({ where: creditWhere(windowBound), select: returnSelect }),
    prisma.supplierPayment.findMany({ where: paymentWhere(windowBound), select: paymentSelect }),
  ]);

  const returnCreditPaise = (
    lines: { quantity: number; unitPrice: DecimalAmount; taxAmount: DecimalAmount; discount: DecimalAmount }[]
  ) =>
    lines.reduce(
      (sum, line) =>
        sum +
        BigInt(line.quantity) * toPaise(line.unitPrice) +
        toPaise(line.taxAmount) -
        toPaise(line.discount),
      0n
    );

  const sumDebitsPaise = (rows: PurchaseLine[]) =>
    rows.reduce((s, r) => s + toPaise(r.totalAmount), 0n);

  const sumCreditsPaise = (rows: CreditLine[]) =>
    rows.reduce((s, r) => s + returnCreditPaise(r.items), 0n);

  const sumPaymentsPaise = (rows: PaymentLine[]) =>
    rows.reduce((s, r) => s + toPaise(r.amount), 0n);

  const openingBalancePaise =
    sumDebitsPaise(openingPurchases) -
    sumCreditsPaise(openingCredits) -
    sumPaymentsPaise(openingPayments);

  const typeRank = { purchase: 0, credit: 1, payment: 2 } as const;

  const drafts: (Omit<SupplierLedgerEntry, "balance"> & {
    debitPaise: bigint;
    creditPaise: bigint;
  })[] = [
    ...windowPurchases.map((p) => {
      const debitPaise = toPaise(p.totalAmount);

      return {
        date: p.purchaseDate.toISOString(),
        type: "purchase" as const,
        reference: p.purchaseCode,
        description: `Purchase ${p.purchaseCode}`,
        debit: fromPaise(debitPaise),
        credit: 0,
        debitPaise,
        creditPaise: 0n,
      };
    }),
    ...windowCredits.map((r) => {
      const creditPaise = returnCreditPaise(r.items);

      return {
        date: r.returnDate.toISOString(),
        type: "credit" as const,
        reference: r.returnCode,
        description: `Purchase return ${r.returnCode}`,
        debit: 0,
        credit: fromPaise(creditPaise),
        debitPaise: 0n,
        creditPaise,
      };
    }),
    ...windowPayments.map((p) => {
      const creditPaise = toPaise(p.amount);

      return {
        date: p.paymentDate.toISOString(),
        type: "payment" as const,
        reference: p.paymentCode,
        description: `Payment (${p.paymentMethod})`,
        debit: 0,
        credit: fromPaise(creditPaise),
        debitPaise: 0n,
        creditPaise,
        paymentId: p.id,
      };
    }),
  ].sort((a, b) => a.date.localeCompare(b.date) || typeRank[a.type] - typeRank[b.type]);

  // Running balance carries forward without flooring to 0 so supplier advances
  // (negative balance) offset subsequent purchases.
  let runningPaise = openingBalancePaise;

  const entries: SupplierLedgerEntry[] = drafts.map(({ debitPaise, creditPaise, ...draft }) => {
    runningPaise = runningPaise + debitPaise - creditPaise;

    return { ...draft, balance: fromPaise(runningPaise) };
  });

  const purchases = fromPaise(sumDebitsPaise(windowPurchases));
  const credits = fromPaise(sumCreditsPaise(windowCredits));
  const payments = fromPaise(sumPaymentsPaise(windowPayments));

  return {
    supplier,
    from: from ? from.toISOString() : null,
    to: to ? to.toISOString() : null,
    openingBalance: fromPaise(openingBalancePaise),
    entries,
    totals: {
      purchases,
      credits,
      payments,
      closingBalance: fromPaise(runningPaise),
    },
  };
}
