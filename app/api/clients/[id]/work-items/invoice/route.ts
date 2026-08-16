import { NextResponse } from "next/server";
import crypto from "crypto";
import { InvoiceStatus } from "@prisma/client";
import { apiError } from "@/lib/api-response";
import { getAuthenticatedUser, isAuthenticationError } from "@/lib/auth";
import { getInvoiceSenderName } from "@/lib/business";
import { getDefaultDueDate, getTodayDateInputValue } from "@/lib/invoiceDates";
import { buildDefaultInvoiceMessage, buildDefaultInvoicePaymentNote, buildWorkItemInvoiceSubject } from "@/lib/invoiceLanguage";
import {
  calculateInvoiceTotals,
  calculateLineNetAmount,
  formatDraftInvoiceNumber,
  normalizeInvoiceCurrency,
} from "@/lib/invoice";
import { logInvoiceEvent } from "@/lib/invoiceActivity";
import prisma from "@/lib/prisma";
import { getInvoiceVatConfigurationError } from "@/lib/vat";
import { convertWithRate, getChfAccountingConversion, getCurrencyConversion } from "@/lib/exchangeRates";

type CreateDraftFromWorkItemsBody = {
  itemIds?: unknown;
  issueDate?: unknown;
  dueDate?: unknown;
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getClientFirstName(client: { contactName: string | null; companyName: string | null; email: string | null }): string {
  const rawName = client.contactName || client.companyName || client.email;
  return rawName?.split(/\s+/)[0] || "there";
}

function buildInvoiceNotesFromSettings(
  client: {
    language: string;
    contactName: string | null;
    companyName: string | null;
    email: string | null;
    defaultInvoiceMessage?: string | null;
  },
  senderName: string,
  template?: string | null
): string {
  const trimmedTemplate = client.defaultInvoiceMessage?.trim() || template?.trim();
  if (!trimmedTemplate) {
    return buildDefaultInvoiceMessage(
      client.language as "en" | "de" | "es" | "fr" | "it",
      getClientFirstName(client),
      senderName
    );
  }

  const clientFirstName = getClientFirstName(client);
  const senderFirstName = senderName.split(/\s+/).find(Boolean) || senderName;

  return trimmedTemplate
    .replaceAll("{client_first_name}", clientFirstName)
    .replaceAll("client_first_name", clientFirstName)
    .replaceAll("{sender_first_name}", senderFirstName)
    .replaceAll("sender_first_name", senderFirstName)
    .replaceAll("{sender_name}", senderName)
    .replaceAll("sender_name", senderName);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getAuthenticatedUser(request);
    const body = (await request.json()) as CreateDraftFromWorkItemsBody;
    const itemIds = Array.isArray(body.itemIds)
      ? body.itemIds.filter((itemId): itemId is string => typeof itemId === "string" && itemId.trim().length > 0)
      : [];

    if (itemIds.length === 0) {
      return apiError("Select at least one work item", 400);
    }

    const business = await prisma.business.findFirst({
      where: { userId: user.id },
      select: {
        id: true,
        name: true,
        ownerName: true,
        invoiceSenderType: true,
        currency: true,
        vatRegistered: true,
        vatNumber: true,
        defaultPaymentTermDays: true,
        defaultInvoiceMessage: true,
        acceptsTwintPayments: true,
        twintPhoneNumber: true,
      },
    });

    if (!business) {
      return apiError("Business not found", 404);
    }

    const client = await prisma.client.findFirst({
      where: { id, businessId: business.id },
      select: {
        id: true,
        companyName: true,
        contactName: true,
        email: true,
        language: true,
        defaultInvoiceMessage: true,
        preferredInvoiceCurrency: true,
      },
    });

    if (!client) {
      return apiError("Client not found", 404);
    }

    const workItems = await prisma.unbilledWorkItem.findMany({
      where: {
        id: { in: itemIds },
        clientId: client.id,
        businessId: business.id,
        status: "unbilled",
      },
      orderBy: [{ serviceDate: "asc" }, { createdAt: "asc" }],
    });

    if (workItems.length !== itemIds.length) {
      return apiError("Some selected work items are no longer unbilled", 409);
    }

    const issueDateValue = asString(body.issueDate) ?? getTodayDateInputValue();
    const dueDateValue = asString(body.dueDate) ?? getDefaultDueDate(issueDateValue, business.defaultPaymentTermDays);
    const issueDate = asDate(issueDateValue);
    const dueDate = asDate(dueDateValue);

    if (!issueDate || !dueDate) {
      return apiError("Invalid invoice dates", 400);
    }

    if (dueDate < issueDate) {
      return apiError("dueDate must be on or after issueDate", 400);
    }

    const lineItems = workItems.map((item) => {
      const lineSubtotal = item.quantity * item.unitPrice;
      const taxRate = business.vatRegistered ? item.taxRate : 0;

      return {
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        taxRate,
        total: lineSubtotal,
        lineSubtotal,
        taxValue: (lineSubtotal * taxRate) / 100,
      };
    });

    const vatConfigurationError = getInvoiceVatConfigurationError(lineItems, business);
    if (vatConfigurationError) {
      return apiError(vatConfigurationError, 400);
    }

    const sourceCurrency = normalizeInvoiceCurrency(business.currency, "CHF");
    const invoiceCurrency = normalizeInvoiceCurrency(client.preferredInvoiceCurrency || sourceCurrency, "CHF");
    const invoiceCurrencyConversion = await getCurrencyConversion(sourceCurrency, invoiceCurrency);
    const accountingConversion = await getChfAccountingConversion(invoiceCurrency);
    const sourceAccountingConversion = await getChfAccountingConversion(sourceCurrency);
    if (!invoiceCurrencyConversion || !accountingConversion || !sourceAccountingConversion) {
      return apiError("Could not load the exchange rate for this invoice currency. Please try again.", 503);
    }
    const invoiceLineItems = lineItems.map((item) => {
      const unitPrice = convertWithRate(item.unitPrice, invoiceCurrencyConversion.rate);

      return {
        ...item,
        unitPrice,
        total: calculateLineNetAmount({
          quantity: item.quantity,
          unitPrice,
          taxRate: item.taxRate,
        }),
      };
    });
    const sourceTotals = calculateInvoiceTotals(lineItems);
    const invoiceTotals = calculateInvoiceTotals(invoiceLineItems);

    const senderName = getInvoiceSenderName(business);
    const notes = buildInvoiceNotesFromSettings(client, senderName, business.defaultInvoiceMessage);
    const paymentNote =
      invoiceCurrency === "CHF" && business.acceptsTwintPayments && business.twintPhoneNumber?.trim()
        ? buildDefaultInvoicePaymentNote(
            client.language as "en" | "de" | "es" | "fr" | "it",
            business.twintPhoneNumber.trim()
          )
        : null;

    const invoice = await prisma.$transaction(async (tx) => {
      const createdInvoice = await tx.invoice.create({
        data: {
          businessId: business.id,
          clientId: client.id,
          invoiceNumber: formatDraftInvoiceNumber(issueDate, crypto.randomUUID().slice(0, 6)),
          issuedAt: null,
          issueDate,
          dueDate,
          subject: buildWorkItemInvoiceSubject(workItems.map((item) => item.serviceDate), client.language),
          subtotal: invoiceTotals.subtotal,
          taxAmount: invoiceTotals.taxAmount,
          totalAmount: invoiceTotals.totalAmount,
          accountingCurrency: "CHF",
          accountingExchangeRate: accountingConversion.rate,
          accountingSubtotal: convertWithRate(sourceTotals.subtotal, sourceAccountingConversion.rate),
          accountingTaxAmount: convertWithRate(sourceTotals.taxAmount, sourceAccountingConversion.rate),
          accountingTotalAmount: convertWithRate(sourceTotals.totalAmount, sourceAccountingConversion.rate),
          status: InvoiceStatus.draft,
          currency: invoiceCurrency,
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
              total: item.total,
            })),
          },
        },
      });

      await tx.unbilledWorkItem.updateMany({
        where: {
          id: { in: workItems.map((item) => item.id) },
          status: "unbilled",
        },
        data: {
          status: "added_to_draft",
          invoiceId: createdInvoice.id,
        },
      });

      return createdInvoice;
    });

    await logInvoiceEvent({
      invoiceId: invoice.id,
      type: "created",
      actor: user.email ?? "User",
      details: `Draft invoice created from ${workItems.length} unbilled work item${workItems.length === 1 ? "" : "s"}`,
    });

    return NextResponse.json(invoice, { status: 201 });
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error creating invoice from unbilled work:", error);
    return apiError("Server error", 500);
  }
}
