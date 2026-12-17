-- Add amountPaid tracking to purchases for allocated supplier payments
ALTER TABLE "purchases"
  ADD COLUMN "amountPaid" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "purchases"
  ADD CONSTRAINT "purchases_amountPaid_non_negative"
  CHECK ("amountPaid" >= 0);

-- CreateTable: supplier_payments
CREATE TABLE "supplier_payments" (
    "id" TEXT NOT NULL,
    "paymentCode" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "purchaseId" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "referenceNumber" TEXT,
    "notes" TEXT,
    "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "supplier_payments_amount_positive" CHECK ("amount" > 0)
);

-- CreateIndex
CREATE INDEX "supplier_payments_organizationId_paymentDate_idx" ON "supplier_payments"("organizationId", "paymentDate" DESC);

-- CreateIndex
CREATE INDEX "supplier_payments_organizationId_supplierId_idx" ON "supplier_payments"("organizationId", "supplierId");

-- CreateIndex
CREATE INDEX "supplier_payments_supplierId_idx" ON "supplier_payments"("supplierId");

-- CreateIndex
CREATE INDEX "supplier_payments_purchaseId_idx" ON "supplier_payments"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payments_organizationId_paymentCode_key" ON "supplier_payments"("organizationId", "paymentCode");

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
