import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import prisma from "@/lib/prisma";
import { getAuthenticatedUser, isAuthenticationError } from "@/lib/auth";
import { markOverdueInvoicesForBusiness } from "@/lib/invoiceStatus";
import {
  calculateInvoiceTotals,
  calculateLineNetAmount,
  normalizeDiscountType,
  normalizeDiscountValue,
} from "@/lib/invoice";
import { listInvoiceEvents, logInvoiceEvent } from "@/lib/invoiceActivity";
import { convertWithRate, getChfAccountingConversion } from "@/lib/exchangeRates";
import { getInvoiceVatConfigurationError } from "@/lib/vat";

type UpdateLineItemInput = {
  id?: unknown;
  description?: unknown;
  quantity?: unknown;
  unitPrice?: unknown;
  taxRate?: unknown;
  discountType?: unknown;
  discountValue?: unknown;
};

type UpdateInvoiceBody = {
  issueDate?: unknown;
  dueDate?: unknown;
  subject?: unknown;
  reference?: unknown;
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
  if (!value) {
    return null;
  }

  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date;
}

function asNullableString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function getBusinessId(request: Request): Promise<string | null> {
  const user = await getAuthenticatedUser(request);
  const business = await prisma.business.findFirst({
    where: { userId: user.id },
    select: { id: true },
  });

  return business?.id ?? null;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const businessId = await getBusinessId(request);

    if (!businessId) {
      return apiError("Invoice not found", 404);
    }

    await markOverdueInvoicesForBusiness(businessId, id);

    const invoice = await prisma.invoice.findFirst({
      where: { id, businessId },
      include: {
        client: true,
        lineItems: {
          orderBy: { position: "asc" },
        },
        business: true,
        payments: {
          orderBy: { createdAt: "desc" },
        },
        attachments: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!invoice) {
      return apiError("Invoice not found", 404);
    }

    const computedTotals = calculateInvoiceTotals(invoice.lineItems, invoice);
    const events = await listInvoiceEvents(invoice.id);

    return NextResponse.json({
      ...invoice,
      subtotal: computedTotals.subtotal,
      taxAmount: computedTotals.taxAmount,
      totalAmount: computedTotals.totalAmount,
      events,
    });
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error loading invoice:", error);
    return apiError("Server error", 500);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const businessId = await getBusinessId(request);

    if (!businessId) {
      return apiError("Invoice not found", 404);
    }

    const existingInvoice = await prisma.invoice.findFirst({
      where: { id, businessId },
      select: {
        id: true,
        clientId: true,
        issueDate: true,
        dueDate: true,
        subject: true,
        reference: true,
        notes: true,
        paymentNote: true,
        discountType: true,
        discountValue: true,
        currency: true,
        lineItems: {
          select: { id: true },
        },
      },
    });

    if (!existingInvoice) {
      return apiError("Invoice not found", 404);
    }

    const body = (await request.json()) as UpdateInvoiceBody;
    const saveMessageAsClientDefault = asBoolean(body.saveMessageAsClientDefault);
    const issueDate =
      body.issueDate === undefined ? existingInvoice.issueDate : asDate(body.issueDate);
    const dueDate =
      body.dueDate === undefined ? existingInvoice.dueDate : asDate(body.dueDate);

    if (!issueDate || !dueDate) {
      return apiError("Invalid issueDate or dueDate", 400);
    }

    if (dueDate < issueDate) {
      return apiError("dueDate must be on or after issueDate", 400);
    }

    if (!Array.isArray(body.lineItems) || body.lineItems.length === 0) {
      return apiError("Invoice must contain at least one line item", 400);
    }

    const existingLineItemIds = new Set(existingInvoice.lineItems.map((item) => item.id));
    const usedLineItemIds = new Set<string>();

    const parsedLineItems = body.lineItems
      .map((rawItem) => {
        const item = rawItem as UpdateLineItemInput;
        const lineItemId = asString(item.id);

        if (lineItemId) {
          if (!existingLineItemIds.has(lineItemId) || usedLineItemIds.has(lineItemId)) {
            return null;
          }
          usedLineItemIds.add(lineItemId);
        }

        const description = asString(item.description);
        const quantity = asNumber(item.quantity);
        const unitPrice = asNumber(item.unitPrice);
        const taxRateRaw = asNumber(item.taxRate);
        const taxRate = taxRateRaw === null ? 0 : taxRateRaw;
        const discountType = normalizeDiscountType(asNullableString(item.discountType));
        const discountValue = normalizeDiscountValue(asNumber(item.discountValue));

        if (!description || quantity === null || unitPrice === null) {
          return null;
        }

        if (
          quantity <= 0 ||
          unitPrice < 0 ||
          taxRate < 0 ||
          (discountType === "percentage" && discountValue > 100)
        ) {
          return null;
        }

        const lineSubtotal = quantity * unitPrice;
        const lineTotal = calculateLineNetAmount({
          quantity,
          unitPrice,
          taxRate,
          discountType,
          discountValue,
        });
        return {
          id: lineItemId,
          description,
          quantity,
          unitPrice,
          taxRate,
          discountType,
          discountValue,
          total: lineTotal,
          lineSubtotal,
          lineTaxAmount: (lineSubtotal * taxRate) / 100,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    if (parsedLineItems.length !== body.lineItems.length) {
      return apiError("Invalid lineItems payload", 400);
    }

    const businessVatProfile = await prisma.business.findUnique({
      where: { id: businessId },
      select: {
        vatRegistered: true,
        vatNumber: true,
      },
    });
    const vatConfigurationError = getInvoiceVatConfigurationError(
      parsedLineItems,
      businessVatProfile ?? { vatRegistered: false, vatNumber: null }
    );
    if (vatConfigurationError) {
      return apiError(vatConfigurationError, 400);
    }

    const lineItemsWithPosition = parsedLineItems.map((item, index) => ({
      ...item,
      position: index,
    }));

    const subject =
      body.subject === undefined ? existingInvoice.subject : asNullableString(body.subject);
    const reference =
      body.reference === undefined ? existingInvoice.reference : asNullableString(body.reference);
    const notes =
      body.notes === undefined ? existingInvoice.notes : asNullableString(body.notes);
    const paymentNote =
      body.paymentNote === undefined ? existingInvoice.paymentNote : asNullableString(body.paymentNote);
    const discountType =
      body.discountType === undefined
        ? normalizeDiscountType(existingInvoice.discountType)
        : normalizeDiscountType(asNullableString(body.discountType));
    const discountValue =
      body.discountValue === undefined
        ? normalizeDiscountValue(existingInvoice.discountValue)
        : normalizeDiscountValue(asNumber(body.discountValue));

    if (discountType === "percentage" && discountValue > 100) {
      return apiError("discountValue cannot be greater than 100 for percentage discounts", 400);
    }

    const computedTotals = calculateInvoiceTotals(lineItemsWithPosition, { discountType, discountValue });
    const subtotal = computedTotals.subtotal;
    const taxAmount = computedTotals.taxAmount;
    const totalAmount = computedTotals.totalAmount;
    const accountingConversion = await getChfAccountingConversion(existingInvoice.currency);

    if (!accountingConversion) {
      return apiError("Could not load the CHF exchange rate for this invoice currency. Please try again.", 503);
    }

    const updatedInvoice = await prisma.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id: existingInvoice.id },
        data: {
          issueDate,
          dueDate,
          subject,
          reference,
          notes,
          paymentNote,
          discountType,
          discountValue,
          subtotal,
          taxAmount,
          totalAmount,
          accountingCurrency: "CHF",
          accountingExchangeRate: accountingConversion.rate,
          accountingSubtotal: convertWithRate(subtotal, accountingConversion.rate),
          accountingTaxAmount: convertWithRate(taxAmount, accountingConversion.rate),
          accountingTotalAmount: convertWithRate(totalAmount, accountingConversion.rate),
        },
      });

      const updatedItems = lineItemsWithPosition.filter((item) => item.id);
      const createdItems = lineItemsWithPosition.filter((item) => !item.id);
      const keptItemIds = updatedItems.map((item) => item.id as string);

      if (keptItemIds.length > 0) {
        await tx.lineItem.deleteMany({
          where: {
            invoiceId: existingInvoice.id,
            id: { notIn: keptItemIds },
          },
        });
      } else {
        await tx.lineItem.deleteMany({
          where: {
            invoiceId: existingInvoice.id,
          },
        });
      }

      for (const item of updatedItems) {
        await tx.lineItem.update({
          where: { id: item.id as string },
          data: {
            position: item.position,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            taxRate: item.taxRate,
            discountType: item.discountType,
            discountValue: item.discountValue,
            total: item.total,
          },
        });
      }

      if (createdItems.length > 0) {
        await tx.lineItem.createMany({
          data: createdItems.map((item) => ({
            invoiceId: existingInvoice.id,
            position: item.position,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            taxRate: item.taxRate,
            discountType: item.discountType,
            discountValue: item.discountValue,
            total: item.total,
          })),
        });
      }

      if (saveMessageAsClientDefault) {
        await tx.client.update({
          where: { id: existingInvoice.clientId },
          data: { defaultInvoiceMessage: notes },
        });
      }

      return tx.invoice.findFirst({
        where: { id: existingInvoice.id, businessId },
        include: {
          client: true,
          lineItems: {
            orderBy: { position: "asc" },
          },
          business: true,
          payments: {
            orderBy: { createdAt: "desc" },
          },
          attachments: {
            orderBy: { createdAt: "asc" },
          },
        },
      });
    });

    if (!updatedInvoice) {
      return apiError("Invoice not found", 404);
    }

    const updatedTotals = calculateInvoiceTotals(updatedInvoice.lineItems, updatedInvoice);
    await logInvoiceEvent({
      invoiceId: updatedInvoice.id,
      type: "edited",
      actor: (await getAuthenticatedUser(request)).email ?? "User",
      details: "Invoice content updated",
    });
    const events = await listInvoiceEvents(updatedInvoice.id);

    return NextResponse.json({
      ...updatedInvoice,
      subtotal: updatedTotals.subtotal,
      taxAmount: updatedTotals.taxAmount,
      totalAmount: updatedTotals.totalAmount,
      events,
    });
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error updating invoice:", error);
    return apiError("Server error", 500);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const businessId = await getBusinessId(request);

    if (!businessId) {
      return apiError("Invoice not found", 404);
    }

    const invoice = await prisma.invoice.findFirst({
      where: {
        id,
        businessId,
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!invoice) {
      return apiError("Invoice not found", 404);
    }

    if (invoice.status !== "draft") {
      return apiError("Only draft invoices can be deleted. Cancel a final invoice instead.", 400);
    }

    await prisma.invoice.delete({
      where: {
        id: invoice.id,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error deleting invoice:", error);
    return apiError("Server error", 500);
  }
}
