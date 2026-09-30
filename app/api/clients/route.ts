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
import { isValidEmail } from "@/lib/validation";

type CreateClientBody = {
  email: unknown;
  address: unknown;
  street?: unknown;
  postalCode?: unknown;
  city?: unknown;
  country: unknown;
  phone?: unknown;
  companyName?: unknown;
  contactName?: unknown;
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

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);

    const business = await prisma.business.findFirst({
      where: { userId: user.id },
      select: { id: true },
    });

    if (!business) {
      return NextResponse.json([]);
    }

    const clients = await prisma.client.findMany({
      where: { businessId: business.id },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json(clients);
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error loading clients:", error);
    return apiError("Server error", 500);
  }
}

export async function POST(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
    const body = (await request.json()) as CreateClientBody;
    const email = asString(body.email);
    const country = asString(body.country);
    const companyName = asString(body.companyName);
    const contactName = asString(body.contactName);
    const phone = asString(body.phone);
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

    const business = await prisma.business.findFirst({
      where: { userId: user.id },
      select: { id: true },
    });

    if (!business) {
      return apiError("Business not found", 404);
    }

    const client = await prisma.client.create({
      data: {
        businessId: business.id,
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
    });

    return NextResponse.json(client);
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error creating client:", error);
    return apiError("Server error", 500);
  }
}
