import { Router } from "express";
import {
  SupplierSchema,
  SupplierUpdateSchema,
  supplierLedgerQuerySchema,
  supplierListQuerySchema,
} from "@dms/shared";
import { asyncHandler } from "../http";
import {
  addSupplier,
  getSupplierById,
  getSupplierLedger,
  getSuppliers,
  removeSupplier,
  updateSupplier,
} from "../services/supplier";
import { getCompanySettings } from "../services/settings";
import { generateSupplierStatementPdf } from "../services/supplier-statement-pdf";
import { renderSupplierStatementHtml } from "../services/supplier-statement-template";

export const supplierRouter: Router = Router();

supplierRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = supplierListQuerySchema.parse(req.query);

    const result = await getSuppliers({
      organizationId: req.auth.organizationId,
      ...query,
    });

    res.json(result);
  })
);

supplierRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const supplier = await getSupplierById(req.params.id, req.auth.organizationId);

    res.json(supplier);
  })
);

supplierRouter.get(
  "/:id/ledger",
  asyncHandler(async (req, res) => {
    const query = supplierLedgerQuerySchema.parse(req.query);

    const ledger = await getSupplierLedger({
      supplierId: req.params.id,
      organizationId: req.auth.organizationId,
      ...query,
    });

    res.json(ledger);
  })
);

supplierRouter.get(
  ["/:id/statement/pdf", "/:id/ledger/pdf"],
  asyncHandler(async (req, res) => {
    const query = supplierLedgerQuerySchema.parse(req.query);

    const ledger = await getSupplierLedger({
      supplierId: req.params.id,
      organizationId: req.auth.organizationId,
      ...query,
    });

    const settings = await getCompanySettings(req.auth.organizationId);

    const pdfBuffer = await generateSupplierStatementPdf({
      company: {
        name: settings.displayName,
        address: settings.address,
        gstin: settings.gstin,
      },
      ...ledger,
    });

    const safeName = ledger.supplier.companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const dateStr = new Date().toISOString().split("T")[0];
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="supplier-statement-${safeName}-${dateStr}.pdf"`
    );
    res.send(Buffer.from(pdfBuffer));
  })
);

supplierRouter.get(
  ["/:id/statement/html", "/:id/statement/print", "/:id/ledger/html", "/:id/ledger/print"],
  asyncHandler(async (req, res) => {
    const query = supplierLedgerQuerySchema.parse(req.query);

    const ledger = await getSupplierLedger({
      supplierId: req.params.id,
      organizationId: req.auth.organizationId,
      ...query,
    });

    const settings = await getCompanySettings(req.auth.organizationId);
    const isPrintRoute = req.path.endsWith("/print");

    const autoPrint =
      req.query.autoprint === "1" ||
      req.query.autoprint === "true" ||
      (isPrintRoute && req.query.autoprint !== "0" && req.query.autoprint !== "false");

    const html = renderSupplierStatementHtml(
      {
        company: {
          name: settings.displayName,
          address: settings.address,
          gstin: settings.gstin,
        },
        ...ledger,
      },
      { autoPrint }
    );

    res.type("html").send(html);
  })
);

supplierRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const data = SupplierSchema.parse(req.body);
    const supplier = await addSupplier(data, req.auth.organizationId);
    res.status(201).json(supplier);
  })
);

supplierRouter.put(
  "/:id",
  asyncHandler(async (req, res) => {
    const data = SupplierUpdateSchema.parse(req.body);

    const supplier = await updateSupplier(
      req.params.id,
      data,
      req.auth.organizationId
    );

    res.json(supplier);
  })
);

supplierRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    await removeSupplier(req.params.id, req.auth.organizationId);
    res.status(204).send();
  })
);
