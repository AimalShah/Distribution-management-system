import prisma from "@dms/db";
import { fromPaise, paiseToDecimal, toPaise } from "@dms/shared";
import type { Prisma } from "@dms/db";
import type { SupplierPaymentCreateInput, SupplierPaymentListQuery } from "@dms/shared";
import { badRequest, conflict, notFound } from "../http/errors";
import { invalidateTenantMetrics } from "../utils/cache";
import { nextDocumentCode } from "./document-code";

const listInclude = {
  supplier: {
    select: {
      id: true,
      supplierCode: true,
      companyName: true,
      contactPerson: true,
      phone: true,
    },
  },
  purchase: {
    select: {
      id: true,
      purchaseCode: true,
      totalAmount: true,
      amountPaid: true,
      status: true,
    },
  },
  createdBy: { select: { name: true, email: true } },
} satisfies Prisma.SupplierPaymentInclude;

export async function getSupplierPayments({
  organizationId,
  page,
  pageSize,
  supplierId,
  purchaseId,
  deleted,
}: SupplierPaymentListQuery & { organizationId: string }) {
  const where: Prisma.SupplierPaymentWhereInput = {
    organizationId,
    deletedAt: deleted ? { not: null } : null,
  };

  if (supplierId) {
    where.supplierId = supplierId;
  }

  if (purchaseId) {
    where.purchaseId = purchaseId;
  }

  const [data, total] = await Promise.all([
    prisma.supplierPayment.findMany({
      where,
      include: listInclude,
      orderBy: { paymentDate: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.supplierPayment.count({ where }),
  ]);

  return { data, pageCount: Math.ceil(total / pageSize), total };
}

export async function getSupplierPaymentById(id: string, organizationId: string) {
  const payment = await prisma.supplierPayment.findFirst({
    where: { id, organizationId },
    include: listInclude,
  });

  if (!payment) {
    throw notFound("Supplier payment not found", "SUPPLIER_PAYMENT_NOT_FOUND");
  }

  return payment;
}

/**
 * Record money paid to a supplier.
 *
 * With a `purchaseId` the payment settles that purchase bill and
 * `Purchase.amountPaid` moves inside the same transaction. Both the supplier
 * and (when allocated) purchase rows are locked with `FOR UPDATE`, and the
 * over-payment guard is enforced with a conditional update (`amountPaid <=
 * totalAmount - amount`) using `BigInt` paise arithmetic.
 *
 * Without a `purchaseId` the money sits on the supplier's account as an
 * unallocated payment / advance, appearing on the supplier statement without
 * touching any specific purchase.
 */
export async function createSupplierPayment(
  data: SupplierPaymentCreateInput,
  organizationId: string,
  userId: string
) {
  const result = await prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findFirst({
      where: { id: data.supplierId, organizationId },
      select: { id: true },
    });

    if (!supplier) {
      throw badRequest(
        "The supplier does not exist in this organization",
        "SUPPLIER_NOT_IN_ORGANIZATION",
        { supplierId: data.supplierId }
      );
    }

    if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
      await tx.$queryRaw`
        SELECT id FROM "supplier"
        WHERE id = ${data.supplierId} AND "organizationId" = ${organizationId}
        FOR UPDATE
      `;
    }

    const paymentCode = await nextDocumentCode(tx, organizationId, "supplier_payment");
    const amountPaise = toPaise(data.amount);

    if (data.purchaseId) {
      if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
        await tx.$queryRaw`
          SELECT id FROM "purchases"
          WHERE id = ${data.purchaseId} AND "organizationId" = ${organizationId}
          FOR UPDATE
        `;
      }

      const purchase = await tx.purchase.findFirst({
        where: { id: data.purchaseId, organizationId },
        select: {
          id: true,
          purchaseCode: true,
          supplierId: true,
          status: true,
          totalAmount: true,
          amountPaid: true,
          deletedAt: true,
        },
      });

      if (!purchase) {
        throw badRequest(
          "The purchase does not exist in this organization",
          "PURCHASE_NOT_IN_ORGANIZATION",
          { purchaseId: data.purchaseId }
        );
      }

      if (purchase.deletedAt) {
        throw conflict(
          "That purchase has been deleted, so no payment can be recorded against it",
          "PURCHASE_DELETED",
          { purchaseCode: purchase.purchaseCode }
        );
      }

      if ((purchase.status ?? "").trim().toLowerCase() === "cancelled") {
        throw conflict(
          "That purchase is cancelled, so no payment can be recorded against it",
          "PURCHASE_CANCELLED",
          { purchaseCode: purchase.purchaseCode }
        );
      }

      if (purchase.supplierId !== data.supplierId) {
        throw badRequest(
          "That purchase belongs to a different supplier",
          "PURCHASE_SUPPLIER_MISMATCH",
          { purchaseId: purchase.id, supplierId: data.supplierId }
        );
      }

      const totalPaise = toPaise(purchase.totalAmount);
      const paidPaise = toPaise(purchase.amountPaid);
      const remainingPaise = totalPaise - paidPaise;
      const remaining = fromPaise(remainingPaise);
      const maximumPaidPaise = totalPaise - amountPaise;

      if (amountPaise > remainingPaise) {
        throw conflict(
          "That payment would take the purchase past its total",
          "PAYMENT_EXCEEDS_BALANCE",
          { purchaseCode: purchase.purchaseCode, remaining, requested: data.amount }
        );
      }

      const claimed = await tx.purchase.updateMany({
        where: {
          id: purchase.id,
          organizationId,
          deletedAt: null,
          amountPaid: { lte: paiseToDecimal(maximumPaidPaise) },
        },
        data: { amountPaid: { increment: paiseToDecimal(amountPaise) } },
      });

      if (claimed.count === 0) {
        throw conflict(
          "That payment would take the purchase past its total",
          "PAYMENT_EXCEEDS_BALANCE",
          { purchaseCode: purchase.purchaseCode, remaining, requested: data.amount }
        );
      }
    }

    return tx.supplierPayment.create({
      data: {
        paymentCode,
        organizationId,
        supplierId: data.supplierId,
        purchaseId: data.purchaseId ?? null,
        amount: paiseToDecimal(amountPaise),
        paymentMethod: data.paymentMethod,
        referenceNumber: data.referenceNumber,
        notes: data.notes,
        paymentDate: data.paymentDate ?? new Date(),
        createdById: userId,
      },
      include: listInclude,
    });
  });

  invalidateTenantMetrics(organizationId, "purchases");

  return result;
}

/**
 * Correct a supplier payment by soft-deleting it — never by removing the row.
 *
 * Stamping `deletedAt` takes its amount back off the purchase bill it settled
 * (guarded so `amountPaid` cannot go negative), and the correction stays in the
 * audit trail.
 */
export async function deleteSupplierPayment(id: string, organizationId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.supplierPayment.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        paymentCode: true,
        purchaseId: true,
        amount: true,
        deletedAt: true,
      },
    });

    if (!existing) {
      throw notFound("Supplier payment not found", "SUPPLIER_PAYMENT_NOT_FOUND");
    }

    if (existing.deletedAt) {
      throw conflict(
        "This supplier payment has already been corrected",
        "SUPPLIER_PAYMENT_ALREADY_DELETED",
        { paymentCode: existing.paymentCode }
      );
    }

    if (existing.purchaseId) {
      const claimed = await tx.purchase.updateMany({
        where: {
          id: existing.purchaseId,
          organizationId,
          amountPaid: { gte: existing.amount },
        },
        data: { amountPaid: { decrement: existing.amount } },
      });

      if (claimed.count === 0) {
        throw conflict(
          "The purchase this payment settled no longer carries that balance, so the correction was refused",
          "PAYMENT_BALANCE_UNDERFLOW",
          { paymentCode: existing.paymentCode, amount: existing.amount }
        );
      }
    }

    return tx.supplierPayment.update({
      where: { id, organizationId },
      data: { deletedAt: new Date() },
      include: listInclude,
    });
  });

  invalidateTenantMetrics(organizationId, "purchases");

  return result;
}
