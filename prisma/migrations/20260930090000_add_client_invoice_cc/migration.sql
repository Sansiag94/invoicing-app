ALTER TABLE "Client" ADD COLUMN "invoiceCcEmails" TEXT;
ALTER TABLE "Client" ADD COLUMN "sendRemindersToCc" BOOLEAN NOT NULL DEFAULT false;
