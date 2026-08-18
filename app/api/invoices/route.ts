import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import prisma from "@/lib/prisma";
import crypto from "crypto";
import { InvoiceStatus } from "@prisma/client";
import { getAuthenticatedUser, isAuthenticationError } from "@/lib/auth";
import { markOverdueInvoicesForBusiness } from "@/lib/invoiceStatus";
import { logInvoiceEvent } from "@/lib/invoiceActivity";
import { assertBusinessCanIssueInvoice, isBillingLimitError } from "@/lib/billing";
import {
  calculateInvoiceTotals,
  calculateLineNetAmount,
  deriveOfficialInvoicePrefix,
  formatDraftInvoiceNumber,
  formatSequentialInvoiceNumber,
  isSupportedInvoiceCurrency,
  isDraftInvoiceNumber,
  normalizeDiscountType,
  normalizeDiscountValue,
  normalizeInvoiceCurrency,
} from "@/lib/invoice";
import { getInvoiceVatConfigurationError } from "@/lib/vat";
import { getOutstandingInvoiceAmount, getSettledPaymentAmount } from "@/lib/payments";
import { convertWithRate, getChfAccountingConversion, getCurrencyConversion } from "@/lib/exchangeRates";

type LineItemInput = {
  description: unknown;
  quantity: unknown;
  unitPrice: unknown;
  taxRate: unknown;
  discountType?: unknown;
  discountValue?: unknown;
};

type CreateInvoiceBody = {
  clientId: unknown;
  issueDate: unknown;
  dueDate: unknown;
  subject?: unknown;
  reference?: unknown;
  status?: unknown;
  currency?: unknown;
  notes?: unknown;
  paymentNote?: unknown;
  discountType?: unknown;
  discountValue?: unknown;
  saveMessageAsClientDefault?: unknown;
  lineItems?: unknown;
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asBoolean(value: unknown): boolean {
  return value === true;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeStatus(value: unknown): InvoiceStatus {
  if (typeof value !== "string") return InvoiceStatus.draft;
  if (value === InvoiceStatus.issued) return InvoiceStatus.issued;
  return InvoiceStatus.draft;
}

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);

    const business = await prisma.business.findFirst({
      where: { userId: user.id },
      select: { id: true },
    });

    if (!business) {
      return apiError("Business not found", 404);
    }

    await markOverdueInvoicesForBusiness(business.id);

    const invoices = await prisma.invoice.findMany({
      where: { businessId: business.id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        issuedAt: true,
        issueDate: true,
        dueDate: true,
        currency: true,
        subject: true,
        reference: true,
        subtotal: true,
        taxAmount: true,
        totalAmount: true,
        discountType: true,
        discountValue: true,
        notes: true,
        paymentNote: true,
        cancellationReason: true,
        cancelledAt: true,
        publicToken: true,
        scheduledSendAt: true,
        scheduledSendFailure: true,
        createdAt: true,
        updatedAt: true,
        client: {
          select: {
            companyName: true,
            contactName: true,
            email: true,
          },
        },
        payments: {
          select: {
            amount: true,
            status: true,
          },
        },
      },
    });

    return NextResponse.json(
      invoices.map(({ payments, ...invoice }) => ({
        ...invoice,
        paidAmount: getSettledPaymentAmount(payments),
        amountDue: getOutstandingInvoiceAmount({
          status: invoice.status,
          totalAmount: invoice.totalAmount,
          payments,
        }),
      }))
    );
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error loading invoices:", error);
    return apiError("Server error", 500);
  }
}

export async function POST(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
    const body = (await request.json()) as CreateInvoiceBody;
    const clientId = asString(body.clientId);
    const issueDate = asDate(body.issueDate);
    const dueDate = asDate(body.dueDate);
    const subject = asString(body.subject);
    const reference = asString(body.reference);
    const paymentNote = asString(body.paymentNote);
    const notes = asString(body.notes);
    const discountType = normalizeDiscountType(asString(body.discountType));
    const discountValue = normalizeDiscountValue(asNumber(body.discountValue));
    const saveMessageAsClientDefault = asBoolean(body.saveMessageAsClientDefault);

    if (!clientId || !issueDate || !dueDate) {
      return apiError("Missing required fields", 400);
    }

    if (dueDate < issueDate) {
      return apiError("dueDate must be on or after issueDate", 400);
    }

    if (!Array.isArray(body.lineItems) || body.lineItems.length === 0) {
      return apiError("Invoice must contain at least one line item", 400);
    }

    const parsedLineItems = body.lineItems
      .map((rawItem) => {
        const item = rawItem as LineItemInput;
        const description = asString(item.description);
        const quantity = asNumber(item.quantity);
        const unitPrice = asNumber(item.unitPrice);
        const taxRateRaw = asNumber(item.taxRate);
        const taxRate = taxRateRaw === null ? 0 : taxRateRaw;
        const lineDiscountType = normalizeDiscountType(asString(item.discountType));
        const lineDiscountValue = normalizeDiscountValue(asNumber(item.discountValue));

        if (!description || quantity === null || unitPrice === null) {
          return null;
        }

        if (
          quantity <= 0 ||
          unitPrice < 0 ||
          taxRate < 0 ||
          (lineDiscountType === "percentage" && lineDiscountValue > 100)
        ) {
          return null;
        }

        const lineSubtotal = quantity * unitPrice;
        const lineNetAmount = calculateLineNetAmount({
          quantity,
          unitPrice,
          taxRate,
          discountType: lineDiscountType,
          discountValue: lineDiscountValue,
        });
        return {
          description,
          quantity,
          unitPrice,
          taxRate,
          discountType: lineDiscountType,
          discountValue: lineDiscountValue,
          total: lineNetAmount,
          lineSubtotal,
          taxValue: (lineSubtotal * taxRate) / 100,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    if (parsedLineItems.length !== body.lineItems.length) {
      return apiError("Invalid lineItems payload", 400);
    }

    const business = await prisma.business.findFirst({
      where: { userId: user.id },
      select: {
        id: true,
        currency: true,
        vatRegistered: true,
        vatNumber: true,
      },
    });

    if (!business) {
      return apiError("Business not found", 404);
    }

    const vatConfigurationError = getInvoiceVatConfigurationError(parsedLineItems, business);
    if (vatConfigurationError) {
      return apiError(vatConfigurationError, 400);
    }

    const client = await prisma.client.findFirst({
      where: {
        id: clientId,
        businessId: business.id,
      },
      select: {
        id: true,
        companyName: true,
        contactName: true,
        email: true,
        preferredInvoiceCurrency: true,
      },
    });

    if (!client) {
      return apiError("Client not found for this business", 404);
    }

    if (discountType === "percentage" && discountValue > 100) {
      return apiError("discountValue cannot be greater than 100 for percentage discounts", 400);
    }

    const requestedCurrency = asString(body.currency);
    if (requestedCurrency && !isSupportedInvoiceCurrency(requestedCurrency.toUpperCase())) {
      return apiError("currency must be CHF or EUR", 400);
    }

    const sourceCurrency = normalizeInvoiceCurrency(business.currency, "CHF");
    const selectedCurrency = normalizeInvoiceCurrency(
      requestedCurrency ? requestedCurrency.toUpperCase() : client.preferredInvoiceCurrency || sourceCurrency,
      "CHF"
    );
    const invoiceCurrencyConversion = await getCurrencyConversion(sourceCurrency, selectedCurrency);
    const accountingConversion = await getChfAccountingConversion(selectedCurrency);
    const sourceAccountingConversion = await getChfAccountingConversion(sourceCurrency);

    if (!invoiceCurrencyConversion || !accountingConversion || !sourceAccountingConversion) {
      return apiError("Could not load the exchange rate for this invoice currency. Please try again.", 503);
    }

    const invoiceLineItems = parsedLineItems.map((item) => {
      const unitPrice = convertWithRate(item.unitPrice, invoiceCurrencyConversion.rate);
      const lineDiscountValue =
        item.discountType === "fixed"
          ? convertWithRate(item.discountValue, invoiceCurrencyConversion.rate)
          : item.discountValue;
      const total = calculateLineNetAmount({
        quantity: item.quantity,
        unitPrice,
        taxRate: item.taxRate,
        discountType: item.discountType,
        discountValue: lineDiscountValue,
      });

      return {
        ...item,
        unitPrice,
        discountValue: lineDiscountValue,
        total,
      };
    });
    const invoiceDiscountValue =
      discountType === "fixed" ? convertWithRate(discountValue, invoiceCurrencyConversion.rate) : discountValue;
    const sourceTotals = calculateInvoiceTotals(parsedLineItems, { discountType, discountValue });
    const invoiceTotals = calculateInvoiceTotals(invoiceLineItems, {
      discountType,
      discountValue: invoiceDiscountValue,
    });

    const normalizedStatus = normalizeStatus(body.status);
    if (
      typeof body.status === "string" &&
      body.status !== InvoiceStatus.draft &&
      body.status !== InvoiceStatus.issued
    ) {
      return apiError("Invoices can only be created as a draft or created invoice.", 400);
    }

    if (normalizedStatus !== InvoiceStatus.draft) {
      await assertBusinessCanIssueInvoice(business.id);
    }

    const invoice = await prisma.invoice.create({
      data: {
        businessId: business.id,
        clientId,
        invoiceNumber: formatDraftInvoiceNumber(issueDate, crypto.randomUUID().slice(0, 6)),
        issuedAt: normalizedStatus === InvoiceStatus.draft ? null : new Date(),
        issueDate,
        dueDate,
        subject,
        reference,
        subtotal: invoiceTotals.subtotal,
        taxAmount: invoiceTotals.taxAmount,
        totalAmount: invoiceTotals.totalAmount,
        accountingCurrency: "CHF",
        accountingExchangeRate: accountingConversion.rate,
        accountingSubtotal: convertWithRate(sourceTotals.subtotal, sourceAccountingConversion.rate),
        accountingTaxAmount: convertWithRate(sourceTotals.taxAmount, sourceAccountingConversion.rate),
        accountingTotalAmount: convertWithRate(sourceTotals.totalAmount, sourceAccountingConversion.rate),
        discountType,
        discountValue: invoiceDiscountValue,
        status: normalizedStatus,
        currency: selectedCurrency,
        notes,
        paymentNote,
        publicToken: crypto.randomUUID(),
        lineItems: {
          create: invoiceLineItems.map((item, index) => ({
            position: index,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            taxRate: item.taxRate,
            discountType: item.discountType,
            discountValue: item.discountValue,
            total: item.total,
          })),
        },
      },
      include: {
        lineItems: {
          orderBy: { position: "asc" },
        },
      },
    });

    if (normalizedStatus !== InvoiceStatus.draft && isDraftInvoiceNumber(invoice.invoiceNumber)) {
      const updatedBusiness = await prisma.business.update({
        where: { id: business.id },
        data: { invoiceCounter: { increment: 1 } },
        select: { invoiceCounter: true },
      });
      const officialInvoiceNumber = formatSequentialInvoiceNumber(
        deriveOfficialInvoicePrefix(client.companyName, client.contactName, client.email),
        issueDate,
        updatedBusiness.invoiceCounter
      );
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { invoiceNumber: officialInvoiceNumber },
      });
      invoice.invoiceNumber = officialInvoiceNumber;
    }

    if (saveMessageAsClientDefault) {
      await prisma.client.update({
        where: { id: client.id },
        data: { defaultInvoiceMessage: notes },
      });
    }

    await logInvoiceEvent({
      invoiceId: invoice.id,
      type: normalizedStatus === InvoiceStatus.draft ? "created" : "issued",
      actor: user.email ?? "User",
      details:
        normalizedStatus === InvoiceStatus.draft
          ? "Draft invoice created"
          : `Invoice ${invoice.invoiceNumber} created`,
    });

    return NextResponse.json(invoice, { status: 201 });
  } catch (error) {
    if (isBillingLimitError(error)) {
      return apiError(error.message, error.status, {
        code: "payment_required",
        details: error.details,
      });
    }

    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error creating invoice:", error);
    return apiError("Server error", 500);
  }
}
