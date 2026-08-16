"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, CreditCard, ExternalLink, FileText, LifeBuoy, RefreshCw, Save, Trash2, Upload } from "lucide-react";
import { buildAddressString } from "@/lib/address";
import { formatSequentialInvoiceNumber, parsePostalAddress } from "@/lib/invoice";
import { getInvoiceSenderName } from "@/lib/business";
import { buildDefaultInvoiceMessage, buildDefaultInvoicePaymentNote } from "@/lib/invoiceLanguage";
import { BillingStatus, BusinessSettingsData, InvoiceSenderType } from "@/lib/types";
import { clearPwaAppCache } from "@/lib/pwaCache";
import { isValidBic, isValidEmail, isValidIban } from "@/lib/validation";
import {
  isValidSwissVatNumber,
  SWISS_VAT_THRESHOLD_WARNING,
  VAT_COMPLIANCE_DISCLAIMER,
} from "@/lib/vat";
import { authenticatedFetch } from "@/utils/authenticatedFetch";
import { readPrivatePageCache, writePrivatePageCache } from "@/utils/privatePageCache";
import { startClientLogout } from "@/utils/supabase";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import BillingPlanChip from "@/components/billing/BillingPlanChip";
import ConfirmDialog from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";

type SettingsPageBootstrap = {
  business: BusinessSettingsData;
  billing: BillingStatus;
};

const SETTINGS_PAGE_CACHE_KEY = "settings-page-bootstrap";

function SettingsPageSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="h-10 w-40 animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-4 w-[30rem] max-w-full animate-pulse rounded bg-slate-200/70 dark:bg-slate-800/70" />
      </div>
      <Card>
        <CardContent className="grid gap-6 p-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="h-20 w-20 animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-800/80" />
            <div className="h-9 w-full animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
            <div className="h-9 w-full animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={`settings-field-skeleton-${index}`} className="space-y-2">
                <div className="h-4 w-24 animate-pulse rounded bg-slate-200/80 dark:bg-slate-800/80" />
                <div className="h-10 w-full animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(20rem,0.85fr)]">
        <Card>
          <CardContent className="p-6">
            <div className="space-y-4">
              <div className="h-6 w-40 animate-pulse rounded bg-slate-200/80 dark:bg-slate-800/80" />
              <div className="h-28 animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800/70" />
              <div className="h-10 w-56 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-6">
            <div className="space-y-4">
              <div className="h-6 w-32 animate-pulse rounded bg-slate-200/80 dark:bg-slate-800/80" />
              <div className="h-28 animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800/70" />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const initialSettingsRef = useRef(readPrivatePageCache<SettingsPageBootstrap>(SETTINGS_PAGE_CACHE_KEY));
  const initialBusiness = initialSettingsRef.current?.business;
  const initialBilling = initialSettingsRef.current?.billing ?? null;
  const router = useRouter();
  const [businessId, setBusinessId] = useState(initialBusiness?.id ?? "");
  const [name, setName] = useState(initialBusiness?.name ?? "");
  const [ownerName, setOwnerName] = useState(initialBusiness?.ownerName ?? "");
  const [invoiceSenderType, setInvoiceSenderType] = useState<InvoiceSenderType>(initialBusiness?.invoiceSenderType ?? "company");
  const [nextOfficialInvoiceSequence, setNextOfficialInvoiceSequence] = useState(String(initialBusiness?.nextOfficialInvoiceSequence ?? 1));
  const [street, setStreet] = useState(initialBusiness?.street ?? "");
  const [postalCode, setPostalCode] = useState(initialBusiness?.postalCode ?? "");
  const [city, setCity] = useState(initialBusiness?.city ?? "");
  const [phone, setPhone] = useState(initialBusiness?.phone ?? "");
  const [email, setEmail] = useState(initialBusiness?.email ?? "");
  const [website, setWebsite] = useState(initialBusiness?.website ?? "");
  const [bankName, setBankName] = useState(initialBusiness?.bankName ?? "");
  const [bic, setBic] = useState(initialBusiness?.bic ?? "");
  const [country, setCountry] = useState(initialBusiness?.country ?? "");
  const [currency, setCurrency] = useState(initialBusiness?.currency ?? "CHF");
  const [vatRegistered, setVatRegistered] = useState(Boolean(initialBusiness?.vatRegistered));
  const [vatNumber, setVatNumber] = useState(initialBusiness?.vatNumber ?? "");
  const [iban, setIban] = useState(initialBusiness?.iban ?? "");
  const [logoUrl, setLogoUrl] = useState(initialBusiness?.logoUrl ?? "");
  const [acceptsTwintPayments, setAcceptsTwintPayments] = useState(Boolean(initialBusiness?.acceptsTwintPayments));
  const [twintPhoneNumber, setTwintPhoneNumber] = useState(initialBusiness?.twintPhoneNumber ?? "");
  const [supportAssistantEnabled, setSupportAssistantEnabled] = useState(Boolean(initialBusiness?.supportAssistantEnabled));
  const [canManageSupportAssistant, setCanManageSupportAssistant] = useState(Boolean(initialBusiness?.canManageSupportAssistant));
  const [replyToEmail, setReplyToEmail] = useState(initialBusiness?.replyToEmail ?? "");
  const [defaultPaymentTermDays, setDefaultPaymentTermDays] = useState(String(initialBusiness?.defaultPaymentTermDays ?? 30));
  const [defaultInvoiceMessage, setDefaultInvoiceMessage] = useState(initialBusiness?.defaultInvoiceMessage ?? "");
  const [defaultInvoiceAttachmentUrl, setDefaultInvoiceAttachmentUrl] = useState(initialBusiness?.defaultInvoiceAttachmentUrl ?? "");
  const [defaultInvoiceAttachmentName, setDefaultInvoiceAttachmentName] = useState(initialBusiness?.defaultInvoiceAttachmentName ?? "");
  const [eurPaymentAccountHolder, setEurPaymentAccountHolder] = useState(initialBusiness?.eurPaymentAccountHolder ?? "");
  const [eurPaymentIban, setEurPaymentIban] = useState(initialBusiness?.eurPaymentIban ?? "");
  const [eurPaymentBic, setEurPaymentBic] = useState(initialBusiness?.eurPaymentBic ?? "");
  const [revolutLink, setRevolutLink] = useState(initialBusiness?.revolutLink ?? "");
  const [revolutTag, setRevolutTag] = useState(initialBusiness?.revolutTag ?? "");
  const [usesPlatformStripe, setUsesPlatformStripe] = useState(Boolean(initialBusiness?.usesPlatformStripe));
  const [stripeAccountId, setStripeAccountId] = useState<string | null>(initialBusiness?.stripeAccountId ?? null);
  const [stripeChargesEnabled, setStripeChargesEnabled] = useState(Boolean(initialBusiness?.stripeChargesEnabled));
  const [stripePayoutsEnabled, setStripePayoutsEnabled] = useState(Boolean(initialBusiness?.stripePayoutsEnabled));
  const [stripeDetailsSubmitted, setStripeDetailsSubmitted] = useState(Boolean(initialBusiness?.stripeDetailsSubmitted));
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isUploadingDefaultAttachment, setIsUploadingDefaultAttachment] = useState(false);
  const [isConnectingStripe, setIsConnectingStripe] = useState(false);
  const [isRefreshingStripe, setIsRefreshingStripe] = useState(false);
  const [isDisconnectingStripe, setIsDisconnectingStripe] = useState(false);
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(initialBilling);
  const [isOpeningBilling, setIsOpeningBilling] = useState(false);
  const [isClosingWorkspace, setIsClosingWorkspace] = useState(false);
  const [showDisconnectStripeDialog, setShowDisconnectStripeDialog] = useState(false);
  const [showCloseWorkspaceDialog, setShowCloseWorkspaceDialog] = useState(false);
  const [isCompanyInfoOpen, setIsCompanyInfoOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(() => !initialSettingsRef.current);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { toast } = useToast();

  const previewAddressLines = [
    street.trim(),
    [postalCode.trim(), city.trim()].filter(Boolean).join(" "),
    country.trim(),
  ].filter(Boolean);
  const previewDisplayName = getInvoiceSenderName({
    name,
    ownerName,
    invoiceSenderType,
  });
  const normalizedNextOfficialInvoiceSequence = (() => {
    const parsed = Number(nextOfficialInvoiceSequence);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
  })();
  const nextOfficialInvoicePreview = formatSequentialInvoiceNumber(
    "CL",
    new Date(),
    normalizedNextOfficialInvoiceSequence
  );
  const twintPreviewMessage = acceptsTwintPayments && twintPhoneNumber.trim()
    ? buildDefaultInvoicePaymentNote("en", twintPhoneNumber.trim())
    : null;
  const defaultInvoiceMessagePreview =
    defaultInvoiceMessage.trim() || buildDefaultInvoiceMessage("en", "Client", previewDisplayName || "Your name");
  const isStripeFullyEnabled =
    stripeChargesEnabled && stripePayoutsEnabled && stripeDetailsSubmitted;
  const stripeStatusTone = !usesPlatformStripe && !stripeAccountId
    ? "border border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
    : isStripeFullyEnabled
      ? "border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/35 dark:text-emerald-200"
      : "border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-200";
  const stripeStatusLabel = usesPlatformStripe
    ? isStripeFullyEnabled
      ? "Platform Stripe account active"
      : "Platform Stripe account needs attention"
    : !stripeAccountId
      ? "Stripe not connected"
      : isStripeFullyEnabled
        ? "Stripe ready to accept payments"
        : "Stripe connected, onboarding incomplete";
  const stripeStatusDescription = usesPlatformStripe
    ? "This business charges directly on your platform Stripe account. Stripe Connect onboarding is skipped for it."
    : !stripeAccountId
      ? "Connect Stripe only if you want this business to accept card payments online."
      : isStripeFullyEnabled
        ? "Card payments are enabled for this business."
        : "Stripe still needs some onboarding or verification before card payments can be accepted.";
  const stripePendingSteps = [
    !stripeDetailsSubmitted ? "finish Stripe account details" : null,
    !stripeChargesEnabled ? "enable charges" : null,
    !stripePayoutsEnabled ? "enable payouts" : null,
  ].filter(Boolean) as string[];
  const handleConnectStripeEvent = useEffectEvent(() => {
    void handleConnectStripe();
  });
  const refreshStripeStatusEvent = useEffectEvent(() => {
    void refreshStripeStatus({ showSuccessToast: true });
  });
  const refreshBillingStatusEvent = useEffectEvent(() => {
    void fetchBillingStatus().catch((error) => {
      console.error("Unable to refresh billing status:", error);
    });
  });

  async function fetchBillingStatus() {
    const response = await authenticatedFetch("/api/billing/status");
    const result = (await response.json()) as BillingStatus & { error?: string };

    if (!response.ok) {
      throw new Error(result.error ?? "Could not load billing status");
    }

    setBillingStatus(result);
    if (billingStatus || initialBilling) {
      writePrivatePageCache(SETTINGS_PAGE_CACHE_KEY, {
        business: {
          ...(initialBusiness ?? ({} as BusinessSettingsData)),
          id: businessId,
          name,
          ownerName,
          invoiceSenderType,
          nextOfficialInvoiceSequence: normalizedNextOfficialInvoiceSequence,
          street,
          postalCode,
          city,
          phone,
          email,
          website,
          bankName,
          bic,
          country,
          currency,
          vatRegistered,
          vatNumber: vatRegistered ? vatNumber : null,
          iban,
          logoUrl,
          acceptsTwintPayments,
          twintPhoneNumber,
          supportAssistantEnabled,
          canManageSupportAssistant,
          replyToEmail,
          defaultPaymentTermDays: Number(defaultPaymentTermDays) || 30,
          defaultInvoiceMessage,
          defaultInvoiceAttachmentUrl,
          defaultInvoiceAttachmentName,
          eurPaymentAccountHolder,
          eurPaymentIban,
          eurPaymentBic,
          revolutLink,
          revolutTag,
          usesPlatformStripe,
          stripeAccountId,
          stripeChargesEnabled,
          stripePayoutsEnabled,
          stripeDetailsSubmitted,
          address: buildAddressString({ street, postalCode, city }),
        } as BusinessSettingsData,
        billing: result,
      });
    }
  }

  async function openBillingCheckout() {
    setIsOpeningBilling(true);

    try {
      const response = await authenticatedFetch("/api/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          returnPath: "/settings",
        }),
      });
      const result = (await response.json()) as { url?: string; error?: string };

      if (!response.ok || !result.url) {
        throw new Error(result.error ?? "Could not open billing checkout");
      }

      window.location.assign(result.url);
    } catch (error) {
      toast({
        title: "Unable to open checkout",
        description: error instanceof Error ? error.message : "Could not open billing checkout",
        variant: "error",
      });
      setIsOpeningBilling(false);
    }
  }

  async function openBillingPortal() {
    setIsOpeningBilling(true);

    try {
      const response = await authenticatedFetch("/api/billing/portal", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          returnPath: "/settings",
        }),
      });
      const result = (await response.json()) as { url?: string; error?: string };

      if (!response.ok || !result.url) {
        throw new Error(result.error ?? "Could not open billing portal");
      }

      window.location.assign(result.url);
    } catch (error) {
      toast({
        title: "Unable to open billing portal",
        description: error instanceof Error ? error.message : "Could not open billing portal",
        variant: "error",
      });
      setIsOpeningBilling(false);
    }
  }

  async function saveBusinessSettings(
    options?: {
      logoUrlOverride?: string | null;
      successMessage?: string;
    }
  ) {
    if (!name.trim() || !street.trim() || !postalCode.trim() || !city.trim() || !country.trim()) {
      toast({
        title: "Missing required fields",
        description: "Business name, street, postal code, city, and country are required.",
        variant: "error",
      });
      return null;
    }

    if (email.trim() && !isValidEmail(email.trim())) {
      toast({
        title: "Invalid business email",
        description: "Enter a valid business email address or leave it blank.",
        variant: "error",
      });
      return null;
    }

    if (iban.trim() && !isValidIban(iban.trim())) {
      toast({
        title: "Invalid IBAN",
        description: "Enter a valid IBAN or leave the field blank.",
        variant: "error",
      });
      return null;
    }

    if (bic.trim() && !isValidBic(bic.trim())) {
      toast({
        title: "Invalid BIC / SWIFT",
        description: "Enter a valid BIC / SWIFT code or leave the field blank.",
        variant: "error",
      });
      return null;
    }

    if (eurPaymentIban.trim() && !isValidIban(eurPaymentIban.trim())) {
      toast({
        title: "Invalid EUR payment IBAN",
        description: "Enter a valid EUR/SEPA IBAN or leave the field blank.",
        variant: "error",
      });
      return null;
    }

    if (eurPaymentBic.trim() && !isValidBic(eurPaymentBic.trim())) {
      toast({
        title: "Invalid EUR payment BIC",
        description: "Enter a valid BIC / SWIFT code for EUR payments or leave it blank.",
        variant: "error",
      });
      return null;
    }

    if (!Number.isInteger(Number(nextOfficialInvoiceSequence)) || Number(nextOfficialInvoiceSequence) <= 0) {
      toast({
        title: "Invalid next invoice number",
        description: "Enter a whole number greater than 0 for the next official invoice number.",
        variant: "error",
      });
      return null;
    }

    if (acceptsTwintPayments && !twintPhoneNumber.trim()) {
      toast({
        title: "TWINT phone number required",
        description: "Add the phone number customers should use for TWINT payments.",
        variant: "error",
      });
      return null;
    }

    if (replyToEmail.trim() && !isValidEmail(replyToEmail.trim())) {
      toast({
        title: "Invalid reply-to email",
        description: "Enter a valid reply-to email address or leave it blank.",
        variant: "error",
      });
      return null;
    }

    const parsedDefaultPaymentTermDays = Number(defaultPaymentTermDays);
    if (!Number.isInteger(parsedDefaultPaymentTermDays) || parsedDefaultPaymentTermDays < 0 || parsedDefaultPaymentTermDays > 365) {
      toast({
        title: "Invalid payment term",
        description: "Enter a whole number between 0 and 365 days.",
        variant: "error",
      });
      return null;
    }

    if (vatRegistered && !isValidSwissVatNumber(vatNumber)) {
      toast({
        title: "Invalid Swiss VAT number",
        description: "Use the format CHE-123.456.789 MWST, TVA, or IVA. Your UID alone is not a VAT number.",
        variant: "error",
      });
      return null;
    }

    setIsSaving(true);

    const payload = {
      name,
      ownerName,
      invoiceSenderType,
      address: buildAddressString({ street, postalCode, city }),
      street,
      postalCode,
      city,
      phone,
      email,
      website,
      bankName,
      bic,
      country,
      currency,
      vatRegistered,
      vatNumber: vatRegistered ? vatNumber : "",
      iban,
      acceptsTwintPayments,
      twintPhoneNumber,
      ...(canManageSupportAssistant ? { supportAssistantEnabled } : {}),
      replyToEmail,
      defaultPaymentTermDays: parsedDefaultPaymentTermDays,
      defaultInvoiceMessage,
      defaultInvoiceAttachmentUrl,
      defaultInvoiceAttachmentName,
      eurPaymentAccountHolder,
      eurPaymentIban,
      eurPaymentBic,
      revolutLink,
      revolutTag,
      nextOfficialInvoiceSequence: Number(nextOfficialInvoiceSequence),
      logoUrl: options?.logoUrlOverride ?? logoUrl,
    };

    const response = await authenticatedFetch("/api/business", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const result = await response.json();
      setIsSaving(false);
      toast({
        title: "Unable to save settings",
        description: result?.error ?? "Failed to update business settings",
        variant: "error",
      });
      return null;
    }

    const updatedBusiness = (await response.json()) as BusinessSettingsData;
    setBusinessId(updatedBusiness.id);
    setName(updatedBusiness.name || "");
    setOwnerName(updatedBusiness.ownerName || "");
    setInvoiceSenderType(updatedBusiness.invoiceSenderType || "company");
    setNextOfficialInvoiceSequence(String(updatedBusiness.nextOfficialInvoiceSequence || 1));
    setStreet(updatedBusiness.street || "");
    setPostalCode(updatedBusiness.postalCode || "");
    setCity(updatedBusiness.city || "");
    setPhone(updatedBusiness.phone || "");
    setEmail(updatedBusiness.email || "");
    setWebsite(updatedBusiness.website || "");
    setBankName(updatedBusiness.bankName || "");
    setBic(updatedBusiness.bic || "");
    setCountry(updatedBusiness.country || "");
    setCurrency(updatedBusiness.currency || "CHF");
    setVatRegistered(Boolean(updatedBusiness.vatRegistered));
    setVatNumber(updatedBusiness.vatNumber || "");
    setIban(updatedBusiness.iban || "");
    setLogoUrl(updatedBusiness.logoUrl || "");
    setAcceptsTwintPayments(Boolean(updatedBusiness.acceptsTwintPayments));
    setTwintPhoneNumber(updatedBusiness.twintPhoneNumber || "");
    setSupportAssistantEnabled(Boolean(updatedBusiness.supportAssistantEnabled));
    setCanManageSupportAssistant(Boolean(updatedBusiness.canManageSupportAssistant));
    setReplyToEmail(updatedBusiness.replyToEmail || "");
    setDefaultPaymentTermDays(String(updatedBusiness.defaultPaymentTermDays ?? 30));
    setDefaultInvoiceMessage(updatedBusiness.defaultInvoiceMessage || "");
    setDefaultInvoiceAttachmentUrl(updatedBusiness.defaultInvoiceAttachmentUrl || "");
    setDefaultInvoiceAttachmentName(updatedBusiness.defaultInvoiceAttachmentName || "");
    setEurPaymentAccountHolder(updatedBusiness.eurPaymentAccountHolder || "");
    setEurPaymentIban(updatedBusiness.eurPaymentIban || "");
    setEurPaymentBic(updatedBusiness.eurPaymentBic || "");
    setRevolutLink(updatedBusiness.revolutLink || "");
    setRevolutTag(updatedBusiness.revolutTag || "");
    setUsesPlatformStripe(Boolean(updatedBusiness.usesPlatformStripe));
    setStripeAccountId(updatedBusiness.stripeAccountId || null);
    setStripeChargesEnabled(Boolean(updatedBusiness.stripeChargesEnabled));
    setStripePayoutsEnabled(Boolean(updatedBusiness.stripePayoutsEnabled));
    setStripeDetailsSubmitted(Boolean(updatedBusiness.stripeDetailsSubmitted));
    window.dispatchEvent(
      new CustomEvent("support-assistant-preference-changed", {
        detail: { enabled: Boolean(updatedBusiness.supportAssistantEnabled) },
      })
    );
    setIsSaving(false);

    if (billingStatus || initialBilling) {
      writePrivatePageCache(SETTINGS_PAGE_CACHE_KEY, {
        business: updatedBusiness,
        billing: billingStatus ?? initialBilling!,
      });
    }

    if (options?.successMessage) {
      toast({
        title: options.successMessage,
        variant: "success",
      });
    }

    return updatedBusiness;
  }

  async function handleSave() {
    await saveBusinessSettings({ successMessage: "Business settings updated" });
  }

  async function refreshStripeStatus(options?: { showSuccessToast?: boolean }) {
    setIsRefreshingStripe(true);

    try {
      const response = await authenticatedFetch("/api/business/stripe/status");
      const result = (await response.json()) as {
        usesPlatformStripe?: boolean;
        stripeAccountId?: string | null;
        stripeChargesEnabled?: boolean;
        stripePayoutsEnabled?: boolean;
        stripeDetailsSubmitted?: boolean;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(result.error ?? "Could not refresh Stripe status");
      }

      setUsesPlatformStripe(Boolean(result.usesPlatformStripe));
      setStripeAccountId(result.stripeAccountId || null);
      setStripeChargesEnabled(Boolean(result.stripeChargesEnabled));
      setStripePayoutsEnabled(Boolean(result.stripePayoutsEnabled));
      setStripeDetailsSubmitted(Boolean(result.stripeDetailsSubmitted));

      if (options?.showSuccessToast) {
        const isPlatform = Boolean(result.usesPlatformStripe);
        const isReady =
          Boolean(result.stripeChargesEnabled) &&
          Boolean(result.stripePayoutsEnabled) &&
          Boolean(result.stripeDetailsSubmitted);

        toast({
          title: isPlatform
            ? isReady
              ? "Platform Stripe account active"
              : "Platform Stripe account needs attention"
            : result.stripeAccountId
              ? isReady
                ? "Stripe account connected"
                : "Stripe setup still incomplete"
              : "Stripe not connected",
          description: isPlatform
            ? "This business uses your app-wide Stripe account for card payments."
            : result.stripeAccountId
              ? isReady
                ? "Card payments are ready for this business."
                : "Finish the remaining Stripe onboarding steps to accept card payments."
              : "This business can still use bank transfer and QR-bill payments.",
          variant: "success",
        });
      }
    } catch (error) {
      toast({
        title: "Unable to refresh Stripe status",
        description: error instanceof Error ? error.message : "Could not refresh Stripe status",
        variant: "error",
      });
    } finally {
      setIsRefreshingStripe(false);
    }
  }

  async function handleConnectStripe() {
    setIsConnectingStripe(true);

    try {
      const response = await authenticatedFetch("/api/business/stripe/connect", {
        method: "POST",
      });
      const result = (await response.json()) as {
        redirectUrl?: string;
        error?: string;
      };

      if (!response.ok || !result.redirectUrl) {
        throw new Error(result.error ?? "Could not connect Stripe");
      }

      window.location.assign(result.redirectUrl);
    } catch (error) {
      toast({
        title: "Unable to start Stripe onboarding",
        description: error instanceof Error ? error.message : "Could not connect Stripe",
        variant: "error",
      });
      setIsConnectingStripe(false);
    }
  }

  async function disconnectStripeNow() {
    if (!stripeAccountId || usesPlatformStripe) {
      return;
    }

    setIsDisconnectingStripe(true);

    try {
      const response = await authenticatedFetch("/api/business/stripe/disconnect", {
        method: "POST",
      });
      const result = (await response.json()) as {
        usesPlatformStripe?: boolean;
        stripeAccountId?: string | null;
        stripeChargesEnabled?: boolean;
        stripePayoutsEnabled?: boolean;
        stripeDetailsSubmitted?: boolean;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(result.error ?? "Could not disconnect Stripe");
      }

      setUsesPlatformStripe(Boolean(result.usesPlatformStripe));
      setStripeAccountId(result.stripeAccountId || null);
      setStripeChargesEnabled(Boolean(result.stripeChargesEnabled));
      setStripePayoutsEnabled(Boolean(result.stripePayoutsEnabled));
      setStripeDetailsSubmitted(Boolean(result.stripeDetailsSubmitted));
      setShowDisconnectStripeDialog(false);

      toast({
        title: "Stripe disconnected",
        description: "This business can now connect a different Stripe account.",
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Unable to disconnect Stripe",
        description: error instanceof Error ? error.message : "Could not disconnect Stripe",
        variant: "error",
      });
    } finally {
      setIsDisconnectingStripe(false);
    }
  }

  async function closeWorkspaceNow() {
    setIsClosingWorkspace(true);

    try {
      const response = await authenticatedFetch("/api/account/close", {
        method: "POST",
      });
      const result = (await response.json()) as { ok?: boolean; error?: string; message?: string };

      if (!response.ok) {
        throw new Error(result.error ?? "Could not close workspace");
      }

      startClientLogout();
      void clearPwaAppCache();
      router.replace("/login?workspace=closed");
    } catch (error) {
      toast({
        title: "Unable to close workspace",
        description: error instanceof Error ? error.message : "Could not close workspace",
        variant: "error",
      });
    } finally {
      setShowCloseWorkspaceDialog(false);
      setIsClosingWorkspace(false);
    }
  }

  async function handleLogoUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) return;

    if (!businessId) {
      toast({
        title: "Load business settings first",
        variant: "error",
      });
      return;
    }

    if (!file.type.startsWith("image/")) {
      toast({
        title: "Invalid file",
        description: "Please upload an image file.",
        variant: "error",
      });
      return;
    }

    setIsUploadingLogo(true);

    try {
      const uploadBody = new FormData();
      uploadBody.append("file", file);

      const uploadResponse = await authenticatedFetch("/api/business/logo", {
        method: "POST",
        body: uploadBody,
      });

      const uploadResult = (await uploadResponse.json()) as {
        success?: boolean;
        logoUrl?: string;
        error?: string;
      };

      if (!uploadResponse.ok || !uploadResult.logoUrl) {
        toast({
          title: "Logo upload failed",
          description: uploadResult.error ?? "The logo could not be uploaded. Please try again.",
          variant: "error",
        });
        return;
      }

      setLogoUrl(uploadResult.logoUrl);
      toast({
        title: "Logo uploaded",
        description: "The business logo was uploaded successfully.",
        variant: "success",
      });
    } finally {
      setIsUploadingLogo(false);
    }
  }

  async function handleRemoveLogo() {
    const updatedBusiness = await saveBusinessSettings({
      logoUrlOverride: null,
    });

    if (updatedBusiness) {
      toast({
        title: "Logo removed",
        variant: "success",
      });
    }
  }

  async function handleDefaultAttachmentUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) return;

    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast({
        title: "Invalid file",
        description: "Please upload a PDF file.",
        variant: "error",
      });
      return;
    }

    setIsUploadingDefaultAttachment(true);

    try {
      const uploadBody = new FormData();
      uploadBody.append("file", file);

      const uploadResponse = await authenticatedFetch("/api/business/invoice-attachment", {
        method: "POST",
        body: uploadBody,
      });
      const uploadResult = (await uploadResponse.json()) as {
        success?: boolean;
        defaultInvoiceAttachmentUrl?: string;
        defaultInvoiceAttachmentName?: string;
        error?: string;
      };

      if (!uploadResponse.ok || !uploadResult.defaultInvoiceAttachmentUrl) {
        toast({
          title: "Attachment upload failed",
          description: uploadResult.error ?? "The default invoice attachment could not be uploaded.",
          variant: "error",
        });
        return;
      }

      setDefaultInvoiceAttachmentUrl(uploadResult.defaultInvoiceAttachmentUrl);
      setDefaultInvoiceAttachmentName(uploadResult.defaultInvoiceAttachmentName || file.name);
      toast({
        title: "Default attachment uploaded",
        description: "This PDF will be attached when invoices are emailed.",
        variant: "success",
      });
    } finally {
      setIsUploadingDefaultAttachment(false);
    }
  }

  async function handleRemoveDefaultAttachment() {
    const response = await authenticatedFetch("/api/business/invoice-attachment", {
      method: "DELETE",
    });
    const result = (await response.json()) as { error?: string };

    if (!response.ok) {
      toast({
        title: "Unable to remove attachment",
        description: result.error ?? "The default attachment could not be removed.",
        variant: "error",
      });
      return;
    }

    setDefaultInvoiceAttachmentUrl("");
    setDefaultInvoiceAttachmentName("");
    toast({
      title: "Default attachment removed",
      variant: "success",
    });
  }

  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        const [businessResponse, billingResponse] = await Promise.all([
          authenticatedFetch("/api/business"),
          authenticatedFetch("/api/billing/status"),
        ]);
        const data = (await businessResponse.json()) as BusinessSettingsData;
        const billingData = (await billingResponse.json()) as BillingStatus;
        const parsedAddress = parsePostalAddress(data?.address, data?.country);

        if (mounted) {
          writePrivatePageCache(SETTINGS_PAGE_CACHE_KEY, {
            business: data,
            billing: billingData,
          });
          setBusinessId(data?.id || "");
          setName(data?.name || "");
          setOwnerName(data?.ownerName || "");
          setInvoiceSenderType(data?.invoiceSenderType || "company");
          setNextOfficialInvoiceSequence(String(data?.nextOfficialInvoiceSequence || 1));
          setStreet(data?.street || parsedAddress.street || "");
          setPostalCode(data?.postalCode || parsedAddress.postalCode || "");
          setCity(data?.city || parsedAddress.city || "");
          setPhone(data?.phone || "");
          setEmail(data?.email || "");
          setWebsite(data?.website || "");
          setBankName(data?.bankName || "");
          setBic(data?.bic || "");
          setCountry(data?.country || "");
          setCurrency(data?.currency || "CHF");
          setVatRegistered(Boolean(data?.vatRegistered));
          setVatNumber(data?.vatNumber || "");
          setIban(data?.iban || "");
          setLogoUrl(data?.logoUrl || "");
          setAcceptsTwintPayments(Boolean(data?.acceptsTwintPayments));
          setTwintPhoneNumber(data?.twintPhoneNumber || "");
          setSupportAssistantEnabled(Boolean(data?.supportAssistantEnabled));
          setCanManageSupportAssistant(Boolean(data?.canManageSupportAssistant));
          setReplyToEmail(data?.replyToEmail || "");
          setDefaultPaymentTermDays(String(data?.defaultPaymentTermDays ?? 30));
          setDefaultInvoiceMessage(data?.defaultInvoiceMessage || "");
          setDefaultInvoiceAttachmentUrl(data?.defaultInvoiceAttachmentUrl || "");
          setDefaultInvoiceAttachmentName(data?.defaultInvoiceAttachmentName || "");
          setEurPaymentAccountHolder(data?.eurPaymentAccountHolder || "");
          setEurPaymentIban(data?.eurPaymentIban || "");
          setEurPaymentBic(data?.eurPaymentBic || "");
          setRevolutLink(data?.revolutLink || "");
          setRevolutTag(data?.revolutTag || "");
          setUsesPlatformStripe(Boolean(data?.usesPlatformStripe));
          setStripeAccountId(data?.stripeAccountId || null);
          setStripeChargesEnabled(Boolean(data?.stripeChargesEnabled));
          setStripePayoutsEnabled(Boolean(data?.stripePayoutsEnabled));
          setStripeDetailsSubmitted(Boolean(data?.stripeDetailsSubmitted));
          setBillingStatus(billingData);
          setLoadError(null);
        }
      } catch (error) {
        console.error("Error loading settings page data:", error);
        if (mounted && !initialSettingsRef.current) {
          setLoadError("Unable to load settings.");
        }
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const stripeQueryStatus = new URLSearchParams(window.location.search).get("stripe");
    if (stripeQueryStatus === "refresh") {
      handleConnectStripeEvent();
      window.history.replaceState({}, "", "/settings");
      return;
    }

    if (stripeQueryStatus !== "connected") {
      return;
    }

    refreshStripeStatusEvent();
    window.history.replaceState({}, "", "/settings");
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const billingQueryStatus = new URLSearchParams(window.location.search).get("billing");
    if (!billingQueryStatus) {
      return;
    }

    refreshBillingStatusEvent();

    toast({
      title: billingQueryStatus === "success" ? "Subscription updated" : "Checkout cancelled",
      description:
        billingQueryStatus === "success"
          ? "Your workspace billing status has been refreshed."
          : "No changes were made to your subscription.",
      variant: billingQueryStatus === "success" ? "success" : "info",
    });
    window.history.replaceState({}, "", "/settings");
  }, [toast]);

  if (isLoading) {
    return <SettingsPageSkeleton />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold">Settings</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Workspace details, payments, appearance, and account controls</p>
        </div>
        <BillingPlanChip
          billingStatus={billingStatus}
          onUpgrade={() => void openBillingCheckout()}
          onManageBilling={() => void openBillingPortal()}
          isSubmitting={isOpeningBilling}
        />
      </div>

      {loadError ? (
        <div className="rounded-md border border-red-200 bg-red-50/80 px-4 py-3 text-sm text-red-800 dark:border-red-900/70 dark:bg-red-950/35 dark:text-red-100">
          {loadError}
        </div>
      ) : null}

      <section className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Workspace profile</p>
          <h2 className="mt-1 text-xl font-semibold text-slate-950 dark:text-slate-50">Business identity</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            This information appears on invoices, public invoice pages, and payment instructions.
          </p>
        </div>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <CardTitle>Company Information</CardTitle>
            <Button type="button" variant="outline" size="sm" onClick={() => setIsCompanyInfoOpen((current) => !current)}>
              {isCompanyInfoOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              {isCompanyInfoOpen ? "Close" : "Open"}
            </Button>
          </CardHeader>
          {isCompanyInfoOpen ? (
          <CardContent className="grid gap-6 p-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Logo</p>
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt="Business logo"
                    className="h-20 w-20 rounded-xl border border-slate-200 bg-white object-contain dark:border-slate-700 dark:bg-slate-900"
                  />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-sm text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-500">
                    No logo
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Button asChild variant="secondary" disabled={isUploadingLogo}>
                  <label>
                    <Upload className="h-4 w-4" />
                    {isUploadingLogo ? "Uploading..." : "Upload logo"}
                    <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                  </label>
                </Button>
                <Button
                  variant="outline"
                  onClick={handleRemoveLogo}
                  disabled={isSaving || isUploadingLogo || !logoUrl}
                >
                  <Trash2 className="h-4 w-4" />
                  Remove logo
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="name">Business Name</Label>
                <Input id="name" value={name} onChange={(event) => setName(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ownerName">Person Name</Label>
                <Input
                  id="ownerName"
                  value={ownerName}
                  onChange={(event) => setOwnerName(event.target.value)}
                  placeholder="Your full name"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="invoiceSenderType">Invoice Sender</Label>
                <Select
                  id="invoiceSenderType"
                  value={invoiceSenderType}
                  onChange={(event) => setInvoiceSenderType(event.target.value as InvoiceSenderType)}
                >
                  <option value="company">Company name</option>
                  <option value="owner">Owner name</option>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">Business Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="Optional"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="phone">Phone</Label>
                <Input
                  id="phone"
                  type="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="Optional"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="website">Website</Label>
                <Input
                  id="website"
                  type="url"
                  value={website}
                  onChange={(event) => setWebsite(event.target.value)}
                  placeholder="Optional"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="street">Street</Label>
                <Input id="street" value={street} onChange={(event) => setStreet(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="postalCode">Postal Code</Label>
                <Input
                  id="postalCode"
                  value={postalCode}
                  onChange={(event) => setPostalCode(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="city">City</Label>
                <Input id="city" value={city} onChange={(event) => setCity(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="country">Country</Label>
                <Input id="country" value={country} onChange={(event) => setCountry(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="currency">Currency</Label>
                <Select
                  id="currency"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value as "CHF" | "EUR")}
                >
                  <option value="CHF">CHF</option>
                  <option value="EUR">EUR</option>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="vatRegistered">Swiss VAT Registration</Label>
                <Select
                  id="vatRegistered"
                  value={vatRegistered ? "yes" : "no"}
                  onChange={(event) => setVatRegistered(event.target.value === "yes")}
                >
                  <option value="no">No, not VAT registered</option>
                  <option value="yes">Yes, VAT registered</option>
                </Select>
                <p className="text-xs text-slate-500 dark:text-slate-400">{SWISS_VAT_THRESHOLD_WARNING}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{VAT_COMPLIANCE_DISCLAIMER}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="vatNumber">Swiss VAT Number</Label>
                <Input
                  id="vatNumber"
                  value={vatNumber}
                  onChange={(event) => setVatNumber(event.target.value)}
                  disabled={!vatRegistered}
                  placeholder={vatRegistered ? "CHE-123.456.789 MWST" : "Only if VAT registered"}
                />
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Use MWST, TVA, or IVA. A UID without that suffix is not a VAT number.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="iban">IBAN</Label>
                <Input id="iban" value={iban} onChange={(event) => setIban(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bankName">Bank Name</Label>
                <Input
                  id="bankName"
                  value={bankName}
                  onChange={(event) => setBankName(event.target.value)}
                  placeholder="Optional"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bic">BIC / SWIFT</Label>
                <Input
                  id="bic"
                  value={bic}
                  onChange={(event) => setBic(event.target.value)}
                  placeholder="Optional"
                />
                <p className="text-xs text-slate-500 dark:text-slate-400">Use the 8 or 11 character bank code, for example `RAIFCH22XXX`.</p>
              </div>
              <div className="md:col-span-2">
                <Button onClick={handleSave} disabled={isSaving || isUploadingLogo} className="w-full sm:w-auto">
                  <Save className="h-4 w-4" />
                  {isSaving ? "Saving..." : "Save workspace profile"}
                </Button>
              </div>
            </div>
          </CardContent>
          ) : null}
        </Card>
      </section>

      <section className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Invoice setup</p>
          <h2 className="mt-1 text-xl font-semibold text-slate-950 dark:text-slate-50">Numbering and sender preview</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Check this section before you send the first official invoice from the workspace.
          </p>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Invoice Defaults</CardTitle>
            <p className="text-sm text-slate-500">
              Prefill new invoices with your usual terms, message, reply-to address, and optional PDF attachment.
            </p>
          </CardHeader>
          <CardContent className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="defaultPaymentTermDays">Default payment term</Label>
              <div className="flex items-center gap-3">
                <Input
                  id="defaultPaymentTermDays"
                  type="number"
                  min="0"
                  max="365"
                  step="1"
                  value={defaultPaymentTermDays}
                  onChange={(event) => setDefaultPaymentTermDays(event.target.value)}
                  className="max-w-36"
                />
                <span className="text-sm text-slate-500 dark:text-slate-400">days after issue date</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                New invoices use this term automatically, but you can still edit the due date per invoice.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="replyToEmail">Reply-to email</Label>
              <Input
                id="replyToEmail"
                type="email"
                value={replyToEmail}
                onChange={(event) => setReplyToEmail(event.target.value)}
                placeholder={email || "Optional"}
              />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Customer replies to emailed invoices and reminders will go here. Leave blank to use the app default.
              </p>
            </div>

            <div className="space-y-2 lg:col-span-2">
              <Label htmlFor="defaultInvoiceMessage">Default invoice message</Label>
              <Textarea
                id="defaultInvoiceMessage"
                rows={5}
                value={defaultInvoiceMessage}
                onChange={(event) => setDefaultInvoiceMessage(event.target.value)}
                placeholder={defaultInvoiceMessagePreview}
              />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                This message prefills the invoice form. You can still edit it before creating each invoice.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60 lg:col-span-2">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-medium text-slate-900 dark:text-slate-100">Default invoice attachment</p>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Attach a standard PDF, such as terms and conditions, whenever an invoice email is sent.
                    </p>
                    {defaultInvoiceAttachmentUrl ? (
                      <a
                        href={defaultInvoiceAttachmentUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-block text-sm font-medium text-slate-900 underline dark:text-slate-100"
                      >
                        {defaultInvoiceAttachmentName || "Current attachment"}
                      </a>
                    ) : (
                      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">No default attachment uploaded.</p>
                    )}
                  </div>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row md:flex-col">
                  <Button asChild variant="secondary" disabled={isUploadingDefaultAttachment}>
                    <label>
                      <Upload className="h-4 w-4" />
                      {isUploadingDefaultAttachment ? "Uploading..." : "Upload PDF"}
                      <input type="file" accept="application/pdf,.pdf" onChange={handleDefaultAttachmentUpload} className="hidden" />
                    </label>
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void handleRemoveDefaultAttachment()}
                    disabled={isUploadingDefaultAttachment || !defaultInvoiceAttachmentUrl}
                  >
                    <Trash2 className="h-4 w-4" />
                    Remove
                  </Button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-2">
              <Button onClick={handleSave} disabled={isSaving || isUploadingLogo || isUploadingDefaultAttachment} className="w-full sm:w-auto">
                <Save className="h-4 w-4" />
                {isSaving ? "Saving..." : "Save invoice defaults"}
              </Button>
            </div>
          </CardContent>
        </Card>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Invoice Numbering</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="nextOfficialInvoiceSequence">Next Official Invoice Number</Label>
                <Input
                  id="nextOfficialInvoiceSequence"
                  type="number"
                  min="1"
                  step="1"
                  value={nextOfficialInvoiceSequence}
                  onChange={(event) => setNextOfficialInvoiceSequence(event.target.value)}
                />
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Continue from your existing numbering if you already invoiced elsewhere. To continue
                  from invoice 29, enter 29 here before sending the first official invoice.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Preview with today&apos;s date
                </p>
                <p className="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-50">{nextOfficialInvoicePreview}</p>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  Official invoice numbers use the first 2 letters of the client company or first name.
                  Draft invoices keep a temporary draft number until they become official.
                </p>
              </div>
              <div className="md:col-span-2">
                <Button onClick={handleSave} disabled={isSaving || isUploadingLogo} className="w-full sm:w-auto">
                  <Save className="h-4 w-4" />
                  {isSaving ? "Saving..." : "Save invoice setup"}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Invoice Sender Preview</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800 dark:bg-slate-950/40">
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Header sender</p>
                <p className="font-semibold text-slate-900 dark:text-slate-100">{name || "Business name"}</p>
                {ownerName && ownerName !== name ? <p className="text-sm text-slate-600 dark:text-slate-300">{ownerName}</p> : null}
                {previewAddressLines.map((line) => (
                  <p key={`header-${line}`} className="text-sm text-slate-700 dark:text-slate-200">
                    {line}
                  </p>
                ))}
                {email ? <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">{email}</p> : null}
                {phone ? <p className="text-sm text-slate-700 dark:text-slate-200">{phone}</p> : null}
                {website ? <p className="text-sm text-slate-700 dark:text-slate-200">{website}</p> : null}
              </div>

              <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800 dark:bg-slate-950/40">
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Payment recipient</p>
                <p className="font-semibold text-slate-900 dark:text-slate-100">{previewDisplayName || "Recipient name"}</p>
                {previewAddressLines.map((line) => (
                  <p key={`recipient-${line}`} className="text-sm text-slate-700 dark:text-slate-200">
                    {line}
                  </p>
                ))}
                {iban ? <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">{iban}</p> : null}
                {bankName ? <p className="text-sm text-slate-700 dark:text-slate-200">{bankName}</p> : null}
                {bic ? <p className="text-sm text-slate-700 dark:text-slate-200">BIC / SWIFT: {bic}</p> : null}
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Payments & billing</p>
          <h2 className="mt-1 text-xl font-semibold text-slate-950 dark:text-slate-50">Payment methods and billing</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Configure manual payment notes, optional card payments, and the workspace plan.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Manual payment note</CardTitle>
              <p className="text-sm text-slate-500">
                Let invoices prefill a TWINT payment note with your own phone number.
              </p>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.85fr)] lg:items-stretch">
                <div className="space-y-4">
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300"
                      checked={acceptsTwintPayments}
                      onChange={(event) => setAcceptsTwintPayments(event.target.checked)}
                    />
                    <span>
                      <span className="block font-medium text-slate-900 dark:text-slate-100">Accept TWINT payments</span>
                      <span className="mt-1 block text-slate-500 dark:text-slate-400">
                        New invoices can prefill a payment note with your TWINT phone number.
                      </span>
                    </span>
                  </label>

                  <div className="space-y-2">
                    <Label htmlFor="twintPhoneNumber">TWINT phone number</Label>
                    <Input
                      id="twintPhoneNumber"
                      value={twintPhoneNumber}
                      onChange={(event) => setTwintPhoneNumber(event.target.value)}
                      placeholder="+41 79 123 45 67"
                      disabled={!acceptsTwintPayments}
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Invoice note preview</p>
                  <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
                    {twintPreviewMessage ?? "TWINT is currently disabled for new invoices."}
                  </p>
                </div>
              </div>

              <div className="flex justify-end">
                <Button onClick={handleSave} disabled={isSaving || isUploadingLogo} className="w-full sm:w-auto">
                  <Save className="h-4 w-4" />
                  {isSaving ? "Saving..." : "Save payment settings"}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>EUR / SEPA payments</CardTitle>
              <p className="text-sm text-slate-500">
                Used only for clients set to receive EUR invoices. The invoice prints these details and a European bank-transfer QR code.
              </p>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="eurPaymentAccountHolder">Account holder</Label>
                  <Input
                    id="eurPaymentAccountHolder"
                    value={eurPaymentAccountHolder}
                    onChange={(event) => setEurPaymentAccountHolder(event.target.value)}
                    placeholder={ownerName || name || "Account holder"}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="eurPaymentIban">EUR IBAN</Label>
                  <Input
                    id="eurPaymentIban"
                    value={eurPaymentIban}
                    onChange={(event) => setEurPaymentIban(event.target.value)}
                    placeholder="LT00 0000 0000 0000 0000"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="eurPaymentBic">BIC / SWIFT</Label>
                  <Input
                    id="eurPaymentBic"
                    value={eurPaymentBic}
                    onChange={(event) => setEurPaymentBic(event.target.value)}
                    placeholder="REVOLT21XXX"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="revolutTag">Revolut tag</Label>
                  <Input
                    id="revolutTag"
                    value={revolutTag}
                    onChange={(event) => setRevolutTag(event.target.value)}
                    placeholder="@yourname"
                  />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label htmlFor="revolutLink">Revolut link</Label>
                  <Input
                    id="revolutLink"
                    value={revolutLink}
                    onChange={(event) => setRevolutLink(event.target.value)}
                    placeholder="https://revolut.me/yourname"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                EUR invoices stay official in EUR, while Analytics stores their CHF equivalent for reporting.
              </div>

              <div className="flex justify-end">
                <Button onClick={handleSave} disabled={isSaving || isUploadingLogo} className="w-full sm:w-auto">
                  <Save className="h-4 w-4" />
                  {isSaving ? "Saving..." : "Save EUR payment details"}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Stripe Payments</CardTitle>
              <p className="text-sm text-slate-500">Card payments are optional. Bank transfer and Swiss QR bills work without Stripe.</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4 text-slate-600 dark:text-slate-400" />
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {usesPlatformStripe
                          ? "Platform Stripe account"
                          : stripeAccountId
                            ? "Stripe account connected"
                            : "Optional card payments"}
                      </p>
                    </div>
                    <p className="max-w-2xl text-sm text-slate-600 dark:text-slate-300">
                      Connect Stripe only if this business wants to accept card payments online.
                      Bank transfers and Swiss QR bills work without it.
                    </p>
                    <div className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${stripeStatusTone}`}>
                      {stripeStatusLabel}
                    </div>
                    <p className="max-w-2xl text-sm text-slate-600 dark:text-slate-300">{stripeStatusDescription}</p>
                    {stripePendingSteps.length > 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Still pending in Stripe: {stripePendingSteps.join(", ")}.
                      </p>
                    ) : null}
                    {!usesPlatformStripe && !stripeAccountId ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        You can skip this for now and keep using invoices with bank transfer details or Swiss QR bills.
                      </p>
                    ) : null}
                    {usesPlatformStripe ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        This workspace uses the app-wide platform Stripe account, so disconnecting is not available here.
                      </p>
                    ) : null}
                    {stripeAccountId ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {usesPlatformStripe ? "Platform" : "Connected"} account ID:{" "}
                        <span className="font-mono">{stripeAccountId}</span>
                      </p>
                    ) : null}
                  </div>

                  <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap lg:w-auto lg:flex-col lg:items-stretch">
                    {!usesPlatformStripe && !isStripeFullyEnabled ? (
                      <Button
                        onClick={() => void handleConnectStripe()}
                        disabled={isConnectingStripe}
                        className="w-full sm:w-auto"
                      >
                        <ExternalLink className="h-4 w-4" />
                        {isConnectingStripe
                          ? "Opening Stripe..."
                          : stripeAccountId
                            ? "Continue Stripe setup"
                            : "Connect Stripe"}
                      </Button>
                    ) : null}
                    {(usesPlatformStripe || stripeAccountId) ? (
                      <Button
                        variant="secondary"
                        onClick={() => void refreshStripeStatus({ showSuccessToast: true })}
                        disabled={isRefreshingStripe || isDisconnectingStripe}
                        className="w-full sm:w-auto"
                      >
                        <RefreshCw className={`h-4 w-4 ${isRefreshingStripe ? "animate-spin" : ""}`} />
                        {isRefreshingStripe ? "Refreshing..." : "Refresh status"}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {canManageSupportAssistant ? (
        <section className="space-y-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Support assistant</p>
            <h2 className="mt-1 text-xl font-semibold text-slate-950 dark:text-slate-50">Sierra Assistant</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Control whether the in-app support chat is available for this workspace.
            </p>
          </div>
          <Card>
            <CardContent className="grid gap-5 p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
              <div className="flex gap-4">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-200">
                  <LifeBuoy className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-semibold text-slate-950 dark:text-slate-50">Enable Sierra Assistant</p>
                  <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
                    When enabled, users can ask workflow questions. The assistant has a daily message limit,
                    avoids sensitive data, and can send unanswered conversations to your support email.
                  </p>
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    OpenAI API billing is separate from ChatGPT subscriptions. Leave this off until your API key
                    and usage budget are ready in Vercel.
                  </p>
                </div>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row lg:flex-col">
                <label className="flex cursor-pointer items-center justify-between gap-4 rounded-full border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-100">
                  <span>{supportAssistantEnabled ? "Enabled" : "Disabled"}</span>
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300"
                    checked={supportAssistantEnabled}
                    onChange={(event) => setSupportAssistantEnabled(event.target.checked)}
                  />
                </label>
                <Button onClick={handleSave} disabled={isSaving || isUploadingLogo} className="w-full sm:w-auto">
                  <Save className="h-4 w-4" />
                  {isSaving ? "Saving..." : "Save support setting"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      ) : null}

      <section className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-red-600">Danger Zone</p>
          <h2 className="mt-1 text-xl font-semibold text-slate-950 dark:text-slate-50">Access and workspace controls</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Use these actions when you need to change account access, connected payments, or workspace status.
          </p>
        </div>
        <Card className="border-red-200 bg-red-50/40 dark:border-red-950/70 dark:bg-red-950/15">
          <CardContent className="space-y-4 p-6">
            <div className="grid gap-4 xl:grid-cols-3">
              <div className="rounded-xl border border-red-200 bg-white p-4 dark:border-red-950/70 dark:bg-slate-950/70">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Change password</p>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  Open the password reset flow for this account if you want to replace your current login password.
                </p>
                <Button
                  variant="destructive"
                  onClick={() => router.push("/settings/password")}
                  className="mt-4 w-full sm:w-auto"
                >
                  Change password
                </Button>
              </div>

              <div className="rounded-xl border border-red-200 bg-white p-4 dark:border-red-950/70 dark:bg-slate-950/70">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Disconnect Stripe account</p>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  Remove the connected Stripe account from this workspace. Card payments will stop until
                  you connect a new account.
                </p>
                {!usesPlatformStripe && stripeAccountId ? (
                  <Button
                    variant="destructive"
                    onClick={() => setShowDisconnectStripeDialog(true)}
                    disabled={isDisconnectingStripe || isConnectingStripe || isRefreshingStripe}
                    className="mt-4 w-full sm:w-auto"
                  >
                    {isDisconnectingStripe ? "Disconnecting..." : "Disconnect Stripe"}
                  </Button>
                ) : (
                  <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                    {usesPlatformStripe
                      ? "This workspace uses the platform Stripe account and cannot disconnect it here."
                      : "No Stripe account is currently connected to this workspace."}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-red-200 bg-white p-4 dark:border-red-950/70 dark:bg-slate-950/70">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Close workspace</p>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  Self-serve hard deletion is disabled because invoice, payment, expense, and accounting
                  records may need to be retained for bookkeeping, tax, and audit reasons.
                </p>
                <Button
                  variant="destructive"
                  onClick={() => setShowCloseWorkspaceDialog(true)}
                  disabled={isClosingWorkspace || isDisconnectingStripe}
                  className="mt-4 w-full sm:w-auto"
                >
                  {isClosingWorkspace ? "Closing workspace..." : "Close workspace now"}
                </Button>
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 bg-white p-4 dark:border-amber-950/70 dark:bg-slate-950/70">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Before you close the workspace</p>
              <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                <li>Export or archive the invoices, expenses, and payment records your business still needs.</li>
                <li>Disconnect Stripe first if you no longer want this workspace tied to a payment account.</li>
                <li>Use closure only when you are ready to remove access while retained records remain protected.</li>
                <li>Keep legal retention duties in mind before asking for any personal-data deletion.</li>
              </ul>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <Button asChild variant="outline">
                <Link href="/imprint">View imprint</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/privacy">Review privacy policy</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>

      <ConfirmDialog
        open={showDisconnectStripeDialog}
        onOpenChange={setShowDisconnectStripeDialog}
        title="Disconnect Stripe"
        description="Disconnect this Stripe account from the business? Card payments will stop until a new Stripe account is connected."
        confirmLabel="Disconnect Stripe"
        confirmVariant="destructive"
        isConfirming={isDisconnectingStripe}
        onConfirm={() => {
          void disconnectStripeNow();
        }}
      />
      <ConfirmDialog
        open={showCloseWorkspaceDialog}
        onOpenChange={setShowCloseWorkspaceDialog}
        title="Close workspace"
        description="Close this workspace now? Access will be removed, Stripe will be disconnected where applicable, and legally required records may still be retained."
        confirmLabel="Close workspace"
        confirmVariant="destructive"
        isConfirming={isClosingWorkspace}
        onConfirm={() => {
          void closeWorkspaceNow();
        }}
      />
    </div>
  );
}
