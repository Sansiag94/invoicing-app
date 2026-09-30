import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import prisma from "@/lib/prisma";
import { getAuthenticatedUser, isAuthenticationError } from "@/lib/auth";
import { withStructuredAddress } from "@/lib/address";
import { isSupportedCountry } from "@/lib/countries";
import {
  getInvalidEmailRecipients,
  MAX_ADDITIONAL_INVOICE_RECIPIENTS,
  normalizeAdditionalInvoiceRecipients,
  serializeEmailRecipientList,
} from "@/lib/emailRecipients";
import { isSupportedInvoiceCurrency, normalizeInvoiceCurrency } from "@/lib/invoice";
import { isSupportedInvoiceLanguage, normalizeInvoiceLanguage } from "@/lib/invoiceLanguage";
import { toUnbilledWorkItemRecord } from "@/lib/unbilledWork";
import { isValidEmail } from "@/lib/validation";

type UpdateClientBody = {
  companyName?: unknown;
  contactName?: unknown;
  email?: unknown;
  phone?: unknown;
  address?: unknown;
  street?: unknown;
  postalCode?: unknown;
  city?: unknown;
  country?: unknown;
  language?: unknown;
  vatNumber?: unknown;
  defaultInvoiceMessage?: unknown;
  preferredInvoiceCurrency?: unknown;
  invoiceCcEmails?: unknown;
  sendRemindersToCc?: unknown;
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

async function getOwnedClientId(request: Request, id: string): Promise<string | null> {
  const user = await getAuthenticatedUser(request);

  const business = await prisma.business.findFirst({
    where: { userId: user.id },
    select: { id: true },
  });

  if (!business) {
    return null;
  }

  const client = await prisma.client.findFirst({
    where: { id, businessId: business.id },
    select: { id: true },
  });

  return client?.id ?? null;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getAuthenticatedUser(request);

    const business = await prisma.business.findFirst({
      where: { userId: user.id },
      select: { id: true },
    });

    if (!business) {
      return apiError("Client not found", 404);
    }

    const client = await prisma.client.findFirst({
      where: { id, businessId: business.id },
      include: {
        invoices: {
          orderBy: { createdAt: "desc" },
        },
        unbilledWorkItems: {
          orderBy: [{ status: "asc" }, { serviceDate: "desc" }, { createdAt: "desc" }],
          include: {
            invoice: {
              select: {
                id: true,
                invoiceNumber: true,
                status: true,
              },
            },
          },
        },
      },
    });

    if (!client) {
      return apiError("Client not found", 404);
    }

    return NextResponse.json({
      ...client,
      unbilledWorkItems: client.unbilledWorkItems.map(toUnbilledWorkItemRecord),
    });
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error loading client:", error);
    return apiError("Server error", 500);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const clientId = await getOwnedClientId(request, id);

    if (!clientId) {
      return apiError("Client not found", 404);
    }

    const body = (await request.json()) as UpdateClientBody;
    const companyName = asString(body.companyName);
    const contactName = asString(body.contactName);
    const email = asString(body.email);
    const phone = asString(body.phone);
    const country = asString(body.country);
    const language = asString(body.language);
    const vatNumber = asString(body.vatNumber);
    const defaultInvoiceMessage = asString(body.defaultInvoiceMessage);
    const preferredInvoiceCurrencyCandidate = asString(body.preferredInvoiceCurrency);
    const invoiceCcEmailsInput = asString(body.invoiceCcEmails);
    const invalidInvoiceCcEmails = getInvalidEmailRecipients(invoiceCcEmailsInput);
    const structuredAddress = withStructuredAddress({
      address: asString(body.address),
      street: asString(body.street),
      postalCode: asString(body.postalCode),
      city: asString(body.city),
    });

    if (!structuredAddress.address || !structuredAddress.street || !structuredAddress.postalCode || !structuredAddress.city || !country) {
      return apiError("Missing required fields", 400);
    }

    if (!isSupportedCountry(country)) {
      return apiError("Invalid country", 400);
    }

    if (email && !isValidEmail(email)) {
      return apiError("Invalid email address", 400);
    }

    if (invalidInvoiceCcEmails.length > 0) {
      return apiError(`Invalid additional invoice recipient: ${invalidInvoiceCcEmails[0]}`, 400);
    }

    const invoiceCcRecipients = normalizeAdditionalInvoiceRecipients(invoiceCcEmailsInput, [email]);
    if (invoiceCcRecipients.length > MAX_ADDITIONAL_INVOICE_RECIPIENTS) {
      return apiError(
        `Add up to ${MAX_ADDITIONAL_INVOICE_RECIPIENTS} additional invoice recipients.`,
        400
      );
    }

    if (language && !isSupportedInvoiceLanguage(language)) {
      return apiError("Invalid invoice language", 400);
    }

    if (
      preferredInvoiceCurrencyCandidate &&
      !isSupportedInvoiceCurrency(preferredInvoiceCurrencyCandidate.toUpperCase())
    ) {
      return apiError("Invalid preferred invoice currency", 400);
    }

    if (!companyName && !contactName) {
      return apiError("Client must have a company name or contact name", 400);
    }

    const updatedClient = await prisma.client.update({
      where: { id: clientId },
      data: {
        companyName,
        contactName,
        email,
        phone,
        address: structuredAddress.address,
        street: structuredAddress.street,
        postalCode: structuredAddress.postalCode,
        city: structuredAddress.city,
        country,
        language: normalizeInvoiceLanguage(language),
        vatNumber,
        defaultInvoiceMessage,
        preferredInvoiceCurrency: normalizeInvoiceCurrency(preferredInvoiceCurrencyCandidate?.toUpperCase(), "CHF"),
        invoiceCcEmails: serializeEmailRecipientList(invoiceCcRecipients),
        sendRemindersToCc: invoiceCcRecipients.length > 0 && body.sendRemindersToCc === true,
      },
      include: {
        invoices: {
          orderBy: { createdAt: "desc" },
        },
        unbilledWorkItems: {
          orderBy: [{ status: "asc" }, { serviceDate: "desc" }, { createdAt: "desc" }],
          include: {
            invoice: {
              select: {
                id: true,
                invoiceNumber: true,
                status: true,
              },
            },
          },
        },
      },
    });

    return NextResponse.json({
      ...updatedClient,
      unbilledWorkItems: updatedClient.unbilledWorkItems.map(toUnbilledWorkItemRecord),
    });
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error updating client:", error);
    return apiError("Server error", 500);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const clientId = await getOwnedClientId(request, id);

    if (!clientId) {
      return apiError("Client not found", 404);
    }

    await prisma.client.delete({ where: { id: clientId } });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error deleting client:", error);
    return apiError("Server error", 500);
  }
}
