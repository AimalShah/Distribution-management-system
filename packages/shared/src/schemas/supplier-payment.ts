import { z } from "zod";
import { optionalDate, optionalText } from "../inputs";
import { paginationQuerySchema } from "../pagination";

/**
 * The methods a supplier payment can be recorded against.
 */
export const SupplierPaymentMethods = [
  "Cash",
  "Bank Transfer",
  "Mobile Wallet",
  "Cheque",
  "Other",
] as const;

/**
 * One record of money paid to a supplier.
 *
 * `purchaseId` omitted means the payment lands on the supplier's account
 * unallocated (advance / on account); present means it settles that purchase
 * bill, and the service moves `Purchase.amountPaid` in the same transaction.
 */
export const SupplierPaymentCreateSchema = z.object({
  paymentCode: z.string().trim().optional(),
  supplierId: z.string().trim().min(1, "Please select a supplier"),
  purchaseId: z.string().trim().min(1, "Please select a purchase").optional(),
  amount: z
    .number("Expected a number")
    .positive("Payment amount must be greater than zero"),
  paymentMethod: z.enum(SupplierPaymentMethods),
  referenceNumber: optionalText("Reference number cannot be empty"),
  notes: optionalText("Notes cannot be empty"),
  // Absent means "now", matching purchaseDate and payment paidAt.
  paymentDate: optionalDate,
});

export const supplierPaymentListQuerySchema = paginationQuerySchema.extend({
  supplierId: z.string().trim().optional(),
  purchaseId: z.string().trim().optional(),
  // `deleted=true` is the correction view; absent means live payments only.
  deleted: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export type SupplierPaymentMethodValue = (typeof SupplierPaymentMethods)[number];

export type SupplierPaymentCreateInput = z.output<typeof SupplierPaymentCreateSchema>;

export type SupplierPaymentListQuery = z.output<typeof supplierPaymentListQuerySchema>;
