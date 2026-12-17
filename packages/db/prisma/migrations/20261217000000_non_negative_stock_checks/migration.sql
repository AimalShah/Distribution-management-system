-- Enforce non-negative stock invariants at the database layer.
ALTER TABLE "inventory"
  ADD CONSTRAINT "inventory_quantityOnHand_non_negative"
  CHECK ("quantityOnHand" >= 0);

ALTER TABLE "stock_batches"
  ADD CONSTRAINT "stock_batches_quantityRemaining_non_negative"
  CHECK ("quantityRemaining" >= 0);
