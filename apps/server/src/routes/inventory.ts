import { Router } from "express";
import { z } from "zod";
import {
  InventoryAdjustSchema,
  InventoryCreateSchema,
  InventorySettingsSchema,
  batchListQuerySchema,
  inventoryListQuerySchema,
  inventoryLogsQuerySchema,
  lowStockQuerySchema,
  type InventoryBulkImportRow,
} from "@dms/shared";
import { asyncHandler, badRequest } from "../http";
import {
  getExpiringSoonBatches,
  getStockBatchById,
  listStockBatches,
} from "../services/batch";
import Papa from "papaparse";
import {
  adjustInventory,
  bulkImportInventory,
  createInventory,
  getInventory,
  getInventoryById,
  getInventoryLogs,
  getLowStock,
  updateInventorySettings,
} from "../services/inventory";
import { requireUserId } from "../middleware/auth-context";

const MAX_BULK_IMPORT_ROWS = 5000;

const MAX_BULK_IMPORT_CSV_CHARS = 5 * 1024 * 1024; // 5 MB

const expiringBatchesQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(3650).default(30),
  limit: z.coerce.number().int().min(1).max(500).default(5),
});

const bulkImportRawRowSchema = z.object({
  productCode: z.union([z.string(), z.number()]).optional(),
  productName: z.string().optional(),
  quantityOnHand: z.union([z.number(), z.string()]).optional(),
  reorderLevel: z.union([z.number(), z.string()]).optional(),
  maxStockLevel: z.union([z.number(), z.string()]).optional(),
});

const bulkImportRowsArraySchema = z.array(bulkImportRawRowSchema);

const bulkImportPayloadSchema = z.union([
  z.array(z.unknown()),
  z.object({ rows: z.array(z.unknown()) }),
  z.string().max(MAX_BULK_IMPORT_CSV_CHARS),
  z.object({ csv: z.string().max(MAX_BULK_IMPORT_CSV_CHARS) }),
]);

export const inventoryRouter: Router = Router();

inventoryRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = inventoryListQuerySchema.parse(req.query);

    const result = await getInventory({
      organizationId: req.auth.organizationId,
      ...query,
    });

    res.json(result);
  })
);

// `/logs`, `/low-stock`, and `/batches` are registered before `/:id` so the literal segments
// always win; the plan listed `/:id` first, which would swallow all of them.
inventoryRouter.get(
  "/logs",
  asyncHandler(async (req, res) => {
    const query = inventoryLogsQuerySchema.parse(req.query);

    const result = await getInventoryLogs({
      organizationId: req.auth.organizationId,
      ...query,
    });

    res.json(result);
  })
);

inventoryRouter.get(
  "/low-stock",
  asyncHandler(async (req, res) => {
    const query = lowStockQuerySchema.parse(req.query);

    const result = await getLowStock({
      organizationId: req.auth.organizationId,
      ...query,
    });

    res.json(result);
  })
);

inventoryRouter.get(
  "/batches",
  asyncHandler(async (req, res) => {
    const query = batchListQuerySchema.parse(req.query);
    const result = await listStockBatches(req.auth.organizationId, query);
    res.json(result);
  })
);

inventoryRouter.get(
  "/batches/expiring",
  asyncHandler(async (req, res) => {
    const { days, limit } = expiringBatchesQuerySchema.parse(req.query);
    const result = await getExpiringSoonBatches(req.auth.organizationId, days, limit);
    res.json(result);
  })
);

inventoryRouter.get(
  "/batches/:id",
  asyncHandler(async (req, res) => {
    const result = await getStockBatchById(req.params.id, req.auth.organizationId);
    res.json(result);
  })
);

inventoryRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const data = InventoryCreateSchema.parse(req.body);
    const inventory = await createInventory(data, req.auth.organizationId, req.auth.userId);
    res.status(201).json(inventory);
  })
);

inventoryRouter.post(
  "/adjust",
  asyncHandler(async (req, res) => {
    const data = InventoryAdjustSchema.parse(req.body);

    // Every adjustment writes an `InventoryLog`, whose `userId` is required, so
    // the caller has to say who they are.
    const userId = requireUserId(req.auth.userId);

    const inventory = await adjustInventory(data, req.auth.organizationId, userId);

    res.json(inventory);
  })
);

inventoryRouter.post(
  "/bulk-import",
  asyncHandler(async (req, res) => {
    const payload = bulkImportPayloadSchema.safeParse(req.body);

    if (!payload.success) {
      throw badRequest(
        "Request body must contain 'rows' array or 'csv' string",
        "INVALID_BULK_IMPORT_PAYLOAD"
      );
    }

    let rawRows: unknown[] = [];

    if (Array.isArray(payload.data)) {
      rawRows = payload.data;
    } else if (typeof payload.data === "object" && "rows" in payload.data) {
      rawRows = payload.data.rows;
    } else {
      const csvStr =
        typeof payload.data === "string" ? payload.data : payload.data.csv;

      const parsed = Papa.parse<Record<string, unknown>>(csvStr, {
        header: true,
        skipEmptyLines: "greedy",
      });

      rawRows = parsed.data.map((r) => ({
        productCode: r.productCode || r.product_code || r.code || r.sku,
        productName: r.productName || r.product_name || r.name,
        quantityOnHand: r.quantityOnHand ?? r.quantity ?? r.qty ?? r.stock,
        reorderLevel: r.reorderLevel ?? r.reorder_level ?? r.minStock,
        maxStockLevel: r.maxStockLevel ?? r.max_stock_level ?? r.maxStock,
      }));
    }

    if (rawRows.length > MAX_BULK_IMPORT_ROWS) {
      throw badRequest(
        `Bulk import is limited to ${MAX_BULK_IMPORT_ROWS} rows per request`,
        "BULK_IMPORT_ROW_LIMIT_EXCEEDED"
      );
    }

    const rows = bulkImportRowsArraySchema.parse(rawRows) as InventoryBulkImportRow[];

    const userId = requireUserId(req.auth.userId);
    const result = await bulkImportInventory(rows, req.auth.organizationId, userId);
    res.json(result);
  })
);

inventoryRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const inventory = await getInventoryById(
      req.params.id,
      req.auth.organizationId
    );

    res.json(inventory);
  })
);

inventoryRouter.put(
  "/:id/settings",
  asyncHandler(async (req, res) => {
    const data = InventorySettingsSchema.parse(req.body);

    const inventory = await updateInventorySettings(
      req.params.id,
      data,
      req.auth.organizationId
    );

    res.json(inventory);
  })
);
