import { Router } from "express";
import { SupplierPaymentCreateSchema, supplierPaymentListQuerySchema } from "@dms/shared";
import { asyncHandler } from "../http";
import {
  createSupplierPayment,
  deleteSupplierPayment,
  getSupplierPaymentById,
  getSupplierPayments,
} from "../services/supplier-payment";
import { requireUserId } from "../middleware/auth-context";

export const supplierPaymentRouter: Router = Router();

supplierPaymentRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = supplierPaymentListQuerySchema.parse(req.query);

    const result = await getSupplierPayments({
      organizationId: req.auth.organizationId,
      ...query,
    });

    res.json(result);
  })
);

supplierPaymentRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const payment = await getSupplierPaymentById(req.params.id, req.auth.organizationId);

    res.json(payment);
  })
);

supplierPaymentRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const data = SupplierPaymentCreateSchema.parse(req.body);
    const userId = requireUserId(req.auth.userId);

    const created = await createSupplierPayment(data, req.auth.organizationId, userId);
    res.status(201).json(created);
  })
);

supplierPaymentRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const corrected = await deleteSupplierPayment(req.params.id, req.auth.organizationId);
    res.json(corrected);
  })
);
