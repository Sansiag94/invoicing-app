ALTER TABLE "Business"
ADD COLUMN "eurPaymentAccountHolder" TEXT,
ADD COLUMN "eurPaymentIban" TEXT,
ADD COLUMN "eurPaymentBic" TEXT,
ADD COLUMN "revolutLink" TEXT,
ADD COLUMN "revolutTag" TEXT;

ALTER TABLE "Client"
ADD COLUMN "preferredInvoiceCurrency" TEXT NOT NULL DEFAULT 'CHF';

ALTER TABLE "Invoice"
ADD COLUMN "accountingCurrency" TEXT NOT NULL DEFAULT 'CHF',
ADD COLUMN "accountingExchangeRate" DOUBLE PRECISION,
ADD COLUMN "accountingSubtotal" DOUBLE PRECISION,
ADD COLUMN "accountingTaxAmount" DOUBLE PRECISION,
ADD COLUMN "accountingTotalAmount" DOUBLE PRECISION;

UPDATE "Invoice"
SET
  "accountingExchangeRate" = 1,
  "accountingSubtotal" = "subtotal",
  "accountingTaxAmount" = "taxAmount",
  "accountingTotalAmount" = "totalAmount"
WHERE "currency" = 'CHF';

ALTER TABLE "Payment"
ADD COLUMN "accountingCurrency" TEXT NOT NULL DEFAULT 'CHF',
ADD COLUMN "accountingExchangeRate" DOUBLE PRECISION,
ADD COLUMN "accountingAmount" DOUBLE PRECISION;

UPDATE "Payment"
SET
  "accountingExchangeRate" = 1,
  "accountingAmount" = "amount"
WHERE "currency" = 'CHF';
