export const SETTLED_PAYMENT_STATUSES = ["manual_paid", "paid", "succeeded"] as const;

export type PaymentLike = {
  amount: number;
  status: string;
  accountingAmount?: number | null;
};

export function isSettledPaymentStatus(status: string): boolean {
  return SETTLED_PAYMENT_STATUSES.includes(status as (typeof SETTLED_PAYMENT_STATUSES)[number]);
}

function getPaymentReportingAmount(payment: PaymentLike): number {
  return typeof payment.accountingAmount === "number" && Number.isFinite(payment.accountingAmount)
    ? payment.accountingAmount
    : payment.amount;
}

export function getSettledPaymentAmount(payments: PaymentLike[]): number {
  return payments
    .filter((payment) => isSettledPaymentStatus(payment.status))
    .reduce((sum, payment) => sum + getPaymentReportingAmount(payment), 0);
}

export function getOutstandingInvoiceAmount(invoice: {
  status?: string;
  totalAmount: number;
  accountingTotalAmount?: number | null;
  payments: PaymentLike[];
}): number {
  if (invoice.status === "paid" || invoice.status === "cancelled") {
    return 0;
  }

  const invoiceAmount =
    typeof invoice.accountingTotalAmount === "number" && Number.isFinite(invoice.accountingTotalAmount)
      ? invoice.accountingTotalAmount
      : invoice.totalAmount;

  return Math.max(0, invoiceAmount - getSettledPaymentAmount(invoice.payments));
}

export function isInvoiceFullySettled(invoice: {
  totalAmount: number;
  accountingTotalAmount?: number | null;
  payments: PaymentLike[];
}): boolean {
  const invoiceAmount =
    typeof invoice.accountingTotalAmount === "number" && Number.isFinite(invoice.accountingTotalAmount)
      ? invoice.accountingTotalAmount
      : invoice.totalAmount;

  return getSettledPaymentAmount(invoice.payments) >= invoiceAmount - 0.005;
}
