import prisma from "@dms/db";
import type { Prisma } from "@dms/db";
import {
  calculateSaleBreakdown,
  fromPaise,
  isInvalidSaleTotal,
  toMoneyNumber,
  toPaise,
  type SaleInvoiceInput,
  type SaleUpdateInput,
} from "@dms/shared";
import { badRequest, conflict, notFound } from "../http/errors";
import { applyStockMovement } from "./stock-movement";
import { serverCache, invalidateTenantMetrics } from "../utils/cache";
import { nextDocumentCode } from "./document-code";
import { recordAuditLog } from "./audit";

const listInclude = {
  customer: true,
  // Who created the document ("Created by", GLOSSARY.md), shown on listings.
  createdBy: { select: { id: true, name: true } },
  salesman: { select: { id: true, name: true } },
  orderBooker: { select: { id: true, name: true, code: true } },
  // The legacy list embedded every line with its product. That is an unbounded
  // payload per row once paging is added, so the count is sent instead and the
  // lines stay on the detail routes.
  _count: { select: { items: true } },
} satisfies Prisma.SaleInclude;

const detailInclude = {
  customer: true,
  createdBy: { select: { id: true, name: true } },
  salesman: { select: { id: true, name: true } },
  orderBooker: { select: { id: true, name: true, code: true } },
  items: { include: { product: true } },
} satisfies Prisma.SaleInclude;

/** Day length used to turn a credit term in days into a due date. */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type SaleListArgs = {
  organizationId: string;
  page: number;
  pageSize: number;
  search?: string;
  status?: SaleInvoiceInput["status"];
  /** `true` for the Deleted tab; absent means active invoices only. */
  deleted?: boolean;
};

/** Total units of one product across every line, so repeats are checked together. */
const demandByProduct = (lines: { productId: string; quantity: number }[]) => {
  const demand = new Map<string, number>();

  for (const line of lines) {
    demand.set(line.productId, (demand.get(line.productId) ?? 0) + line.quantity);
  }

  return demand;
};

export async function getSales({
  organizationId,
  page,
  pageSize,
  search,
  status,
  deleted,
}: SaleListArgs) {
  const where: Prisma.SaleWhereInput = {
    organizationId,
    // The Deleted tab asks for the soft-deleted invoices explicitly; every other
    // caller sees active invoices only, as before.
    deletedAt: deleted ? { not: null } : null,
  };

  if (status) {
    where.status = status;
  }

  if (search) {
    where.saleCode = { contains: search, mode: "insensitive" };
  }

  const [data, total] = await Promise.all([
    prisma.sale.findMany({
      where,
      include: listInclude,
      orderBy: { saleDate: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.sale.count({ where }),
  ]);

  return { data, pageCount: Math.ceil(total / pageSize), total };
}

/**
 * `:id` matches either the cuid or the human readable `saleCode`, which is the
 * union of the legacy `getSaleInvoiceDetail(saleCode)` and the id addressed
 * routes. Both are scoped: the legacy `findUnique({ where: { saleCode } })` had
 * no `organizationId` filter, so any tenant could read another tenant's invoice
 * by guessing its code.
 */
export async function getSaleByIdOrCode(idOrCode: string, organizationId: string) {
  const sale = await prisma.sale.findFirst({
    where: { organizationId, OR: [{ id: idOrCode }, { saleCode: idOrCode }] },
    include: detailInclude,
  });

  if (!sale) {
    throw notFound("Sale not found", "SALE_NOT_FOUND");
  }

  return sale;
}

// The legacy `getSaleByCustomer` filtered on `customerId` alone, so a customer
// id from another tenant returned their whole sales history. Scoped here, and
// paginated like `getSales`: a customer's lifetime result set is unbounded, and
// each row embeds its lines and their products.
export type SaleCustomerListArgs = {
  customerId: string;
  organizationId: string;
  page: number;
  pageSize: number;
};

export async function getSalesByCustomer({
  customerId,
  organizationId,
  page,
  pageSize,
}: SaleCustomerListArgs) {
  // Soft-deleted invoices are out of circulation: a customer's history (and the
  // Payments page that picks invoices to settle) shows active invoices only.
  const where: Prisma.SaleWhereInput = { customerId, organizationId, deletedAt: null };

  const [data, total] = await Promise.all([
    prisma.sale.findMany({
      where,
      include: detailInclude,
      orderBy: { saleDate: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.sale.count({ where }),
  ]);

  return { data, pageCount: Math.ceil(total / pageSize), total };
}

export async function createSale(data: SaleInvoiceInput, organizationId: string, userId: string) {
  if (data.status === "Cancelled") {
    throw badRequest(
      "Cannot create an invoice directly in Cancelled status",
      "INVALID_SALE_STATUS",
      { status: data.status }
    );
  }

  // The document's money figures are derived before the transaction opens, for
  // two reasons. A line's GST rate falls back to its product's rate, so the
  // products have to be read first; and the invalid-total refusal has to run
  // before `$transaction` starts, so a document that cannot be written never
  // opens one. The same figures are stored below, so what is refused here and
  // what is written there are one calculation, not two.
  const productIds = [...demandByProduct(data.items).keys()];

  const owned = await prisma.product.findMany({
    where: { id: { in: productIds }, organizationId },
    select: { id: true, gstApplicable: true, gstRate: true },
  });

  if (owned.length !== productIds.length) {
    const ownedIds = new Set(owned.map((product) => product.id));
    throw badRequest(
      "One or more products do not exist in this organization",
      "PRODUCT_NOT_IN_ORGANIZATION",
      { productIds: productIds.filter((id) => !ownedIds.has(id)) }
    );
  }

  const productMap = new Map(owned.map((product) => [product.id, product]));
  const isInterState = Boolean(data.isInterState);

  // Terms in, figures derived: the only client money inputs are the line
  // prices, each line's stated rate and the header discount. The CGST/SGST/IGST
  // split, the tax and the total come back from `calculateSaleBreakdown`
  // against the product rows' own rates — no field from the request body can
  // arrive as a figure.
  const money = calculateSaleBreakdown({
    items: data.items.map((item) => {
      const product = productMap.get(item.productId);

      return {
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        gstApplicable: product?.gstApplicable,
        gstRate: product?.gstRate,
        taxPercent: item.taxPercent,
      };
    }),
    isInterState,
    discount: data.discount,
  });

  if (isInvalidSaleTotal(money.total)) {
    throw badRequest(
      "Sale total cannot be negative. Check the discount and tax amounts.",
      "INVALID_TOTAL",
      { totalAmount: money.total }
    );
  }

  // Legacy `addSaleInvoice` wrote the sale, the stock deductions and the log
  // entries as independent statements, so a failure part way through left a
  // sale with stock still on hand. One transaction per POST commits or rolls
  // back all three.
  const result = await prisma.$transaction(async (tx) => {
    // `Sale.customerId` and `SaleItem.productId` are plain foreign keys with no
    // organization constraint, so the database will happily bill a sale to
    // another tenant's customer or sell their product. Both are checked before
    // anything is written.
    const customer = await tx.customer.findFirst({
      where: { id: data.customerId, organizationId },
      select: { id: true, creditLimit: true, creditTermDays: true },
    });

    if (!customer) {
      throw badRequest(
        "The customer does not exist in this organization",
        "CUSTOMER_NOT_IN_ORGANIZATION",
        { customerId: data.customerId }
      );
    }

    if (data.salesmanId && data.salesmanId !== userId) {
      const salesmanMember = await tx.member.findFirst({
        where: { userId: data.salesmanId, organizationId },
        select: { id: true },
      });

      if (!salesmanMember) {
        throw badRequest(
          "The salesman does not belong to this organization",
          "SALESMAN_NOT_IN_ORGANIZATION",
          { salesmanId: data.salesmanId }
        );
      }
    }

    if (data.orderBookerId) {
      const orderBooker = await tx.orderBooker.findFirst({
        where: { id: data.orderBookerId, organizationId },
        select: { id: true },
      });

      if (!orderBooker) {
        throw badRequest(
          "The order booker does not exist in this organization",
          "ORDER_BOOKER_NOT_IN_ORGANIZATION",
          { orderBookerId: data.orderBookerId }
        );
      }
    }

    const saleDate = data.saleDate ?? new Date();

    const saleCode = await nextDocumentCode(tx, organizationId, "sale", saleDate);

    // Credit terms (ADR 0009): the due date is derived from the customer's own
    // term when they have one, else the Company's default. A company that has
    // never saved settings still falls back to net-30, the documented default.
    const settings = await tx.companySettings.findUnique({
      where: { organizationId },
      select: { creditTermDays: true },
    });

    const creditTermDays = customer.creditTermDays ?? settings?.creditTermDays ?? 30;

    const dueDate = new Date(saleDate.getTime() + creditTermDays * MS_PER_DAY);

    // Credit-limit soft block (ADR 0005): a sale that would take the customer
    // past their limit is refused *once* so the client can show the warning,
    // then allowed when it comes back with `overrideCreditLimit`. Whether the
    // caller is allowed to override is a permission question the route owns.
    if (customer.creditLimit !== null && customer.creditLimit !== undefined) {
      // Lock the customer row for the duration of this transaction so two
      // concurrent sales for the same customer serialize their credit-limit check.
      if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
        await tx.$queryRaw`
          SELECT id FROM "customer"
          WHERE id = ${data.customerId} AND "organizationId" = ${organizationId}
          FOR UPDATE
        `;
      }

      const ledger = await tx.sale.aggregate({
        where: {
          customerId: data.customerId,
          organizationId,
          deletedAt: null,
          status: { not: "Cancelled" },
        },
        _sum: { totalAmount: true, amountPaid: true },
      });

      const unallocatedPayments = await tx.payment.aggregate({
        where: {
          customerId: data.customerId,
          organizationId,
          saleId: null,
          deletedAt: null,
        },
        _sum: { amount: true },
      });

      const returnRows = await tx.return.findMany({
        where: {
          organizationId,
          deletedAt: null,
          returnType: "SALE",
          sale: { customerId: data.customerId },
        },
        select: {
          items: {
            select: {
              quantity: true,
              unitPrice: true,
              taxAmount: true,
              discount: true,
            },
          },
        },
      });

      const returnCreditsPaise = returnRows.reduce(
        (sum, ret) =>
          sum +
          ret.items.reduce(
            (lineSum, item) =>
              lineSum +
              BigInt(item.quantity) * toPaise(item.unitPrice) +
              toPaise(item.taxAmount) -
              toPaise(item.discount),
            0n
          ),
        0n
      );

      const unpaidSalesPaise =
        toPaise(ledger._sum.totalAmount ?? 0) - toPaise(ledger._sum.amountPaid ?? 0);

      const unallocatedPaise = toPaise(unallocatedPayments._sum.amount ?? 0);
      const netBalancePaise = unpaidSalesPaise - returnCreditsPaise - unallocatedPaise;
      const outstandingPaise = netBalancePaise > 0n ? netBalancePaise : 0n;
      const projectedRawPaise = netBalancePaise + toPaise(money.total);
      const projectedPaise = projectedRawPaise > 0n ? projectedRawPaise : 0n;
      const creditLimitPaise = toPaise(customer.creditLimit);

      if (projectedPaise > creditLimitPaise && !data.overrideCreditLimit) {
        throw conflict(
          "This sale would take the customer over their credit limit",
          "CREDIT_LIMIT_EXCEEDED",
          {
            outstanding: fromPaise(outstandingPaise),
            limit: fromPaise(creditLimitPaise),
            projected: fromPaise(projectedPaise),
          }
        );
      }
    }

    // The line rows come from the breakdown that was already checked: the line
    // subtotal becomes `totalPrice`, and the stored rate is the one actually
    // applied — the product's rate when the line stated none, else the line's.
    const saleItems = money.items.map((line, index) => {
      const item = data.items[index];

      return {
        productId: item.productId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        totalPrice: line.subtotal,
        taxPercent: line.taxPercent > 0 ? line.taxPercent : item.taxPercent,
        cgstRate: line.cgstRate,
        sgstRate: line.sgstRate,
        igstRate: line.igstRate,
        cgstAmount: line.cgstAmount,
        sgstAmount: line.sgstAmount,
        igstAmount: line.igstAmount,
      };
    });

    // The legacy service deducted optimistically and clamped at zero:
    // `quantityOnHand: Math.max(0, newQty)` with only a `console.warn`. Selling
    // 10 of 5 in stock left 0 on hand and still logged an `OUT` of 10 whose own
    // previousQty/newQty pair said only 5 had moved. This refuses the document
    // instead, so the log always satisfies previousQty - quantity = newQty.
    //
    // This pass is for the error message, not for the guarantee. It reports every
    // short line at once instead of failing on the first, but the decision that
    // actually protects stock is the guarded decrement inside the stock-movement
    // module below, which runs against the row as the database sees it. Relying
    // on this read alone would leave a window between the check and the write.
    //
    // `quantityOnHand` is the only figure consulted: nothing in the legacy code
    // reserves stock, so `quantityReserved` is not part of availability yet.
    const shortages: { productId: string; available: number; requested: number }[] = [];

    for (const [productId, requested] of demandByProduct(data.items)) {
      const inventory = await tx.inventory.findFirst({
        where: { productId, organizationId },
        select: { quantityOnHand: true },
      });

      const available = inventory?.quantityOnHand ?? 0;

      if (requested > available) {
        shortages.push({ productId, available, requested });
      }
    }

    if (shortages.length > 0) {
      throw conflict(
        "Not enough stock to fulfil this sale",
        "INSUFFICIENT_STOCK",
        { shortages }
      );
    }

    // The movements run before the invoice row because a sale line records the
    // lot its units were drawn from (`SaleItem.batchId`), and the batch is only
    // known once the deduction has taken it. The availability decision itself
    // lives in the stock-movement module: two lines for the same product still
    // deduct in sequence, because each one sees the previous line's write.
    const batchIds: (string | null)[] = [];

    for (const item of data.items) {
      const { batchId } = await applyStockMovement({
        tx,
        organizationId,
        userId,
        productId: item.productId,
        direction: "out",
        quantity: item.quantity,
        movementType: "OUT",
        reason: `Stock Out from Sale ${saleCode}`,
        reference: saleCode,
        refusal: (available) =>
          conflict("Not enough stock to fulfil this sale", "INSUFFICIENT_STOCK", {
            shortages: [{ productId: item.productId, available, requested: item.quantity }],
          }),
      });

      batchIds.push(batchId);
    }

    const sale = await tx.sale.create({
      data: {
        saleCode,
        customerId: data.customerId,
        saleDate,
        totalAmount: money.total,
        discount: data.discount,
        taxAmount: money.taxAmount,
        invoiceType: data.invoiceType ?? "regular",
        pricingTier: data.pricingTier ?? "retail",
        salesmanId: data.salesmanId ?? userId,
        orderBookerId: data.orderBookerId ?? null,
        isInterState,
        cgstAmount: money.cgstAmount,
        sgstAmount: money.sgstAmount,
        igstAmount: money.igstAmount,
        status: data.status,
        dueDate,
        organizationId,
        // The creator comes from the session, never the body. Reconciliation
        // via InventoryLog kept this answerable before the column existed;
        // now it is stored on the document itself.
        createdById: userId,
        items: {
          create: saleItems.map((line, index) => ({ ...line, batchId: batchIds[index] })),
        },
      },
      include: detailInclude,
    });

    return sale;
  });

  invalidateTenantMetrics(organizationId, "sales");

  return result;
}

// Header columns only; see `SaleUpdateSchema` for why lines are not editable.
// The legacy update ran `updateMany({ where: { id } })` with no organization
// filter, so any member could rewrite any tenant's invoice.
export async function updateSale(
  id: string,
  data: SaleUpdateInput,
  organizationId: string
) {
  // `Sale.customerId` is a plain foreign key with no organization constraint,
  // so the database would let a PUT re-point the invoice at another tenant's
  // customer. `createSale` refuses exactly this above, and the update path has
  // to refuse it too.
  if (data.customerId !== undefined) {
    const customer = await prisma.customer.findFirst({
      where: { id: data.customerId, organizationId },
      select: { id: true },
    });

    if (!customer) {
      throw badRequest(
        "The customer does not exist in this organization",
        "CUSTOMER_NOT_IN_ORGANIZATION",
        { customerId: data.customerId }
      );
    }
  }

  if (data.salesmanId !== undefined && data.salesmanId !== null) {
    const salesmanMember = await prisma.member.findFirst({
      where: { userId: data.salesmanId, organizationId },
      select: { id: true },
    });

    if (!salesmanMember) {
      throw badRequest(
        "The salesman does not belong to this organization",
        "SALESMAN_NOT_IN_ORGANIZATION",
        { salesmanId: data.salesmanId }
      );
    }
  }

  if (data.orderBookerId !== undefined && data.orderBookerId !== null) {
    const orderBooker = await prisma.orderBooker.findFirst({
      where: { id: data.orderBookerId, organizationId },
      select: { id: true },
    });

    if (!orderBooker) {
      throw badRequest(
        "The order booker does not exist in this organization",
        "ORDER_BOOKER_NOT_IN_ORGANIZATION",
        { orderBookerId: data.orderBookerId }
      );
    }
  }

  // Cancel and un-cancel are guarded contracts, not free-form status edits:
  // the endpoints refuse invoices with payments or returns and remember the
  // status they came from. A PUT that could set `Cancelled` directly would be a
  // second, unguarded way past exactly those checks.
  if (data.status === "Cancelled") {
    throw badRequest(
      "Cancel an invoice through POST /api/sales/:id/cancel, which checks " +
        "for payments and returns first",
      "USE_CANCEL_ENDPOINT"
    );
  }

  const current = await prisma.sale.findFirst({
    where: { id, organizationId, deletedAt: null },
    select: { status: true },
  });

  if (current?.status === "Cancelled") {
    throw conflict(
      "This invoice is cancelled. Un-cancel it through POST /api/sales/:id/uncancel first",
      "SALE_IS_CANCELLED",
      { status: current.status }
    );
  }

  const updateData: Prisma.SaleUncheckedUpdateInput = { ...data };

  // The PUT cannot rewrite lines (`SaleUpdateSchema` omits `items` — rewriting
  // quantities without replaying the stock movement would desync inventory), so
  // every stored line's own terms stay as the create path priced them. But the
  // header terms a PUT *can* change — the discount, and the inter-state claim
  // that decides CGST+SGST vs IGST — are exactly what the stored figures were
  // derived from at create time. Bank neither stale nor forged figures: replay
  // the stored lines through the same breakdown the create path stores from,
  // in the same transaction as the header rewrite.
  const discountChanged = data.discount !== undefined;
  const isInterStateChanged = data.isInterState !== undefined;

  let recompute: Awaited<ReturnType<typeof deriveSaleMoney>> | null = null;

  if (discountChanged || isInterStateChanged) {
    recompute = await deriveSaleMoney(id, organizationId, {
      discount: data.discount,
      isInterState: data.isInterState,
    });

    // Drafted into `updateData` below; the header columns carry exactly the
    // figures the line terms support, never the PUT's own word. The discount
    // itself is only assigned when the PUT stated one: an inter-state-only PUT
    // must not overwrite the stored trade term with a recompute artefact.
    updateData.totalAmount = recompute.money.total;
    updateData.taxAmount = recompute.money.taxAmount;
    updateData.cgstAmount = recompute.money.cgstAmount;
    updateData.sgstAmount = recompute.money.sgstAmount;
    updateData.igstAmount = recompute.money.igstAmount;

    if (discountChanged) {
      updateData.discount = recompute.money.discount;
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    // A soft-deleted invoice is out of circulation: its stock has been given
    // back, so rewriting its header would edit a document nothing matches
    // anymore. Restore it first.
    const sale = await tx.sale.update({
      where: { id, organizationId, deletedAt: null },
      data: updateData,
      include: detailInclude,
    });

    // Enforce `amountPaid <= totalAmount` atomically under the row lock held by
    // `tx.sale.update`: if a discount or tax change reduced the total below what
    // has already been paid, abort and roll back the transaction.
    if (
      updateData.totalAmount !== undefined &&
      toPaise(sale.amountPaid ?? 0) > toPaise(sale.totalAmount)
    ) {
      throw conflict(
        "The updated total cannot be less than the amount already paid on this invoice",
        "TOTAL_BELOW_AMOUNT_PAID",
        {
          totalAmount: toMoneyNumber(sale.totalAmount),
          amountPaid: toMoneyNumber(sale.amountPaid),
        }
      );
    }

    // An inter-state flip changes how each line's tax splits, and the split
    // lives per line row as well as in the header. The header update above
    // committed its new figures, so the line rows move in the same
    // transaction: a failure between them would leave a document whose lines
    // disagree with its own totals.
    if (recompute?.lineSplits) {
      for (const split of recompute.lineSplits) {
        await tx.saleItem.update({
          where: { id: split.id },
          data: {
            cgstRate: split.cgstRate,
            sgstRate: split.sgstRate,
            igstRate: split.igstRate,
            cgstAmount: split.cgstAmount,
            sgstAmount: split.sgstAmount,
            igstAmount: split.igstAmount,
          },
        });
      }
    }

    return sale;
  });

  invalidateTenantMetrics(organizationId, "sales");

  return updated;
}

/**
 * Derive an invoice's money figures from its *stored* lines plus the PUT's new
 * header terms — the same terms-in, figures-out contract `createSale` and the
 * document printout follow, pointed at rows instead of a request body.
 */
async function deriveSaleMoney(
  id: string,
  organizationId: string,
  next: { discount?: number; isInterState?: boolean }
) {
  const invoice = await prisma.sale.findFirst({
    where: { id, organizationId, deletedAt: null },
    select: {
      discount: true,
      isInterState: true,
      items: {
        select: {
          id: true,
          productId: true,
          quantity: true,
          unitPrice: true,
          taxPercent: true,
        },
      },
    },
  });

  if (!invoice) {
    throw notFound("Sale not found", "SALE_NOT_FOUND");
  }

  const productIds = [...new Set(invoice.items.map((item) => item.productId))];

  if (productIds.length > 0) {
    const owned = await prisma.product.findMany({
      where: { id: { in: productIds }, organizationId },
      select: { id: true, gstApplicable: true, gstRate: true },
    });

    if (owned.length !== productIds.length) {
      const ownedIds = new Set(owned.map((product) => product.id));
      throw badRequest(
        "One or more products do not exist in this organization",
        "PRODUCT_NOT_IN_ORGANIZATION",
        { productIds: productIds.filter((id) => !ownedIds.has(id)) }
      );
    }

    const productMap = new Map(owned.map((product) => [product.id, product]));

    const money = calculateSaleBreakdown({
      items: invoice.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        gstApplicable: productMap.get(item.productId)?.gstApplicable,
        gstRate: productMap.get(item.productId)?.gstRate,
        taxPercent: item.taxPercent ?? undefined,
      })),
      isInterState: next.isInterState ?? invoice.isInterState,
      discount:
        next.discount ??
        (invoice.discount != null ? toMoneyNumber(invoice.discount) : undefined),
    });

    if (isInvalidSaleTotal(money.total)) {
      throw badRequest(
        "Sale total cannot be negative. Check the discount and tax amounts.",
        "INVALID_TOTAL",
        { totalAmount: money.total }
      );
    }

    // Zip by construction, not by lookup: both lists came from the same stored
    // order, so `lineSplits[i]` belongs to `invoice.items[i]` — an update
    // matched by product id could mis-fire against two lines of one product.
    const lineSplits = money.items.map((line, index) => ({
      id: invoice.items[index].id,
      cgstRate: line.cgstRate,
      sgstRate: line.sgstRate,
      igstRate: line.igstRate,
      cgstAmount: line.cgstAmount,
      sgstAmount: line.sgstAmount,
      igstAmount: line.igstAmount,
    }));

    return {
      money,
      /** Non-null only when the PUT actually flips the inter-state claim. */
      lineSplits: Boolean(next.isInterState) === invoice.isInterState ? null : lineSplits,
    };
  }

  // Unreachable through normal use (a sale needs at least one item at create),
  // but a lineless invoice cannot feed the breakdown without inventing a
  // product read for nothing; refuse rather than guess.
  throw conflict("This invoice has no lines to reprice from", "SALE_HAS_NO_ITEMS", { id });
}

/**
 * Soft delete: give the stock back, stamp `deletedAt`, keep the document.
 *
 * The legacy delete removed the row and returned nothing — the comment that sat
 * here said a reversal flow "this checkpoint does not invent". Checkpoint 14
 * invents it, because a deleted invoice whose stock never came back leaves
 * `quantityOnHand` disagreeing with every document that exists.
 *
 * Three guards run before anything moves, all inside one `Serializable`
 * transaction so a concurrent payment or return cannot slip past them:
 *
 * - **Payments.** An invoice with money against it cannot vanish: the payment
 *   would become a credit with no invoice it was ever applied to. Correct the
 *   payments first (a payment soft-deletes too), then the invoice.
 * - **Returns.** A SALE return is held to this invoice's lines. Deleting the
 *   invoice underneath an active return would strand the return on a document
 *   that no longer claims to have sold anything.
 * - **Cancelled invoices reverse nothing.** Cancelling already left the stock
 *   where it is, so this is the one path where the reversal is real work rather
 *   than bookkeeping — see below.
 *
 * The reversal itself is an increase, so it needs no availability guard: the
 * sale took these units out, and they are either in the warehouse or they are
 * not, but putting them back can never go negative.
 */
export async function deleteSale(id: string, organizationId: string, userId: string) {
  const result = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.sale.findFirst({
        where: { id, organizationId },
        include: { items: { select: { productId: true, quantity: true } } },
      });

      if (!existing) {
        throw notFound("Sale not found", "SALE_NOT_FOUND");
      }

      if (existing.deletedAt) {
        throw conflict("This invoice has already been deleted", "SALE_ALREADY_DELETED", {
          id: existing.id,
          saleCode: existing.saleCode,
        });
      }

      if (toMoneyNumber(existing.amountPaid) > 0) {
        throw conflict(
          "This invoice has payments recorded against it. Correct them first, " +
            "then delete the invoice.",
          "SALE_HAS_PAYMENTS",
          { saleCode: existing.saleCode, amountPaid: existing.amountPaid }
        );
      }

      const activeReturns = await tx.return.count({
        where: { saleId: existing.id, organizationId, deletedAt: null },
      });

      if (activeReturns > 0) {
        throw conflict(
          "Returns have been recorded against this invoice. Delete those first, " +
            "then delete the invoice.",
          "SALE_HAS_RETURNS",
          { saleCode: existing.saleCode, returns: activeReturns }
        );
      }

      for (const [productId, quantity] of demandByProduct(existing.items)) {
        // Giving stock back never refuses, and the batches the invoice
        // consumed are credited as it comes — the stock-movement module owns
        // both the ledger row and that consequence.
        await applyStockMovement({
          tx,
          organizationId,
          userId,
          productId,
          direction: "in",
          quantity,
          movementType: "IN",
          reason: `Reversal of sale ${existing.saleCode}`,
          reference: existing.saleCode,
        });
      }

      return tx.sale.update({
        where: { id, organizationId },
        data: { deletedAt: new Date() },
        include: detailInclude,
      });
    },
    { isolationLevel: "Serializable" }
  );

  invalidateTenantMetrics(organizationId, "sales");

  return result;
}

/**
 * Undo a soft delete: re-consume the stock the delete gave back, then clear
 * `deletedAt`.
 *
 * This is the direction that can fail. The sale is asking for units back out of
 * the warehouse, and they may have been sold on since — the guarded decrement
 * refuses rather than clamps, exactly like `createSale`, so a restore can never
 * drive `quantityOnHand` negative or write a ledger row whose arithmetic does
 * not hold.
 */
export async function restoreSale(id: string, organizationId: string, userId: string) {
  const result = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.sale.findFirst({
        where: { id, organizationId },
        include: { items: { select: { productId: true, quantity: true } } },
      });

      if (!existing) {
        throw notFound("Sale not found", "SALE_NOT_FOUND");
      }

      if (!existing.deletedAt) {
        throw conflict("This invoice is not deleted", "SALE_NOT_DELETED", {
          id: existing.id,
          saleCode: existing.saleCode,
        });
      }

      for (const [productId, quantity] of demandByProduct(existing.items)) {
        await applyStockMovement({
          tx,
          organizationId,
          userId,
          productId,
          direction: "out",
          quantity,
          movementType: "OUT",
          reason: `Restoration of sale ${existing.saleCode}`,
          reference: existing.saleCode,
          refusal: (available) =>
            conflict(
              "There is no longer enough stock on hand to re-apply this invoice, " +
                "so it cannot be restored",
              "INSUFFICIENT_STOCK_FOR_RESTORE",
              { productId, available, requested: quantity }
            ),
        });
      }

      return tx.sale.update({
        where: { id, organizationId },
        data: { deletedAt: null },
        include: detailInclude,
      });
    },
    { isolationLevel: "Serializable" }
  );

  invalidateTenantMetrics(organizationId, "sales");

  return result;
}

/**
 * Cancel an invoice without touching stock — cancelling never has, and that is
 * the point of it as distinct from deleting: cancel keeps the goods out of the
 * warehouse (the sale still happened) while taking the document out of
 * circulation. `statusBeforeCancel` remembers what it was, so un-cancel is an
 * exact undo rather than a guess.
 *
 * Refused while money is against it, for the same reason deletion is: a
 * cancelled invoice nothing can settle would strand the payments.
 */
export async function cancelSale(id: string, organizationId: string, userId?: string) {
  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.sale.findFirst({
      where: { id, organizationId, deletedAt: null },
      select: { id: true, saleCode: true, status: true, amountPaid: true },
    });

    if (!existing) {
      throw notFound("Sale not found", "SALE_NOT_FOUND");
    }

    if (existing.status === "Cancelled") {
      throw conflict("This invoice is already cancelled", "SALE_ALREADY_CANCELLED", {
        saleCode: existing.saleCode,
      });
    }

    if (toMoneyNumber(existing.amountPaid) > 0) {
      throw conflict(
        "This invoice has payments recorded against it. Correct them first, " +
          "then cancel the invoice.",
        "SALE_HAS_PAYMENTS",
        { saleCode: existing.saleCode, amountPaid: existing.amountPaid }
      );
    }

    // A cancelled invoice that still carries returns would leave the customer's
    // goods credited against a document that never happened. Same refusal the
    // delete gives, for the same reason.
    const activeReturns = await tx.return.count({
      where: { saleId: existing.id, organizationId, deletedAt: null },
    });

    if (activeReturns > 0) {
      throw conflict(
        "Returns have been recorded against this invoice. Delete those first, " +
          "then cancel the invoice.",
        "SALE_HAS_RETURNS",
        { saleCode: existing.saleCode, returns: activeReturns }
      );
    }

    const cancelled = await tx.sale.update({
      where: { id, organizationId },
      data: { status: "Cancelled", statusBeforeCancel: existing.status },
      include: detailInclude,
    });

    await recordAuditLog(
      {
        organizationId,
        userId: userId ?? null,
        entityType: "SALE",
        entityId: existing.saleCode,
        action: "CANCEL",
        details: { id, saleCode: existing.saleCode },
      },
      tx
    );

    return cancelled;
  });

  invalidateTenantMetrics(organizationId, "sales");

  return updated;
}

/**
 * Un-cancel. Stock was never touched by the cancel, so nothing is re-applied
 * and no availability check is needed — the asymmetry with `restoreSale` is
 * what makes cancel the cheap operation and delete the expensive one.
 */
export async function uncancelSale(id: string, organizationId: string) {
  const existing = await prisma.sale.findFirst({
    where: { id, organizationId, deletedAt: null },
    select: { id: true, saleCode: true, status: true, statusBeforeCancel: true },
  });

  if (!existing) {
    throw notFound("Sale not found", "SALE_NOT_FOUND");
  }

  if (existing.status !== "Cancelled") {
    throw conflict("This invoice is not cancelled", "SALE_NOT_CANCELLED", {
      saleCode: existing.saleCode,
      status: existing.status,
    });
  }

  const updated = await prisma.sale.update({
    where: { id, organizationId },
    data: { status: existing.statusBeforeCancel ?? "Pending", statusBeforeCancel: null },
    include: detailInclude,
  });

  invalidateTenantMetrics(organizationId, "sales");

  return updated;
}

export async function getSaleInvoiceData(id: string, organizationId: string) {
  const sale = await getSaleByIdOrCode(id, organizationId);

  const items = sale.items || [];

  // The read path asks the same module the write path used, fed with the
  // figures as they are stored: each line passes its stored subtotal and split
  // through untouched, and the header's own tax wins exactly as it did on the
  // way in. Nothing is re-derived from rates that could have changed since.
  const money = calculateSaleBreakdown({
    items: items.map((it) => ({
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      subtotal: it.totalPrice ?? it.quantity * toMoneyNumber(it.unitPrice),
      cgstRate: it.cgstRate ?? 0,
      sgstRate: it.sgstRate ?? 0,
      igstRate: it.igstRate ?? 0,
      cgstAmount: it.cgstAmount ?? 0,
      sgstAmount: it.sgstAmount ?? 0,
      igstAmount: it.igstAmount ?? 0,
    })),
    discount: sale.discount ?? undefined,
    taxAmount: sale.taxAmount ?? undefined,
    cgstAmount: sale.cgstAmount ?? undefined,
    sgstAmount: sale.sgstAmount ?? undefined,
    igstAmount: sale.igstAmount ?? undefined,
  });

  return {
    ...sale,
    subtotal: money.subtotal,
    totalTax: money.taxAmount,
    items: items.map((it, index) => ({
      ...it,
      totalPrice: money.items[index].subtotal,
    })),
  };
}

export type SalesmanSummaryArgs = {
  organizationId: string;
  salesmanId: string;
  startDate?: Date;
  endDate?: Date;
};

export async function getSalesmanSummary({
  organizationId,
  salesmanId,
  startDate,
  endDate,
}: SalesmanSummaryArgs) {
  const where: Prisma.SaleWhereInput = {
    organizationId,
    salesmanId,
    status: "Completed",
    deletedAt: null,
  };

  if (startDate || endDate) {
    const saleDateFilter: Prisma.DateTimeFilter = {};

    if (startDate) {
      saleDateFilter.gte = startDate;
    }

    if (endDate) {
      const end = new Date(endDate);

      if (
        end.getHours() === 0 &&
        end.getMinutes() === 0 &&
        end.getSeconds() === 0 &&
        end.getMilliseconds() === 0
      ) {
        end.setHours(23, 59, 59, 999);
      }

      saleDateFilter.lte = end;
    }

    where.saleDate = saleDateFilter;
  }

  const sales = await prisma.sale.findMany({
    where,
    include: {
      customer: { select: { id: true, name: true } },
      items: { select: { quantity: true, unitPrice: true, totalPrice: true } },
    },
    orderBy: { saleDate: "desc" },
  });

  let totalPacks = 0;
  let totalAmount = 0;

  const itemizedSales = sales.map((sale) => {
    const salePacks = (sale.items ?? []).reduce((sum, item) => sum + item.quantity, 0);
    const saleAmount = Number(sale.totalAmount);
    totalPacks += salePacks;
    totalAmount += saleAmount;

    return {
      id: sale.id,
      saleCode: sale.saleCode,
      saleDate: sale.saleDate,
      customerName: sale.customer?.name ?? "Walk-in Customer",
      packs: salePacks,
      totalAmount: saleAmount,
    };
  });

  return {
    salesmanId,
    totalInvoices: sales.length,
    totalPacks,
    totalAmount,
    sales: itemizedSales,
  };
}
