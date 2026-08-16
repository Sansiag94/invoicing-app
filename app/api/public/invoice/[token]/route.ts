import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import prisma from "@/lib/prisma";
import { calculateInvoiceTotals, normalizeInvoiceCurrency } from "@/lib/invoice";
import { generateSwissQRCodeRects, generateSwissQRPayload, getSwissQRBillMetadata } from "@/lib/qrbill";
import { getBusinessSenderPreferences, getInvoiceSenderName } from "@/lib/business";
import { isSwissCountry } from "@/lib/countries";
import { getApproximateCurrencyConversions } from "@/lib/exchangeRates";
import { buildSepaPaymentPayload } from "@/lib/sepaQr";
import { hasRecentInvoiceEvent, logInvoiceEvent } from "@/lib/invoiceActivity";
import { getOutstandingInvoiceAmount, getSettledPaymentAmount } from "@/lib/payments";
import {
  isStripeCardPaymentAvailable,
  loadResolvedBusinessStripeStatus,
} from "@/lib/stripeConnect";
import {
  assertRateLimit,
  buildRateLimitIdentifier,
  createRateLimitErrorResponse,
  isRateLimitError,
} from "@/lib/rateLimit";

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;

    if (!token?.trim()) {
      return apiError("Token is required", 400);
    }

    await assertRateLimit({
      request,
      route: "public-invoice-view",
      limit: 120,
      windowMs: 10 * 60 * 1000,
      identifier: buildRateLimitIdentifier(request, token, "view"),
    });

    const invoice = await prisma.invoice.findFirst({
      where: { publicToken: token },
      include: {
        client: {
          select: {
            companyName: true,
            contactName: true,
            email: true,
            phone: true,
            address: true,
            street: true,
            postalCode: true,
            city: true,
            country: true,
            language: true,
            vatNumber: true,
          },
        },
        lineItems: {
          orderBy: { position: "asc" },
        },
        payments: {
          select: {
            amount: true,
            status: true,
          },
        },
        business: {
          select: {
            id: true,
            name: true,
            logoUrl: true,
            address: true,
            street: true,
            postalCode: true,
            city: true,
            phone: true,
            email: true,
            website: true,
            bankName: true,
            bic: true,
            country: true,
            vatRegistered: true,
            vatNumber: true,
            currency: true,
            iban: true,
            ownerName: true,
            invoiceSenderType: true,
            eurPaymentAccountHolder: true,
            eurPaymentIban: true,
            eurPaymentBic: true,
            revolutLink: true,
            revolutTag: true,
            user: {
              select: {
                email: true,
              },
            },
          },
        },
      },
    });

    if (!invoice) {
      return apiError("Invoice not found", 404);
    }

    const alreadyLoggedRecently = await hasRecentInvoiceEvent({
      invoiceId: invoice.id,
      type: "viewed",
      sinceMinutes: 60,
    });
    if (!alreadyLoggedRecently) {
      await logInvoiceEvent({
        invoiceId: invoice.id,
        type: "viewed",
        actor: "Public link",
        details: "Invoice viewed online",
      });
    }

    const { payments: invoicePayments, ...invoiceCore } = invoice;
    const computedTotals = calculateInvoiceTotals(invoice.lineItems, invoice);
    const paidAmount = getSettledPaymentAmount(invoicePayments);
    const amountDue = getOutstandingInvoiceAmount({
      status: invoice.status,
      totalAmount: computedTotals.totalAmount,
      payments: invoicePayments,
    });

    const senderPreferences = getBusinessSenderPreferences(invoice.business);

    const { user: businessUser, ...businessCore } = invoice.business;
    const businessWithSender = {
      ...businessCore,
      email: businessCore.email ?? businessUser?.email ?? null,
      ...senderPreferences,
    };

    const senderName = getInvoiceSenderName(businessWithSender);
    const stripeStatus = await loadResolvedBusinessStripeStatus(invoice.business.id);
    const invoiceForQR = {
      ...invoiceCore,
      totalAmount: amountDue,
    };
    const businessForQR = {
      ...businessWithSender,
      name: senderName,
    };

    let qrBill: {
      payload: string;
      account: string;
      referenceType: "NON" | "QRR" | "SCOR";
      reference: string | null;
      additionalInformation: string;
      qrRects: Array<{ x: number; y: number; width: number; height: number; fill: string }>;
    } | null = null;

    if (
      invoice.currency === "CHF" &&
      invoice.business.iban?.trim() &&
      isSwissCountry(invoice.client.country)
    ) {
      try {
        const metadata = getSwissQRBillMetadata(invoiceForQR, businessForQR);
        qrBill = {
          payload: generateSwissQRPayload(invoiceForQR, businessForQR, invoice.client),
          account: metadata.account,
          referenceType: metadata.referenceType,
          reference: metadata.reference,
          additionalInformation: metadata.additionalInformation,
          qrRects: generateSwissQRCodeRects(invoiceForQR, businessForQR, invoice.client),
        };
      } catch (error) {
        console.error("Error generating Swiss QR-bill payload:", error);
      }
    }

    const sepaPayment =
      invoice.currency === "EUR"
        ? buildSepaPaymentPayload({
            accountHolder: invoice.business.eurPaymentAccountHolder || senderName,
            iban: invoice.business.eurPaymentIban,
            bic: invoice.business.eurPaymentBic,
            amount: amountDue,
            reference: invoice.reference || invoice.invoiceNumber,
            message: `Invoice ${invoice.invoiceNumber}`,
          })
        : null;

    const approximateConversions = isSwissCountry(invoice.client.country) || invoice.currency !== "CHF"
      ? []
      : await getApproximateCurrencyConversions(amountDue, normalizeInvoiceCurrency(invoice.currency, "CHF"));

    return NextResponse.json({
      ...invoiceCore,
      business: businessWithSender,
      subtotal: computedTotals.subtotal,
      taxAmount: computedTotals.taxAmount,
      totalAmount: computedTotals.totalAmount,
      currency: normalizeInvoiceCurrency(invoice.currency, "CHF"),
      accountingCurrency: invoice.accountingCurrency,
      accountingExchangeRate: invoice.accountingExchangeRate,
      accountingTotalAmount: invoice.accountingTotalAmount,
      paidAmount,
      amountDue,
      approximateConversions,
      cardPaymentAvailable:
        amountDue > 0.005 &&
        invoice.status !== "paid" &&
        invoice.status !== "cancelled" &&
        isStripeCardPaymentAvailable(stripeStatus),
      qrBill,
      sepaPayment,
    });
  } catch (error) {
    if (isRateLimitError(error)) {
      return createRateLimitErrorResponse(error);
    }

    console.error("Error loading public invoice:", error);
    return apiError("Server error", 500);
  }
}
