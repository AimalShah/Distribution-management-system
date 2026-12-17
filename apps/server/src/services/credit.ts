import prisma from "@dms/db";
import { fromPaise, toMoneyNumber, toPaise } from "@dms/shared";
import { serverCache, buildCacheKey } from "../utils/cache";

/**
 * The "Credit" section: one read that answers, per customer,
 *
 * - **Balance due** — what the customer still owes us, defined the same way the
 *   credit-limit check (ADR 0005) defines it: unpaid invoices minus the return
 *   credits they have not yet spent minus payments sitting unallocated on the
 *   customer's account.
 * - **Overdue** — the slice of that balance whose sale is past its due date
 *   (ADR 0009), also net of the same credits so the two figures cannot disagree
 *   about where the customer's money went.
 * - **Store credit** — what we owe the customer from SALE returns that has not
 *   been consumed by a Store Credit payment, the same definition the payment
 *   flow enforces (`INSUFFICIENT_STORE_CREDIT`).
 */
export async function getCreditOverview(organizationId: string) {
  const cacheKey = buildCacheKey("credit", organizationId, "overview");

  return serverCache.getOrSet(cacheKey, 30_000, async () => {
    const [sales, returnRows, unallocatedRows, storeCreditRows, customers] =
      await Promise.all([
        prisma.sale.findMany({
          where: {
            organizationId,
            deletedAt: null,
            status: { not: "Cancelled" },
          },
          select: {
            customerId: true,
            totalAmount: true,
            amountPaid: true,
            dueDate: true,
          },
        }),
        prisma.return.findMany({
          where: {
            organizationId,
            deletedAt: null,
            returnType: "SALE",
            sale: { deletedAt: null, status: { not: "Cancelled" } },
          },
          select: {
            sale: { select: { customerId: true } },
            items: {
              select: {
                quantity: true,
                unitPrice: true,
                taxAmount: true,
                discount: true,
              },
            },
          },
        }),
        prisma.payment.groupBy({
          by: ["customerId"],
          where: { organizationId, saleId: null, deletedAt: null },
          _sum: { amount: true },
        }),
        prisma.payment.groupBy({
          by: ["customerId"],
          where: { organizationId, method: "Store Credit", deletedAt: null },
          _sum: { amount: true },
        }),
        prisma.customer.findMany({
          where: { organizationId, isActive: true },
          select: {
            id: true,
            name: true,
            customerCode: true,
            creditLimit: true,
          },
          orderBy: { name: "asc" },
        }),
      ]);

    const now = Date.now();

    // Per-customer running totals, all in exact integer paise so money
    // arithmetic never drifts under IEEE-754 floating point.
    type Row = {
      customerId: string;
      unpaidPaise: bigint;
      overdueUnpaidPaise: bigint;
      returnCreditPaise: bigint;
      unallocatedPaise: bigint;
      storeCreditUsedPaise: bigint;
      oldestOverdueAt: Date | null;
    };

    const rows = new Map<string, Row>();

    const rowFor = (customerId: string): Row => {
      let row = rows.get(customerId);

      if (!row) {
        row = {
          customerId,
          unpaidPaise: 0n,
          overdueUnpaidPaise: 0n,
          returnCreditPaise: 0n,
          unallocatedPaise: 0n,
          storeCreditUsedPaise: 0n,
          oldestOverdueAt: null,
        };
        rows.set(customerId, row);
      }

      return row;
    };

    for (const sale of sales) {
      const row = rowFor(sale.customerId);
      const remainingPaise = toPaise(sale.totalAmount) - toPaise(sale.amountPaid ?? 0);

      if (remainingPaise <= 0n) continue;

      row.unpaidPaise += remainingPaise;

      if (!sale.dueDate || sale.dueDate.getTime() < now) {
        row.overdueUnpaidPaise += remainingPaise;

        if (sale.dueDate && (!row.oldestOverdueAt || sale.dueDate < row.oldestOverdueAt)) {
          row.oldestOverdueAt = sale.dueDate;
        }
      }
    }

    for (const ret of returnRows) {
      if (!ret.sale) continue;

      rowFor(ret.sale.customerId).returnCreditPaise += ret.items.reduce(
        (sum, item) =>
          sum +
          BigInt(item.quantity) * toPaise(item.unitPrice) +
          toPaise(item.taxAmount) -
          toPaise(item.discount),
        0n
      );
    }

    for (const entry of unallocatedRows) {
      rowFor(entry.customerId).unallocatedPaise = toPaise(entry._sum.amount ?? 0);
    }

    for (const entry of storeCreditRows) {
      rowFor(entry.customerId).storeCreditUsedPaise = toPaise(entry._sum.amount ?? 0);
    }

    // The offsets (return credits, unallocated payments) belong to the balance
    // as a whole, so they are applied to the overdue part first — a customer
    // whose only unpaid invoices are overdue stays overdue to zero, not to a
    // positive remainder of an already-settled debt.
    let summaryBalanceDuePaise = 0n;
    let summaryOverduePaise = 0n;
    let summaryStoreCreditPaise = 0n;
    let overLimitCount = 0;

    const customerRows = customers.map((customer) => {
      const row = rows.get(customer.id);

      const unpaidPaise = row?.unpaidPaise ?? 0n;
      const overdueUnpaidPaise = row?.overdueUnpaidPaise ?? 0n;
      const returnCreditPaise = row?.returnCreditPaise ?? 0n;
      const unallocatedPaise = row?.unallocatedPaise ?? 0n;
      const offsetsPaise = returnCreditPaise + unallocatedPaise;

      const balanceDuePaise = unpaidPaise > offsetsPaise ? unpaidPaise - offsetsPaise : 0n;
      const overdueRawPaise = overdueUnpaidPaise > offsetsPaise ? overdueUnpaidPaise - offsetsPaise : 0n;
      const overduePaise = overdueRawPaise < balanceDuePaise ? overdueRawPaise : balanceDuePaise;
      const storeCreditRawPaise = returnCreditPaise - (row?.storeCreditUsedPaise ?? 0n);
      const storeCreditPaise = storeCreditRawPaise > 0n ? storeCreditRawPaise : 0n;

      const creditLimitPaise = toPaise(customer.creditLimit ?? 0);
      summaryBalanceDuePaise += balanceDuePaise;
      summaryOverduePaise += overduePaise;
      summaryStoreCreditPaise += storeCreditPaise;

      if (creditLimitPaise > 0n && balanceDuePaise >= creditLimitPaise) {
        overLimitCount += 1;
      }

      const balanceDue = fromPaise(balanceDuePaise);
      const overdue = fromPaise(overduePaise);
      const storeCredit = fromPaise(storeCreditPaise);

      return {
        customerId: customer.id,
        name: customer.name,
        customerCode: customer.customerCode,
        creditLimit: toMoneyNumber(customer.creditLimit ?? 0),
        balanceDue,
        overdue,
        oldestOverdueAt: overduePaise > 0n ? (row?.oldestOverdueAt ?? null) : null,
        storeCredit,
      };
    });

    const summary = {
      balanceDue: fromPaise(summaryBalanceDuePaise),
      overdue: fromPaise(summaryOverduePaise),
      totalStoreCredit: fromPaise(summaryStoreCreditPaise),
      overLimitCount,
    };

    return {
      asOfDate: new Date().toISOString(),
      summary,
      customers: customerRows,
    };
  });
}
