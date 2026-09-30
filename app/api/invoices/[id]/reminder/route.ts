import { NextResponse } from "next/server";
import crypto from "crypto";
import prisma from "@/lib/prisma";
import { apiError } from "@/lib/api-response";
import { getAuthenticatedUser, isAuthenticationError } from "@/lib/auth";
import {
  buildPublicInvoiceLink,
  isEmailConfigurationError,
  isEmailDeliveryError,
  sendManualInvoiceReminderEmail,
} from "@/lib/email";
import { getInvoiceSenderName, normalizeInvoiceSenderType } from "@/lib/business";
import { calculateInvoiceTotals } from "@/lib/invoice";
import { isCollectibleInvoiceStatus } from "@/lib/invoiceStatus";
import { logInvoiceEvent } from "@/lib/invoiceActivity";
import { getOutstandingInvoiceAmount, getSettledPaymentAmount } from "@/lib/payments";
import { parseEmailRecipientList } from "@/lib/emailRecipients";
import {
  assertRateLimit,
  buildRateLimitIdentifier,
  createRateLimitErrorResponse,
  isRateLimitError,
} from "@/lib/rateLimit";

export const runtime = "nodejs";

async function loadBusinessReplyToEmail(businessId: string): Promise<string | null> {
  try {
    const rows = await prisma.$queryRaw<Array<{ replyToEmail: string | null }>>`
      SELECT "replyToEmail"
      FROM "Business"
      WHERE "uuid" = ${businessId}
      LIMIT 1
    `;
    return rows[0]?.replyToEmail ?? null;
  } catch (error) {
    console.warn("Unable to load reply-to email:", error);
    return null;
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getAuthenticatedUser(request);
    await assertRateLimit({
      request,
      route: "invoice-reminder-manual",
      limit: 8,
      windowMs: 10 * 60 * 1000,
      identifier: buildRateLimitIdentifier(request, user.id, id, "reminder"),
    });

    const business = await prisma.business.findFirst({
      where: { userId: user.id },
      select: { id: true },
    });

    if (!business) {
      return apiError("Invoice not found", 404);
    }

    const invoice = await prisma.invoice.findFirst({
      where: { id, businessId: business.id },
      include: {
        lineItems: {
          orderBy: { position: "asc" },
        },
        business: true,
        client: true,
        payments: {
          select: {
            amount: true,
            status: true,
          },
        },
      },
    });

    if (!invoice) {
      return apiError("Invoice not found", 404);
    }

    if (invoice.status === "paid") {
      return apiError("Paid invoices do not need reminders", 400);
    }

    if (!isCollectibleInvoiceStatus(invoice.status)) {
      return apiError("Only sent or overdue invoices can receive reminders", 400);
    }

    const clientEmail = invoice.client.email?.trim();
    if (!clientEmail) {
      return apiError("This client has no email address. Add an email to the client before sending reminders.", 400);
    }
    const ccRecipients = invoice.client.sendRemindersToCc
      ? parseEmailRecipientList(invoice.client.invoiceCcEmails).filter(
          (email) => email !== clientEmail.toLowerCase()
        )
      : [];

    let publicToken = invoice.publicToken;
    if (!publicToken) {
      const updatedInvoice = await prisma.invoice.update({
        where: { id: invoice.id },
        data: { publicToken: crypto.randomUUID() },
        select: { publicToken: true },
      });
      publicToken = updatedInvoice.publicToken;
    }

    if (!publicToken) {
      return apiError("Unable to generate invoice link", 500);
    }

    const senderPreferences = {
      ownerName: invoice.business.ownerName ?? null,
      invoiceSenderType: normalizeInvoiceSenderType(invoice.business.invoiceSenderType ?? "company"),
    };
    const invoiceLink = buildPublicInvoiceLink(publicToken, request.url);
    const recipientName =
      invoice.client.contactName || invoice.client.companyName || invoice.client.email;
    const computedTotals = calculateInvoiceTotals(invoice.lineItems, invoice);
    const invoiceTotalAmount = computedTotals.totalAmount > 0 ? computedTotals.totalAmount : invoice.totalAmount;
    const paidAmount = getSettledPaymentAmount(invoice.payments);
    const amountDue = getOutstandingInvoiceAmount({
      status: invoice.status,
      totalAmount: invoiceTotalAmount,
      payments: invoice.payments,
    });
    if (amountDue <= 0.005) {
      return apiError("This invoice has no remaining amount due", 400);
    }
    const emailBusinessName = getInvoiceSenderName({
      ...invoice.business,
      ...senderPreferences,
    });
    const replyToEmail = await loadBusinessReplyToEmail(invoice.businessId);

    await sendManualInvoiceReminderEmail({
      to: clientEmail,
      cc: ccRecipients,
      businessName: emailBusinessName,
      recipientName,
      invoiceNumber: invoice.invoiceNumber,
      totalAmount: amountDue,
      originalTotalAmount: invoiceTotalAmount,
      paidAmount,
      currency: invoice.currency,
      invoiceLink,
      dueDate: invoice.dueDate,
      replyToEmail,
      bankTransferDetails: {
        accountHolder: emailBusinessName,
        bankName: invoice.business.bankName,
        iban: invoice.business.iban,
        bic: invoice.business.bic,
        reference: invoice.reference || invoice.invoiceNumber,
      },
    });

    await logInvoiceEvent({
      invoiceId: invoice.id,
      type: "reminder_sent",
      actor: user.email ?? "User",
      details: ccRecipients.length > 0
        ? `Reminder emailed to ${clientEmail}; cc ${ccRecipients.join(", ")}`
        : `Reminder emailed to ${clientEmail}`,
    });

    return NextResponse.json({ message: "Reminder sent" });
  } catch (error) {
    if (isRateLimitError(error)) {
      return createRateLimitErrorResponse(error);
    }

    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    if (isEmailConfigurationError(error)) {
      return apiError("Email provider not configured. Set RESEND_API_KEY.", 500);
    }

    if (isEmailDeliveryError(error)) {
      return apiError(error.message, 502);
    }

    console.error("Error sending invoice reminder:", error);
    return apiError("Server error", 500);
  }
}
