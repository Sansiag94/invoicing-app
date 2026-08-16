"use client";

import Link from "next/link";
import { FocusEvent, ReactNode, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createPortal } from "react-dom";
import { BellRing, CalendarClock, CheckCircle2, ChevronDown, ChevronUp, CircleOff, Copy, Eye, FileCheck2, FilePenLine, GripVertical, MoreHorizontal, Plus, RotateCcw, Send, Trash2 } from "lucide-react";
import BillingPlanChip from "@/components/billing/BillingPlanChip";
import UpgradeDialog from "@/components/billing/UpgradeDialog";
import { arrayMove } from "@/lib/arrayMove";
import { getBillingLimitDetails, isBillingStatus } from "@/lib/billingClient";
import { calculateInvoiceTotals, calculateLineNetAmount, getInvoiceVatLabel } from "@/lib/invoice";
import { buildDefaultInvoiceMessage, buildDefaultInvoicePaymentNote } from "@/lib/invoiceLanguage";
import { BillingLimitDetails, BillingStatus, BusinessSettingsData, ClientSummary, DiscountType, InvoiceSummary, LineItemData, PortfolioItemRecord } from "@/lib/types";
import { authenticatedFetch } from "@/utils/authenticatedFetch";
import { readPrivatePageCache, writePrivatePageCache } from "@/utils/privatePageCache";
import { getInvoiceSenderName } from "@/lib/business";
import { getDefaultDueDate, getTodayDateInputValue } from "@/lib/invoiceDates";
import {
  isSupportedSwissVatRate,
  SWISS_VAT_RATES,
} from "@/lib/vat";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import ConfirmDialog from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import InvoiceCreateSidebar from "@/components/invoices/InvoiceCreateSidebar";
import ServiceDescriptionInput from "@/components/invoices/ServiceDescriptionInput";
import { useToast } from "@/components/ui/toast";

type InvoiceRow = InvoiceSummary & {
  client?: {
    companyName: string | null;
    contactName: string | null;
    email: string | null;
  };
};

type ConfirmDialogState = {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  confirmVariant?: "default" | "secondary" | "outline" | "destructive" | "ghost";
  onConfirm: () => void;
};

type InvoicePageBootstrap = {
  clients: ClientSummary[];
  invoices: InvoiceRow[];
  business: BusinessSettingsData;
  billing: BillingStatus | null;
  portfolioItems: PortfolioItemRecord[];
};

function statusVariant(status: string): "default" | "success" | "warning" | "danger" {
  if (status === "paid") return "success";
  if (status === "overdue") return "danger";
  if (status === "sent") return "warning";
  return "default";
}

function formatInvoiceStatus(status: string): string {
  if (status === "issued") return "created";
  return status;
}

function parseNumber(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const MIN_QUANTITY = 0.01;
const LINE_ITEM_GRID_COLUMNS = "2.5rem minmax(0, 1fr) 3.5rem 5.5rem 7.5rem 4.5rem 5rem 2.5rem";
const ACTION_MENU_WIDTH = 208;
const ACTION_MENU_VIEWPORT_PADDING = 12;
const ACTION_MENU_ROW_HEIGHT = 40;
const ACTION_MENU_VERTICAL_PADDING = 12;
const SWISS_VAT_RATE_OPTIONS = SWISS_VAT_RATES.map((rate) => ({
  value: String(rate),
  label: `${rate}%`,
}));

function handleNumberInputFocus(event: FocusEvent<HTMLInputElement>) {
  event.target.select();
}

function getInvoiceClientName(invoice: InvoiceRow): string {
  return invoice.client?.companyName || invoice.client?.contactName || invoice.client?.email || "-";
}

function hasInvoiceClientEmail(invoice: InvoiceRow): boolean {
  return Boolean(invoice.client?.email?.trim());
}

function getInvoicePaidAmount(invoice: InvoiceRow): number {
  return typeof invoice.paidAmount === "number" && Number.isFinite(invoice.paidAmount)
    ? invoice.paidAmount
    : 0;
}

function getInvoiceAmountDue(invoice: InvoiceRow): number {
  if (typeof invoice.amountDue === "number" && Number.isFinite(invoice.amountDue)) {
    return invoice.amountDue;
  }

  return invoice.status === "paid" || invoice.status === "cancelled" ? 0 : invoice.totalAmount;
}

function isPartiallyPaidInvoice(invoice: InvoiceRow): boolean {
  return getInvoicePaidAmount(invoice) > 0.005 && getInvoiceAmountDue(invoice) > 0.005;
}

function renderInvoiceAmount(invoice: InvoiceRow) {
  const paidAmount = getInvoicePaidAmount(invoice);
  const amountDue = getInvoiceAmountDue(invoice);

  if (isPartiallyPaidInvoice(invoice)) {
    return (
      <div className="space-y-0.5">
        <p className="font-semibold text-slate-900 dark:text-slate-100">
          Due {invoice.currency} {amountDue.toFixed(2)}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Total {invoice.currency} {invoice.totalAmount.toFixed(2)} · Paid {invoice.currency}{" "}
          {paidAmount.toFixed(2)}
        </p>
      </div>
    );
  }

  if (invoice.status === "paid") {
    return (
      <div className="space-y-0.5">
        <p className="font-semibold text-emerald-700 dark:text-emerald-300">
          Paid {invoice.currency} {invoice.totalAmount.toFixed(2)}
        </p>
      </div>
    );
  }

  return (
    <p>
      {invoice.currency} {invoice.totalAmount.toFixed(2)}
    </p>
  );
}

function renderInvoiceStatusBadges(invoice: InvoiceRow) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Badge variant={statusVariant(invoice.status)}>{formatInvoiceStatus(invoice.status)}</Badge>
      {(invoice.status === "draft" || invoice.status === "issued") && invoice.scheduledSendAt ? (
        <Badge variant={invoice.scheduledSendFailure ? "danger" : "default"}>
          {invoice.scheduledSendFailure ? "schedule failed" : "scheduled"}
        </Badge>
      ) : null}
      {isPartiallyPaidInvoice(invoice) ? <Badge variant="warning">partial</Badge> : null}
    </div>
  );
}

function getInvoiceActionMenuHeight(invoice: InvoiceRow): number {
  let actionCount = 2;

  if (
    invoice.status === "issued" ||
    invoice.status === "paid" ||
    invoice.status === "cancelled" ||
    invoice.status === "sent" ||
    invoice.status === "overdue"
  ) {
    actionCount += 1;
  }

  if (invoice.status === "issued" || invoice.status === "sent" || invoice.status === "overdue") {
    actionCount += 1;
  }

  if (invoice.status !== "draft" && invoice.status !== "cancelled") {
    actionCount += 1;
  }

  if (invoice.status === "draft") {
    actionCount += 2;
  }

  if (invoice.status === "draft" || invoice.status === "issued") {
    if (hasInvoiceClientEmail(invoice)) actionCount += 1;
    if (invoice.scheduledSendAt) actionCount += 1;
  }

  return ACTION_MENU_VERTICAL_PADDING + actionCount * ACTION_MENU_ROW_HEIGHT;
}

function getClientFirstName(client: ClientSummary | null): string {
  if (!client) return "client_first_name";

  const fallbackFromEmail = client.email?.split("@")[0]?.trim();
  const rawName = (client.contactName || client.companyName || fallbackFromEmail || "").trim();
  if (!rawName) return "client_first_name";

  return rawName.split(/\s+/)[0] || "client_first_name";
}

function formatShortDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";

  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function toDateInputValue(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function buildInvoiceNotesTemplate(client: ClientSummary | null, senderName: string): string {
  return buildDefaultInvoiceMessage(
    client?.language ?? "en",
    getClientFirstName(client),
    senderName
  );
}

function buildInvoiceNotesFromSettings(
  client: ClientSummary | null,
  senderName: string,
  template?: string | null
): string {
  const trimmedTemplate = client?.defaultInvoiceMessage?.trim() || template?.trim();
  if (!trimmedTemplate) {
    return buildInvoiceNotesTemplate(client, senderName);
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

function getBusinessPaymentTermDays(business: BusinessSettingsData | null): number {
  const days = business?.defaultPaymentTermDays;
  return typeof days === "number" && Number.isFinite(days) && days >= 0 ? days : 30;
}

function buildInvoicePaymentNoteTemplate(
  client: ClientSummary | null,
  acceptsTwintPayments: boolean,
  twintPhoneNumber: string
): string {
  if (!acceptsTwintPayments || !twintPhoneNumber.trim()) {
    return "";
  }

  return buildDefaultInvoicePaymentNote(client?.language ?? "en", twintPhoneNumber.trim());
}

const INVOICES_PAGE_CACHE_KEY = "invoices-page-bootstrap";

function InvoicesPageSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-3">
          <div className="h-10 w-36 animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-800/80" />
          <div className="h-4 w-72 max-w-full animate-pulse rounded bg-slate-200/70 dark:bg-slate-800/70" />
        </div>
        <div className="h-9 w-28 animate-pulse rounded-full bg-slate-200/70 dark:bg-slate-800/70" />
      </div>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div className="h-6 w-32 animate-pulse rounded bg-slate-200/80 dark:bg-slate-800/80" />
          <div className="h-9 w-24 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
        </CardHeader>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div className="h-6 w-24 animate-pulse rounded bg-slate-200/80 dark:bg-slate-800/80" />
          <div className="flex gap-2">
            <div className="h-9 w-32 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
            <div className="h-9 w-32 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={`invoices-skeleton-row-${index}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-4 dark:border-slate-800 dark:bg-slate-950/60"
            >
              <div className="space-y-2">
                <div className="h-4 w-28 animate-pulse rounded bg-slate-200/80 dark:bg-slate-800/80" />
                <div className="h-4 w-40 animate-pulse rounded bg-slate-200/70 dark:bg-slate-800/70" />
              </div>
              <div className="h-8 w-44 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function InvoicePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialInvoicePageRef = useRef(readPrivatePageCache<InvoicePageBootstrap>(INVOICES_PAGE_CACHE_KEY));
  const initialBusiness = initialInvoicePageRef.current?.business ?? null;
  const requestedClientId = (searchParams.get("clientId") ?? "").trim();
  const defaultIssueDate = getTodayDateInputValue();
  const [clients, setClients] = useState<ClientSummary[]>(initialInvoicePageRef.current?.clients ?? []);
  const [invoices, setInvoices] = useState<InvoiceRow[]>(initialInvoicePageRef.current?.invoices ?? []);
  const [portfolioItems, setPortfolioItems] = useState<PortfolioItemRecord[]>(initialInvoicePageRef.current?.portfolioItems ?? []);
  const [businessData, setBusinessData] = useState<BusinessSettingsData | null>(initialBusiness);
  const [invoiceSenderName, setInvoiceSenderName] = useState(
    initialBusiness ? getInvoiceSenderName(initialBusiness) : "User_name"
  );
  const [businessCurrency, setBusinessCurrency] = useState<"CHF" | "EUR">(initialBusiness?.currency === "EUR" ? "EUR" : "CHF");
  const [acceptsTwintPayments, setAcceptsTwintPayments] = useState(Boolean(initialBusiness?.acceptsTwintPayments));
  const [twintPhoneNumber, setTwintPhoneNumber] = useState(initialBusiness?.twintPhoneNumber ?? "");
  const [lineItems, setLineItems] = useState<LineItemData[]>([
    { description: "", quantity: 1, unitPrice: 0, taxRate: 0 },
  ]);
  const [issueDate, setIssueDate] = useState(defaultIssueDate);
  const [dueDate, setDueDate] = useState(getDefaultDueDate(defaultIssueDate, getBusinessPaymentTermDays(initialBusiness)));
  const [clientId, setClientId] = useState(requestedClientId);
  const [subject, setSubject] = useState("");
  const [discountType, setDiscountType] = useState<DiscountType>("none");
  const [discountValue, setDiscountValue] = useState(0);
  const [notes, setNotes] = useState(
    buildInvoiceNotesFromSettings(null, initialBusiness ? getInvoiceSenderName(initialBusiness) : "User_name", initialBusiness?.defaultInvoiceMessage)
  );
  const [paymentNote, setPaymentNote] = useState(buildInvoicePaymentNoteTemplate(null, false, ""));
  const [notesManuallyEdited, setNotesManuallyEdited] = useState(false);
  const [saveNotesAsClientDefault, setSaveNotesAsClientDefault] = useState(false);
  const [dueDateManuallyEdited, setDueDateManuallyEdited] = useState(false);
  const [paymentNoteManuallyEdited, setPaymentNoteManuallyEdited] = useState(false);
  const [draggedLineItemIndex, setDraggedLineItemIndex] = useState<number | null>(null);
  const [dragOverLineItemIndex, setDragOverLineItemIndex] = useState<number | null>(null);
  const [isCreateFormOpen, setIsCreateFormOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isSendingId, setIsSendingId] = useState<string | null>(null);
  const [isSendingTestId, setIsSendingTestId] = useState<string | null>(null);
  const [isIssuingId, setIsIssuingId] = useState<string | null>(null);
  const [isSchedulingId, setIsSchedulingId] = useState<string | null>(null);
  const [isSendingReminderId, setIsSendingReminderId] = useState<string | null>(null);
  const [isUpdatingStatusId, setIsUpdatingStatusId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InvoiceRow | null>(null);
  const [scheduleTarget, setScheduleTarget] = useState<InvoiceRow | null>(null);
  const [scheduleDate, setScheduleDate] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(initialInvoicePageRef.current?.billing ?? null);
  const [billingLimitDetails, setBillingLimitDetails] = useState<BillingLimitDetails | null>(null);
  const [isOpeningBilling, setIsOpeningBilling] = useState(false);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [bulkActionLabel, setBulkActionLabel] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => !initialInvoicePageRef.current);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openActionsInvoiceId, setOpenActionsInvoiceId] = useState<string | null>(null);
  const [actionsMenuPosition, setActionsMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const createInvoiceRef = useRef<HTMLDivElement | null>(null);
  const { toast } = useToast();
  const searchQuery = (searchParams.get("q") ?? "").trim().toLowerCase();
  const statusFilter = (searchParams.get("status") ?? "").trim().toLowerCase();
  const vatRegistered = Boolean(businessData?.vatRegistered);

  const selectedClient = useMemo(
    () => clients.find((client) => client.id === clientId) ?? null,
    [clientId, clients]
  );
  const invoiceCurrency: "CHF" | "EUR" = selectedClient?.preferredInvoiceCurrency === "EUR" ? "EUR" : businessCurrency;
  const lineItemEntryCurrency: "CHF" | "EUR" = businessCurrency;
  const convertsInvoiceCurrency = invoiceCurrency !== lineItemEntryCurrency;
  const activeFilterLabel = useMemo(() => {
    if (!statusFilter) return null;
    if (statusFilter === "paid") return "Paid";
    if (statusFilter === "overdue") return "Overdue";
    if (statusFilter === "draft") return "Draft";
    if (statusFilter === "created-not-sent") return "Created, not sent";
    if (statusFilter === "issued") return "Created";
    if (statusFilter === "sent") return "Sent";
    if (statusFilter === "cancelled") return "Cancelled";
    if (statusFilter === "open") return "Open";
    if (statusFilter === "unpaid") return "Unpaid";
    if (statusFilter === "needs-action") return "Needs Action";
    if (statusFilter === "awaiting-payment") return "Awaiting Payment";
    if (statusFilter === "paid-recently") return "Paid Recently";
    return statusFilter;
  }, [statusFilter]);

  const filteredInvoices = useMemo(() => {
    const paidRecentlyCutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;

    const statusMatches = (status: string) => {
      if (!statusFilter) return true;
      if (statusFilter === "paid") return status === "paid";
      if (statusFilter === "overdue") return status === "overdue";
      if (statusFilter === "draft") return status === "draft";
      if (statusFilter === "created-not-sent") return status === "issued";
      if (statusFilter === "issued") return status === "issued";
      if (statusFilter === "sent") return status === "sent";
      if (statusFilter === "cancelled") return status === "cancelled";
      if (statusFilter === "open") return status === "draft" || status === "issued" || status === "sent";
      if (statusFilter === "unpaid") {
        return status === "draft" || status === "issued" || status === "sent" || status === "overdue";
      }
      if (statusFilter === "needs-action") return status === "draft" || status === "issued" || status === "overdue";
      if (statusFilter === "awaiting-payment") return status === "issued" || status === "sent" || status === "overdue";
      return true;
    };

    const baseInvoices = invoices.filter((invoice) => {
      if (statusFilter === "paid-recently") {
        return invoice.status === "paid" && new Date(invoice.updatedAt).getTime() >= paidRecentlyCutoff;
      }

      return statusMatches(invoice.status);
    });
    if (!searchQuery) return baseInvoices;

    return baseInvoices
      .filter((invoice) => {
        const searchable = [
          invoice.invoiceNumber,
          invoice.subject ?? "",
          invoice.status,
          getInvoiceClientName(invoice),
          invoice.currency,
        ].join(" ");

        return searchable.toLowerCase().includes(searchQuery);
      })
      .sort((left, right) => new Date(left.dueDate).getTime() - new Date(right.dueDate).getTime());
  }, [invoices, searchQuery, statusFilter]);
  const selectedInvoices = useMemo(
    () => filteredInvoices.filter((invoice) => selectedInvoiceIds.includes(invoice.id)),
    [filteredInvoices, selectedInvoiceIds]
  );
  const allVisibleSelected =
    filteredInvoices.length > 0 && filteredInvoices.every((invoice) => selectedInvoiceIds.includes(invoice.id));

  async function fetchInvoices() {
    const res = await authenticatedFetch("/api/invoices");
    const data = (await res.json()) as InvoiceRow[];
    setInvoices(Array.isArray(data) ? data : []);
  }

  async function fetchBillingStatus() {
    const response = await authenticatedFetch("/api/billing/status");
    const result = (await response.json()) as BillingStatus & { error?: string };

    if (!response.ok) {
      throw new Error(result.error ?? "Failed to load billing status");
    }

    if (isBillingStatus(result)) {
      setBillingStatus(result);
    }
  }

  async function refreshInvoiceWorkspaceData() {
    await Promise.all([fetchInvoices(), fetchBillingStatus()]);
  }

  const refreshBillingStatusEvent = useEffectEvent(() => {
    void fetchBillingStatus().catch((error) => {
      console.error("Unable to refresh billing status:", error);
    });
  });

  useEffect(() => {
    if (!businessData) {
      return;
    }

    writePrivatePageCache(INVOICES_PAGE_CACHE_KEY, {
      clients,
      invoices,
      business: businessData,
      billing: billingStatus,
      portfolioItems,
    });
  }, [billingStatus, businessData, clients, invoices, portfolioItems]);

  function handleBillingLimitResponse(payload: { code?: string; details?: unknown }): boolean {
    const details = getBillingLimitDetails(payload);
    if (!details) {
      return false;
    }

    setBillingLimitDetails(details);
    setBillingStatus(details);
    return true;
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
          returnPath: "/invoices",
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
          returnPath: "/invoices",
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

  useEffect(() => {
    setSelectedInvoiceIds((current) => current.filter((id) => invoices.some((invoice) => invoice.id === id)));
  }, [invoices]);

  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        const [clientsResponse, invoicesResponse, businessResponse, billingResponse, portfolioResponse] = await Promise.all([
          authenticatedFetch("/api/clients"),
          authenticatedFetch("/api/invoices"),
          authenticatedFetch("/api/business"),
          authenticatedFetch("/api/billing/status"),
          authenticatedFetch("/api/portfolio-items"),
        ]);

        const loadedClients = (await clientsResponse.json()) as ClientSummary[];
        const loadedInvoices = (await invoicesResponse.json()) as InvoiceRow[];
        const loadedBusiness = (await businessResponse.json()) as BusinessSettingsData;
        const loadedBilling = (await billingResponse.json()) as BillingStatus;
        const loadedPortfolioItems = (await portfolioResponse.json()) as PortfolioItemRecord[];

        if (mounted) {
          setClients(Array.isArray(loadedClients) ? loadedClients : []);
          setInvoices(Array.isArray(loadedInvoices) ? loadedInvoices : []);
          setBusinessData(loadedBusiness);
          setInvoiceSenderName(getInvoiceSenderName(loadedBusiness || { name: "User_name" }));
          setBusinessCurrency(loadedBusiness?.currency === "EUR" ? "EUR" : "CHF");
          setAcceptsTwintPayments(Boolean(loadedBusiness?.acceptsTwintPayments));
          setTwintPhoneNumber(loadedBusiness?.twintPhoneNumber || "");
          setBillingStatus(isBillingStatus(loadedBilling) ? loadedBilling : null);
          setPortfolioItems(Array.isArray(loadedPortfolioItems) ? loadedPortfolioItems : []);
          setLoadError(null);
        }
      } catch (error) {
        console.error("Error loading invoice page data:", error);
        if (mounted && !initialInvoicePageRef.current) {
          setLoadError("Unable to load invoices.");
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
    if (!requestedClientId) {
      return;
    }

    setClientId(requestedClientId);
    setIsCreateFormOpen(true);
  }, [requestedClientId]);

  useEffect(() => {
    setSaveNotesAsClientDefault(false);
  }, [clientId]);

  useEffect(() => {
    if (dueDateManuallyEdited) {
      return;
    }

    setDueDate(getDefaultDueDate(issueDate, getBusinessPaymentTermDays(businessData)));
  }, [businessData, dueDateManuallyEdited, issueDate]);

  useEffect(() => {
    const billingQueryStatus = searchParams.get("billing");
    if (!billingQueryStatus) {
      return;
    }

    refreshBillingStatusEvent();

    toast({
      title: billingQueryStatus === "success" ? "Subscription updated" : "Checkout cancelled",
      description:
        billingQueryStatus === "success"
          ? "Your invoice limit has been refreshed."
          : "No changes were made to your subscription.",
      variant: billingQueryStatus === "success" ? "success" : "info",
    });

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete("billing");
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `/invoices?${nextQuery}` : "/invoices");
  }, [router, searchParams, toast]);

  useEffect(() => {
    if (notesManuallyEdited && notes.trim().length > 0) return;

    const nextTemplate = buildInvoiceNotesFromSettings(
      selectedClient,
      invoiceSenderName || "User_name",
      businessData?.defaultInvoiceMessage
    );
    setNotes(nextTemplate);
  }, [businessData?.defaultInvoiceMessage, invoiceSenderName, notes, notesManuallyEdited, selectedClient]);

  useEffect(() => {
    if (paymentNoteManuallyEdited) return;

    if (invoiceCurrency === "EUR") {
      setPaymentNote("");
      return;
    }

    setPaymentNote(buildInvoicePaymentNoteTemplate(selectedClient, acceptsTwintPayments, twintPhoneNumber));
  }, [acceptsTwintPayments, invoiceCurrency, paymentNoteManuallyEdited, selectedClient, twintPhoneNumber]);

  useEffect(() => {
    if (vatRegistered) {
      return;
    }

    setLineItems((current) =>
      current.map((item) => (item.taxRate === 0 ? item : { ...item, taxRate: 0 }))
    );
  }, [vatRegistered]);

  const totals = useMemo(
    () => calculateInvoiceTotals(lineItems, { discountType, discountValue }),
    [discountType, discountValue, lineItems]
  );
  const vatLabel = useMemo(() => getInvoiceVatLabel(lineItems), [lineItems]);

  const handleIssueDateChange = (nextIssueDate: string) => {
    setIssueDate(nextIssueDate);
    if (!dueDateManuallyEdited) {
      setDueDate(getDefaultDueDate(nextIssueDate, getBusinessPaymentTermDays(businessData)));
    }
  };

  const updateLineItem = (index: number, key: keyof LineItemData, value: string | number) => {
    setLineItems((current) =>
      current.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        return { ...item, [key]: value };
      })
    );
  };

  const addLineItem = () => {
    setLineItems((current) => [
      ...current,
      { description: "", quantity: 1, unitPrice: 0, taxRate: 0 },
    ]);
  };

  const removeLineItem = (index: number) => {
    setLineItems((current) => current.filter((_, i) => i !== index));
  };

  const applyPortfolioItemToLineItem = (index: number, portfolioItemId: string) => {
    const item = portfolioItems.find((portfolioItem) => portfolioItem.id === portfolioItemId);
    if (!item) return;

    setLineItems((current) =>
      current.map((lineItem, itemIndex) =>
        itemIndex === index
          ? {
              ...lineItem,
              description: item.description,
              quantity: 1,
              unitPrice: item.unitPrice,
              taxRate: vatRegistered ? lineItem.taxRate : 0,
              discountType: lineItem.discountType ?? "none",
              discountValue: lineItem.discountValue ?? 0,
            }
          : lineItem
      )
    );
  };

  const moveLineItem = (fromIndex: number, toIndex: number) => {
    setLineItems((current) => arrayMove(current, fromIndex, toIndex));
  };

  const handleLineItemDragStart = (index: number) => {
    setDraggedLineItemIndex(index);
    setDragOverLineItemIndex(index);
  };

  const handleLineItemDrop = (index: number) => {
    if (draggedLineItemIndex === null) {
      return;
    }

    moveLineItem(draggedLineItemIndex, index);
    setDraggedLineItemIndex(null);
    setDragOverLineItemIndex(null);
  };

  const handleLineItemDragEnd = () => {
    setDraggedLineItemIndex(null);
    setDragOverLineItemIndex(null);
  };

  const handleCreateInvoice = async () => {
    if (!clientId || !issueDate || !dueDate || lineItems.length === 0) {
      toast({
        title: "Missing required fields",
        description: "Please complete all required fields.",
        variant: "error",
      });
      return;
    }

    const normalizedLineItems = lineItems.map((item) => ({
      ...item,
      quantity: item.quantity > 0 ? item.quantity : MIN_QUANTITY,
      taxRate: vatRegistered ? item.taxRate : 0,
      discountType: item.discountType ?? "none",
      discountValue: item.discountType === "none" ? 0 : item.discountValue ?? 0,
    }));

    const hasAdjustedQuantities = normalizedLineItems.some(
      (item, index) => item.quantity !== lineItems[index]?.quantity
    );

    if (hasAdjustedQuantities) {
      setLineItems(normalizedLineItems);
    }

    const hasInvalidLineItems = normalizedLineItems.some(
      (item) =>
        !item.description.trim() ||
        item.quantity <= 0 ||
        item.unitPrice < 0 ||
        item.taxRate < 0 ||
        (item.discountType === "percentage" && (item.discountValue ?? 0) > 100) ||
        (vatRegistered && !isSupportedSwissVatRate(item.taxRate))
    );

    if (discountType === "percentage" && discountValue > 100) {
      toast({
        title: "Invalid invoice discount",
        description: "Percentage discounts cannot be greater than 100%.",
        variant: "error",
      });
      return;
    }

    if (hasInvalidLineItems) {
      toast({
        title: "Invalid line items",
        description: "Please complete valid line item values.",
        variant: "error",
      });
      return;
    }

    setIsCreating(true);

    try {
      const response = await authenticatedFetch("/api/invoices", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clientId,
          issueDate,
          dueDate,
          subject,
          status: "draft",
          notes,
          saveMessageAsClientDefault: Boolean(selectedClient && saveNotesAsClientDefault),
          paymentNote,
          currency: invoiceCurrency,
          discountType,
          discountValue: discountType === "none" ? 0 : discountValue,
          lineItems: normalizedLineItems,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        toast({
          title: "Invoice creation failed",
          description: result?.error ?? "Invoice creation failed",
          variant: "error",
        });
        return;
      }

      if (selectedClient && saveNotesAsClientDefault) {
        setClients((current) =>
          current.map((client) =>
            client.id === selectedClient.id ? { ...client, defaultInvoiceMessage: notes.trim() || null } : client
          )
        );
      }

      setLineItems([{ description: "", quantity: 1, unitPrice: 0, taxRate: 0 }]);
      const nextIssueDate = getTodayDateInputValue();
      setIssueDate(nextIssueDate);
      setDueDate(getDefaultDueDate(nextIssueDate, getBusinessPaymentTermDays(businessData)));
      setDueDateManuallyEdited(false);
      setClientId("");
      setSubject("");
      setDiscountType("none");
      setDiscountValue(0);
      setNotesManuallyEdited(false);
      setSaveNotesAsClientDefault(false);
      setNotes(buildInvoiceNotesFromSettings(null, invoiceSenderName || "User_name", businessData?.defaultInvoiceMessage));
      setPaymentNoteManuallyEdited(false);
      setPaymentNote(buildInvoicePaymentNoteTemplate(null, acceptsTwintPayments, twintPhoneNumber));
      setIsCreateFormOpen(false);
      setSuccessMessage("Draft saved. Review the preview before creating the final invoice.");

      if (result?.id) {
        router.push(`/invoices/${result.id}/preview`);
        return;
      }

      await fetchInvoices();
    } catch (error) {
      console.error("Error creating invoice:", error);
      toast({
        title: "Invoice creation failed",
        description: "Invoice creation failed",
        variant: "error",
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteInvoice = async () => {
    if (!deleteTarget) return;

    setIsDeleting(true);
    try {
      const response = await authenticatedFetch(`/api/invoices/${deleteTarget.id}`, {
        method: "DELETE",
      });

      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast({
          title: "Failed to delete invoice",
          description: result.error ?? "Failed to delete invoice",
          variant: "error",
        });
        return;
      }

      setDeleteTarget(null);
      await fetchInvoices();
    } catch (error) {
      console.error("Error deleting invoice:", error);
      toast({
        title: "Failed to delete invoice",
        description: "Failed to delete invoice",
        variant: "error",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const sendInvoiceNow = async (invoiceId: string) => {
    setIsSendingId(invoiceId);

    try {
      const response = await authenticatedFetch(`/api/invoices/${invoiceId}/send`, {
        method: "POST",
      });
      const result = (await response.json()) as { error?: string; message?: string; code?: string; details?: unknown };

      if (!response.ok) {
        if (handleBillingLimitResponse(result)) {
          return;
        }

        toast({
          title: "Failed to send invoice",
          description: result.error ?? "Failed to send invoice",
          variant: "error",
        });
        return;
      }

      setSuccessMessage("Invoice sent successfully.");
      await refreshInvoiceWorkspaceData();
    } catch (error) {
      console.error("Error sending invoice:", error);
      toast({
        title: "Failed to send invoice",
        description: "Failed to send invoice",
        variant: "error",
      });
    } finally {
      setIsSendingId(null);
    }
  };

  const sendTestInvoiceEmail = async (invoiceId: string) => {
    setIsSendingTestId(invoiceId);

    try {
      const response = await authenticatedFetch(`/api/invoices/${invoiceId}/send-test`, {
        method: "POST",
      });
      const result = (await response.json()) as { error?: string; message?: string; clientEmail?: string };

      if (!response.ok) {
        toast({
          title: "Failed to send test email",
          description: result.error ?? "Failed to send test email",
          variant: "error",
        });
        return;
      }

      setSuccessMessage(`Test email sent to ${result.clientEmail ?? "your account email"}.`);
    } catch (error) {
      console.error("Error sending test invoice email:", error);
      toast({
        title: "Failed to send test email",
        description: "Failed to send test email",
        variant: "error",
      });
    } finally {
      setIsSendingTestId(null);
    }
  };

  const issueInvoiceNow = async (invoiceId: string) => {
    setIsIssuingId(invoiceId);

    try {
      const response = await authenticatedFetch(`/api/invoices/${invoiceId}/issue`, {
        method: "POST",
      });
      const result = (await response.json()) as {
        error?: string;
        message?: string;
        code?: string;
        details?: unknown;
      };

      if (!response.ok) {
        if (handleBillingLimitResponse(result)) {
          return;
        }

        toast({
          title: "Failed to issue invoice",
          description: result.error ?? "Failed to issue invoice",
          variant: "error",
        });
        return;
      }

      setSuccessMessage(result.message ?? "Invoice issued. You can download or print it now.");
      await refreshInvoiceWorkspaceData();
    } catch (error) {
      console.error("Error issuing invoice:", error);
      toast({
        title: "Failed to issue invoice",
        description: "Failed to issue invoice",
        variant: "error",
      });
    } finally {
      setIsIssuingId(null);
    }
  };

  const handleIssueInvoice = (invoiceId: string) => {
    const invoice = invoices.find((entry) => entry.id === invoiceId);

    setConfirmDialog({
      title: "Create Invoice",
      description: (
        <>
          Create the final invoice from draft <strong>{invoice?.invoiceNumber ?? "this invoice"}</strong>?
          This assigns the official invoice number and keeps it in your invoice history.
        </>
      ),
      confirmLabel: "Create Invoice",
      onConfirm: () => {
        setConfirmDialog(null);
        void issueInvoiceNow(invoiceId);
      },
    });
  };

  const handleSendInvoice = (invoiceId: string) => {
    const invoice = invoices.find((entry) => entry.id === invoiceId);

    if (invoice?.status === "draft") {
      toast({
        title: "Create invoice before sending",
        description: "Drafts need an official invoice number before the final version can be emailed.",
        variant: "error",
      });
      return;
    }

    void sendInvoiceNow(invoiceId);
  };

  const openScheduleDialog = (invoice: InvoiceRow) => {
    setScheduleTarget(invoice);
    setScheduleDate(toDateInputValue(invoice.scheduledSendAt) || getTodayDateInputValue());
  };

  const handleScheduleInvoice = async () => {
    if (!scheduleTarget || !scheduleDate) return;

    setIsSchedulingId(scheduleTarget.id);
    try {
      const response = await authenticatedFetch(`/api/invoices/${scheduleTarget.id}/schedule-send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ scheduledSendDate: scheduleDate }),
      });
      const result = (await response.json()) as { error?: string; message?: string };

      if (!response.ok) {
        toast({
          title: "Unable to schedule invoice",
          description: result.error ?? "Unable to schedule invoice",
          variant: "error",
        });
        return;
      }

      setScheduleTarget(null);
      setScheduleDate("");
      setSuccessMessage(result.message ?? "Invoice scheduled.");
      await fetchInvoices();
    } catch (error) {
      console.error("Error scheduling invoice:", error);
      toast({
        title: "Unable to schedule invoice",
        description: "Unable to schedule invoice",
        variant: "error",
      });
    } finally {
      setIsSchedulingId(null);
    }
  };

  const handleClearScheduledInvoice = async (invoiceId: string) => {
    setIsSchedulingId(invoiceId);
    try {
      const response = await authenticatedFetch(`/api/invoices/${invoiceId}/schedule-send`, {
        method: "DELETE",
      });
      const result = (await response.json()) as { error?: string; message?: string };

      if (!response.ok) {
        toast({
          title: "Unable to clear scheduled send",
          description: result.error ?? "Unable to clear scheduled send",
          variant: "error",
        });
        return;
      }

      setSuccessMessage(result.message ?? "Scheduled send cancelled.");
      await fetchInvoices();
    } catch (error) {
      console.error("Error clearing scheduled invoice:", error);
      toast({
        title: "Unable to clear scheduled send",
        description: "Unable to clear scheduled send",
        variant: "error",
      });
    } finally {
      setIsSchedulingId(null);
    }
  };

  const handleOpenEdit = (invoice: InvoiceRow) => {
    if (invoice.status === "draft") {
      router.push(`/invoices/${invoice.id}?mode=edit`);
      return;
    }

    setConfirmDialog({
      title: "Reopen Invoice",
      description: (
        <>
          Reopen invoice <strong>{invoice.invoiceNumber}</strong> for editing? Use this only if you
          need to change billed details.
        </>
      ),
      confirmLabel: "Reopen & Edit",
      onConfirm: () => {
        setConfirmDialog(null);
        router.push(`/invoices/${invoice.id}?mode=edit`);
      },
    });
  };

  const handleOpenInvoice = (invoiceId: string) => {
    router.push(`/invoices/${invoiceId}`);
  };

  const sendReminderNow = async (invoiceId: string) => {
    setIsSendingReminderId(invoiceId);

    try {
      const response = await authenticatedFetch(`/api/invoices/${invoiceId}/reminder`, {
        method: "POST",
      });
      const result = (await response.json()) as { error?: string; message?: string };

      if (!response.ok) {
        toast({
          title: "Failed to send reminder",
          description: result.error ?? "Failed to send reminder",
          variant: "error",
        });
        return;
      }

      setSuccessMessage(result.message ?? "Reminder sent.");
      await fetchInvoices();
    } catch (error) {
      console.error("Error sending reminder:", error);
      toast({
        title: "Failed to send reminder",
        description: "Failed to send reminder",
        variant: "error",
      });
    } finally {
      setIsSendingReminderId(null);
    }
  };

  const handleSendReminder = (invoiceId: string) => {
    const invoice = invoices.find((entry) => entry.id === invoiceId);

    setConfirmDialog({
      title: "Send Reminder",
      description: (
        <>
          Send a reminder for invoice <strong>{invoice?.invoiceNumber ?? "this invoice"}</strong> now?
        </>
      ),
      confirmLabel: "Send Reminder",
      onConfirm: () => {
        setConfirmDialog(null);
        void sendReminderNow(invoiceId);
      },
    });
  };

  const handleManualStatusChange = async (
    invoiceId: string,
    nextStatus: "paid" | "unpaid" | "cancelled"
  ) => {
    setIsUpdatingStatusId(invoiceId);

    try {
      const response = await authenticatedFetch(`/api/invoices/${invoiceId}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const result = (await response.json()) as { error?: string; code?: string; details?: unknown };

      if (!response.ok) {
        if (handleBillingLimitResponse(result)) {
          return;
        }

        toast({
          title: "Failed to update invoice status",
          description: result.error ?? "Failed to update invoice status",
          variant: "error",
        });
        return;
      }

      setSuccessMessage(
        nextStatus === "paid"
          ? "Invoice marked as paid."
          : nextStatus === "cancelled"
            ? "Invoice cancelled. No payment is due."
            : "Invoice reopened as unpaid."
      );
      await refreshInvoiceWorkspaceData();
    } catch (error) {
      console.error("Error updating invoice status:", error);
      toast({
        title: "Failed to update invoice status",
        description: "Failed to update invoice status",
        variant: "error",
      });
    } finally {
      setIsUpdatingStatusId(null);
    }
  };

  const handleDuplicateInvoice = async (invoiceId: string) => {
    try {
      const response = await authenticatedFetch(`/api/invoices/${invoiceId}/duplicate`, {
        method: "POST",
      });
      const result = (await response.json()) as { id?: string; error?: string };

      if (!response.ok || !result.id) {
        toast({
          title: "Failed to duplicate invoice",
          description: result.error ?? "Failed to duplicate invoice",
          variant: "error",
        });
        return;
      }

      router.push(`/invoices/${result.id}/preview`);
    } catch (error) {
      console.error("Error duplicating invoice:", error);
      toast({
        title: "Failed to duplicate invoice",
        description: "Failed to duplicate invoice",
        variant: "error",
      });
    }
  };

  const toggleInvoiceSelection = (invoiceId: string) => {
    setSelectedInvoiceIds((current) =>
      current.includes(invoiceId)
        ? current.filter((id) => id !== invoiceId)
        : [...current, invoiceId]
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedInvoiceIds((current) =>
        current.filter((id) => !filteredInvoices.some((invoice) => invoice.id === id))
      );
      return;
    }

    setSelectedInvoiceIds((current) => {
      const visibleIds = filteredInvoices.map((invoice) => invoice.id);
      return Array.from(new Set([...current, ...visibleIds]));
    });
  };

  const handleExportSelected = () => {
    const exportInvoices = selectedInvoices.length > 0 ? selectedInvoices : filteredInvoices;
    if (exportInvoices.length === 0) {
      return;
    }

    const header = ["Invoice Number", "Client", "Status", "Issue Date", "Due Date", "Currency", "Total"];
    const rows = exportInvoices.map((invoice) => [
      invoice.invoiceNumber,
      getInvoiceClientName(invoice),
      invoice.status,
      invoice.issueDate,
      invoice.dueDate,
      invoice.currency,
      invoice.totalAmount.toFixed(2),
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "invoices-export.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleBulkAction = async (action: "send" | "paid" | "delete", skipConfirmation = false) => {
    if (selectedInvoices.length === 0) {
      return;
    }

    if (action === "delete" && selectedInvoices.some((invoice) => invoice.status !== "draft")) {
      toast({
        title: "Only drafts can be deleted",
        description: "Final invoices stay in your records. Cancel a final invoice instead.",
        variant: "error",
      });
      return;
    }

    if (action === "send") {
      const hasDrafts = selectedInvoices.some((invoice) => invoice.status === "draft");
      const hasSendableInvoices = selectedInvoices.some(
        (invoice) => invoice.status === "issued" || invoice.status === "paid"
      );

      if (hasDrafts) {
        toast({
          title: "Create invoices before sending",
          description: "Drafts need an official invoice number before they can be emailed.",
          variant: "error",
        });
        return;
      }

      if (!hasSendableInvoices) {
        toast({
          title: "No sendable invoices selected",
          description: "Select created or paid invoices to send by email.",
          variant: "error",
        });
        return;
      }
    }

    if (action === "delete" && !skipConfirmation) {
      setConfirmDialog({
        title: "Delete Drafts",
        description: `Delete ${selectedInvoices.length} selected draft invoice${selectedInvoices.length === 1 ? "" : "s"}? This action cannot be undone.`,
        confirmLabel: "Delete Drafts",
        confirmVariant: "destructive",
        onConfirm: () => {
          setConfirmDialog(null);
          void handleBulkAction("delete", true);
        },
      });
      return;
    }

    setBulkActionLabel(action);

    try {
      for (const invoice of selectedInvoices) {
        if (action === "send" && (invoice.status === "issued" || invoice.status === "paid")) {
          const response = await authenticatedFetch(`/api/invoices/${invoice.id}/send`, { method: "POST" });
          const result = (await response.json()) as { error?: string; code?: string; details?: unknown };

          if (!response.ok) {
            if (handleBillingLimitResponse(result)) {
              return;
            }

            throw new Error(result.error ?? "Failed to send invoice");
          }
        }

        if (action === "paid" && invoice.status !== "cancelled") {
          const response = await authenticatedFetch(`/api/invoices/${invoice.id}/status`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "paid" }),
          });
          const result = (await response.json()) as { error?: string; code?: string; details?: unknown };

          if (!response.ok) {
            if (handleBillingLimitResponse(result)) {
              return;
            }

            throw new Error(result.error ?? "Failed to update invoice status");
          }
        }

        if (action === "delete") {
          const response = await authenticatedFetch(`/api/invoices/${invoice.id}`, { method: "DELETE" });
          const result = (await response.json()) as { error?: string };

          if (!response.ok) {
            throw new Error(result.error ?? "Failed to delete invoice");
          }
        }
      }

      setSuccessMessage(
        action === "send"
          ? "Selected invoices sent."
          : action === "paid"
            ? "Selected invoices marked as paid."
            : "Selected invoices deleted."
      );
      setSelectedInvoiceIds([]);
      if (action === "send" || action === "paid") {
        await refreshInvoiceWorkspaceData();
      } else {
        await fetchInvoices();
      }
    } catch (error) {
      console.error(`Error running bulk ${action}:`, error);
      toast({
        title: `Failed to complete bulk ${action}`,
        description: `Failed to complete bulk ${action}`,
        variant: "error",
      });
    } finally {
      setBulkActionLabel(null);
    }
  };

  useEffect(() => {
    if (!successMessage) return;

    const timeoutId = window.setTimeout(() => {
      setSuccessMessage(null);
    }, 3500);

    return () => window.clearTimeout(timeoutId);
  }, [successMessage]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest("[data-invoice-actions]")) {
        setOpenActionsInvoiceId(null);
        setActionsMenuPosition(null);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  useEffect(() => {
    if (!openActionsInvoiceId) {
      return;
    }

    const handleViewportChange = () => {
      setOpenActionsInvoiceId(null);
      setActionsMenuPosition(null);
    };

    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [openActionsInvoiceId]);

  const toggleActionMenuForInvoice = (invoice: InvoiceRow, button: HTMLButtonElement) => {
    if (openActionsInvoiceId === invoice.id) {
      setOpenActionsInvoiceId(null);
      setActionsMenuPosition(null);
      return;
    }

    const rect = button.getBoundingClientRect();
    const estimatedMenuHeight = getInvoiceActionMenuHeight(invoice);
    const spaceBelow = window.innerHeight - rect.bottom - ACTION_MENU_VIEWPORT_PADDING;
    const shouldOpenAbove = spaceBelow < estimatedMenuHeight && rect.top > spaceBelow;
    const left = Math.min(
      Math.max(rect.right - ACTION_MENU_WIDTH, ACTION_MENU_VIEWPORT_PADDING),
      window.innerWidth - ACTION_MENU_WIDTH - ACTION_MENU_VIEWPORT_PADDING
    );
    const top = shouldOpenAbove
      ? Math.max(ACTION_MENU_VIEWPORT_PADDING, rect.top - estimatedMenuHeight - 8)
      : Math.min(
          rect.bottom + 8,
          window.innerHeight - estimatedMenuHeight - ACTION_MENU_VIEWPORT_PADDING
        );

    setOpenActionsInvoiceId(invoice.id);
    setActionsMenuPosition({
      top: Math.max(ACTION_MENU_VIEWPORT_PADDING, top),
      left,
    });
  };

  const renderActionMenu = (
    invoice: InvoiceRow,
    className?: string,
    buttonClassName?: string
  ) => (
    <div
      className={cn("relative", className)}
      data-invoice-actions
      onClick={(event) => event.stopPropagation()}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn("justify-center", buttonClassName ?? "w-[7rem]")}
        onClick={(event) => {
          event.stopPropagation();
          toggleActionMenuForInvoice(invoice, event.currentTarget);
        }}
      >
        <MoreHorizontal className="h-4 w-4" />
        More
      </Button>
      {openActionsInvoiceId === invoice.id && actionsMenuPosition ? createPortal(
        <div
          data-invoice-actions
          className="fixed z-50 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-700 dark:bg-slate-950"
          style={{
            top: actionsMenuPosition.top,
            left: actionsMenuPosition.left,
            maxHeight: `calc(100vh - ${ACTION_MENU_VIEWPORT_PADDING * 2}px)`,
            overflowY: "auto",
          }}
          onClick={(event) => event.stopPropagation()}
        >
          {invoice.status === "paid" ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start")}
              disabled={isUpdatingStatusId === invoice.id}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                void handleManualStatusChange(invoice.id, "unpaid");
              }}
            >
              <RotateCcw className="h-4 w-4" />
              {isUpdatingStatusId === invoice.id ? "Updating..." : "Mark Unpaid"}
            </button>
          ) : invoice.status === "cancelled" ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start")}
              disabled={isUpdatingStatusId === invoice.id}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                void handleManualStatusChange(invoice.id, "unpaid");
              }}
            >
              <RotateCcw className="h-4 w-4" />
              {isUpdatingStatusId === invoice.id ? "Updating..." : "Reopen Invoice"}
            </button>
          ) : invoice.status === "issued" || invoice.status === "sent" || invoice.status === "overdue" ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-200")}
              disabled={isUpdatingStatusId === invoice.id}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                void handleManualStatusChange(invoice.id, "paid");
              }}
            >
              <CheckCircle2 className="h-4 w-4" />
              {isUpdatingStatusId === invoice.id ? "Updating..." : "Mark Paid"}
            </button>
          ) : null}
          {invoice.status === "issued" || invoice.status === "sent" || invoice.status === "overdue" ? (
            <button
              type="button"
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "w-full justify-start text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              )}
              disabled={isUpdatingStatusId === invoice.id}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                setConfirmDialog({
                  title: "Cancel Invoice",
                  description: (
                    <>
                      Cancel invoice <strong>{invoice.invoiceNumber}</strong>? It will stay on
                      record, reminders and payment collection will stop, and the amount due will
                      be treated as {invoice.currency} 0.00 until you reopen it.
                    </>
                  ),
                  confirmLabel: "Cancel Invoice",
                  confirmVariant: "destructive",
                  onConfirm: () => {
                    setConfirmDialog(null);
                    void handleManualStatusChange(invoice.id, "cancelled");
                  },
                });
              }}
            >
              <CircleOff className="h-4 w-4" />
              Cancel Invoice
            </button>
          ) : null}
          {(invoice.status === "draft" || invoice.status === "issued") && hasInvoiceClientEmail(invoice) ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start")}
              disabled={isSchedulingId === invoice.id}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                openScheduleDialog(invoice);
              }}
            >
              <CalendarClock className="h-4 w-4" />
              {invoice.scheduledSendAt ? "Reschedule Send" : "Schedule Send"}
            </button>
          ) : null}
          {(invoice.status === "draft" || invoice.status === "issued") && invoice.scheduledSendAt ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start")}
              disabled={isSchedulingId === invoice.id}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                void handleClearScheduledInvoice(invoice.id);
              }}
            >
              <CalendarClock className="h-4 w-4" />
              {isSchedulingId === invoice.id ? "Updating..." : "Clear Schedule"}
            </button>
          ) : null}
          {invoice.status !== "draft" && invoice.status !== "cancelled" ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start")}
              disabled={isSendingTestId === invoice.id}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                void sendTestInvoiceEmail(invoice.id);
              }}
            >
              <Send className="h-4 w-4" />
              {isSendingTestId === invoice.id ? "Sending..." : "Send Test to Me"}
            </button>
          ) : null}
          {invoice.status === "draft" ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start")}
              disabled={isIssuingId === invoice.id}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                handleIssueInvoice(invoice.id);
              }}
            >
              <FileCheck2 className="h-4 w-4" />
              {isIssuingId === invoice.id ? "Creating..." : "Create Invoice"}
            </button>
          ) : null}
          <button
            type="button"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start")}
            onClick={() => {
              setOpenActionsInvoiceId(null);
              setActionsMenuPosition(null);
              handleOpenEdit(invoice);
            }}
          >
            <FilePenLine className="h-4 w-4" />
            {invoice.status === "draft" ? "Edit" : "Reopen"}
          </button>
          <button
            type="button"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start")}
            onClick={() => {
              setOpenActionsInvoiceId(null);
              setActionsMenuPosition(null);
              void handleDuplicateInvoice(invoice.id);
            }}
          >
            <Copy className="h-4 w-4" />
            Duplicate
          </button>
          {invoice.status === "draft" ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "w-full justify-start text-red-700 hover:bg-red-50 hover:text-red-800 dark:text-red-300 dark:hover:bg-red-950/40 dark:hover:text-red-200")}
              onClick={() => {
                setOpenActionsInvoiceId(null);
                setActionsMenuPosition(null);
                setDeleteTarget(invoice);
              }}
            >
              <Trash2 className="h-4 w-4" />
              Delete Draft
            </button>
          ) : null}
        </div>,
        document.body
      ) : null}
    </div>
  );

  if (isLoading) {
    return <InvoicesPageSkeleton />;
  }

  return (
    <div className="space-y-6">
      {loadError ? (
        <div className="rounded-md border border-red-200 bg-red-50/80 px-4 py-3 text-sm text-red-800 dark:border-red-900/70 dark:bg-red-950/35 dark:text-red-100">
          {loadError}
        </div>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold">Invoices</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Create invoices and manage their lifecycle.</p>
        </div>
        <BillingPlanChip
          billingStatus={billingStatus}
          onUpgrade={() => void openBillingCheckout()}
          onManageBilling={() => void openBillingPortal()}
          isSubmitting={isOpeningBilling}
        />
      </div>

      {successMessage ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/35 dark:text-emerald-100">
          {successMessage}
        </div>
      ) : null}

      <Card ref={createInvoiceRef}>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle>Create Invoice</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={() => setIsCreateFormOpen((current) => !current)}>
            {isCreateFormOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            {isCreateFormOpen ? "Close" : "Add New"}
          </Button>
        </CardHeader>
        {isCreateFormOpen ? (
          <CardContent>
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="client">Client</Label>
                    <Select id="client" value={clientId} onChange={(event) => setClientId(event.target.value)}>
                      <option value="">Select Client</option>
                      {clients.map((client) => (
                        <option key={client.id} value={client.id}>
                          {client.companyName || client.contactName || client.email || "Client"}
                        </option>
                      ))}
                    </Select>
                    {selectedClient?.preferredInvoiceCurrency === "EUR" ? (
                      <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">
                        This client is set for EUR invoices. Amounts entered here will be shown in EUR.
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="issueDate">Issue Date</Label>
                    <Input
                      id="issueDate"
                      type="date"
                      value={issueDate}
                      onChange={(event) => handleIssueDateChange(event.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="dueDate">Due Date</Label>
                    <Input
                      id="dueDate"
                      type="date"
                      value={dueDate}
                      onChange={(event) => {
                        setDueDate(event.target.value);
                        setDueDateManuallyEdited(true);
                      }}
                    />
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Prefilled from your {getBusinessPaymentTermDays(businessData)} day payment term. You can change it for this invoice.
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="subject">Subject</Label>
                  <Input
                    id="subject"
                    value={subject}
                    onChange={(event) => setSubject(event.target.value)}
                    placeholder="Optional project or invoice subject"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="notes">Message</Label>
                  <Textarea
                    id="notes"
                    rows={4}
                    value={notes}
                    onChange={(event) => {
                      setNotes(event.target.value);
                      setNotesManuallyEdited(true);
                    }}
                    placeholder="Add the greeting or message shown on the invoice"
                  />
                  {selectedClient ? (
                    <label className="flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={saveNotesAsClientDefault}
                        onChange={(event) => setSaveNotesAsClientDefault(event.target.checked)}
                        className="mt-1"
                      />
                      <span>
                        Use this message for future invoices for{" "}
                        {selectedClient.companyName || selectedClient.contactName || selectedClient.email}.
                      </span>
                    </label>
                  ) : null}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="paymentNote">Payment Note</Label>
                  <Textarea
                    id="paymentNote"
                    rows={4}
                    value={paymentNote}
                    onChange={(event) => {
                      setPaymentNote(event.target.value);
                      setPaymentNoteManuallyEdited(true);
                    }}
                    className="min-h-[112px] resize-y"
                    placeholder="Optional payment instructions shown on the invoice"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-1">
                      <Label>Line Items</Label>
                      {convertsInvoiceCurrency ? (
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                          Enter your normal prices in {lineItemEntryCurrency}. The final invoice for this
                          client will be converted to {invoiceCurrency}.
                        </p>
                      ) : null}
                    </div>
                    <Button asChild variant="outline" size="sm">
                      <Link href="/catalog">Service Catalog</Link>
                    </Button>
                  </div>

                  <div className="space-y-3 lg:hidden">
                    {lineItems.map((item, index) => (
                      <div
                        key={`${item.id ?? "new"}-${index}`}
                        className={cn(
                          "rounded-xl border bg-slate-50 p-4",
                          dragOverLineItemIndex === index ? "border-slate-400" : "border-slate-200"
                        )}
                        onDragOver={(event) => {
                          event.preventDefault();
                          if (draggedLineItemIndex !== null) {
                            setDragOverLineItemIndex(index);
                          }
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          handleLineItemDrop(index);
                        }}
                      >
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                              Line Item {index + 1}
                            </p>
                            <button
                              type="button"
                              draggable
                              className="rounded-md border border-slate-200 p-2 text-slate-500 hover:bg-white"
                              aria-label={`Drag line item ${index + 1}`}
                              onDragStart={() => handleLineItemDragStart(index)}
                              onDragEnd={handleLineItemDragEnd}
                            >
                              <GripVertical className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor={`description-${index}`}>Description</Label>
                            <ServiceDescriptionInput
                              id={`description-${index}`}
                              value={item.description}
                              placeholder="Description"
                              portfolioItems={portfolioItems}
                              currency={lineItemEntryCurrency}
                              onChange={(value) => updateLineItem(index, "description", value)}
                              onSelect={(portfolioItem) => applyPortfolioItemToLineItem(index, portfolioItem.id)}
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-2">
                              <Label htmlFor={`quantity-${index}`}>Qty</Label>
                              <Input
                                id={`quantity-${index}`}
                                type="number"
                                min={0.01}
                                step="0.01"
                                value={item.quantity}
                                onFocus={handleNumberInputFocus}
                                onBlur={(event) => {
                                  if (parseNumber(event.target.value) <= 0) {
                                    updateLineItem(index, "quantity", MIN_QUANTITY);
                                  }
                                }}
                                onChange={(event) =>
                                  updateLineItem(index, "quantity", Math.max(0, parseNumber(event.target.value)))
                                }
                              />
                            </div>

                            <div className="space-y-2">
                              <Label htmlFor={`unit-price-${index}`}>Unit Price ({lineItemEntryCurrency})</Label>
                              <Input
                                id={`unit-price-${index}`}
                                type="number"
                                min={0}
                                step="0.01"
                                value={item.unitPrice}
                                onFocus={handleNumberInputFocus}
                                onChange={(event) =>
                                  updateLineItem(index, "unitPrice", Math.max(0, parseNumber(event.target.value)))
                                }
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
                            <div className="space-y-2">
                              <Label htmlFor={`discount-type-${index}`}>Discount</Label>
                              <Select
                                id={`discount-type-${index}`}
                                value={item.discountType ?? "none"}
                                onChange={(event) => {
                                  const nextType = event.target.value as DiscountType;
                                  updateLineItem(index, "discountType", nextType);
                                  if (nextType === "none") {
                                    updateLineItem(index, "discountValue", 0);
                                  }
                                }}
                              >
                                <option value="none">No discount</option>
                                <option value="percentage">Percent %</option>
                                <option value="fixed">Fixed {lineItemEntryCurrency}</option>
                              </Select>
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor={`discount-value-${index}`}>Value</Label>
                              <Input
                                id={`discount-value-${index}`}
                                type="number"
                                min={0}
                                max={(item.discountType ?? "none") === "percentage" ? 100 : undefined}
                                step="0.01"
                                value={item.discountValue ?? 0}
                                disabled={(item.discountType ?? "none") === "none"}
                                onFocus={handleNumberInputFocus}
                                onChange={(event) =>
                                  updateLineItem(index, "discountValue", Math.max(0, parseNumber(event.target.value)))
                                }
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-2">
                              <Label htmlFor={`tax-rate-${index}`}>Tax %</Label>
                              <Select
                                id={`tax-rate-${index}`}
                                value={String(vatRegistered ? item.taxRate : 0)}
                                disabled={!vatRegistered}
                                onChange={(event) =>
                                  updateLineItem(index, "taxRate", Number(event.target.value))
                                }
                              >
                                {SWISS_VAT_RATE_OPTIONS.map((option) => (
                                  <option key={option.value} value={option.value}>
                                    {option.label}
                                  </option>
                                ))}
                              </Select>
                            </div>

                            <div className="space-y-2">
                              <Label>Line Total</Label>
                              <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium">
                                {lineItemEntryCurrency} {calculateLineNetAmount(item).toFixed(2)}
                              </div>
                            </div>
                          </div>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => removeLineItem(index)}
                            className="w-full"
                          >
                            <Trash2 className="h-4 w-4" />
                            Remove Line Item
                          </Button>
                        </div>
                      </div>
                    ))}

                    <Button type="button" variant="secondary" onClick={addLineItem} className="w-full justify-center">
                      <Plus className="h-4 w-4" />
                      Add Line Item
                    </Button>
                  </div>

                  <div className="hidden lg:block">
                    <div
                      className="grid items-center gap-x-2 border-b border-slate-200 px-1 py-3 text-sm font-medium text-slate-600 dark:border-slate-800 dark:text-slate-300"
                      style={{ gridTemplateColumns: LINE_ITEM_GRID_COLUMNS }}
                    >
                      <span className="col-start-2">Description</span>
                      <span className="col-start-3">Qty</span>
                      <span className="col-start-4">Unit Price ({lineItemEntryCurrency})</span>
                      <span className="col-start-5">Discount</span>
                      <span className="col-start-6">Tax %</span>
                      <span className="col-start-7">Line Total</span>
                    </div>

                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {lineItems.map((item, index) => (
                        <div
                          key={`${item.id ?? "new"}-${index}`}
                          className={cn(
                            "grid items-center gap-x-2 px-1 py-4",
                            dragOverLineItemIndex === index ? "bg-slate-50" : undefined
                          )}
                          style={{ gridTemplateColumns: LINE_ITEM_GRID_COLUMNS }}
                          onDragOver={(event) => {
                            event.preventDefault();
                            if (draggedLineItemIndex !== null) {
                              setDragOverLineItemIndex(index);
                            }
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            handleLineItemDrop(index);
                          }}
                        >
                          <button
                            type="button"
                            draggable
                            className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                            aria-label={`Drag line item ${index + 1}`}
                            onDragStart={() => handleLineItemDragStart(index)}
                            onDragEnd={handleLineItemDragEnd}
                          >
                            <GripVertical className="h-4 w-4" />
                          </button>
                          <ServiceDescriptionInput
                            value={item.description}
                            placeholder="Description"
                            portfolioItems={portfolioItems}
                            currency={lineItemEntryCurrency}
                            onChange={(value) => updateLineItem(index, "description", value)}
                            onSelect={(portfolioItem) => applyPortfolioItemToLineItem(index, portfolioItem.id)}
                          />
                          <Input
                            type="number"
                            min={0.01}
                            step="0.01"
                            value={item.quantity}
                            onFocus={handleNumberInputFocus}
                            onBlur={(event) => {
                              if (parseNumber(event.target.value) <= 0) {
                                updateLineItem(index, "quantity", MIN_QUANTITY);
                              }
                            }}
                            onChange={(event) =>
                              updateLineItem(index, "quantity", Math.max(0, parseNumber(event.target.value)))
                            }
                          />
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={item.unitPrice}
                            onFocus={handleNumberInputFocus}
                            onChange={(event) =>
                              updateLineItem(index, "unitPrice", Math.max(0, parseNumber(event.target.value)))
                            }
                          />
                          <div className="grid grid-cols-[minmax(0,1fr)_3.75rem] gap-1">
                            <Select
                              value={item.discountType ?? "none"}
                              onChange={(event) => {
                                const nextType = event.target.value as DiscountType;
                                updateLineItem(index, "discountType", nextType);
                                if (nextType === "none") {
                                  updateLineItem(index, "discountValue", 0);
                                }
                              }}
                            >
                              <option value="none">None</option>
                              <option value="percentage">%</option>
                              <option value="fixed">{lineItemEntryCurrency}</option>
                            </Select>
                            <Input
                              type="number"
                              min={0}
                              max={(item.discountType ?? "none") === "percentage" ? 100 : undefined}
                              step="0.01"
                              value={item.discountValue ?? 0}
                              disabled={(item.discountType ?? "none") === "none"}
                              onFocus={handleNumberInputFocus}
                              onChange={(event) =>
                                updateLineItem(index, "discountValue", Math.max(0, parseNumber(event.target.value)))
                              }
                            />
                          </div>
                          <Select
                            value={String(vatRegistered ? item.taxRate : 0)}
                            disabled={!vatRegistered}
                            onChange={(event) =>
                              updateLineItem(index, "taxRate", Number(event.target.value))
                            }
                          >
                            {SWISS_VAT_RATE_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </Select>
                          <span className="text-sm">
                            {lineItemEntryCurrency} {calculateLineNetAmount(item).toFixed(2)}
                          </span>
                          <Button variant="ghost" size="icon" onClick={() => removeLineItem(index)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                    </div>

                    <Button type="button" variant="secondary" onClick={addLineItem} className="mt-4 justify-start">
                      <Plus className="h-4 w-4" />
                      Add Line Item
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
                  <div className="space-y-2">
                    <Label htmlFor="invoice-discount-type">Invoice discount</Label>
                    <Select
                      id="invoice-discount-type"
                      value={discountType}
                      onChange={(event) => {
                        const nextType = event.target.value as DiscountType;
                        setDiscountType(nextType);
                        if (nextType === "none") {
                          setDiscountValue(0);
                        }
                      }}
                    >
                      <option value="none">No full-bill discount</option>
                      <option value="percentage">Percent %</option>
                      <option value="fixed">Fixed {lineItemEntryCurrency}</option>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="invoice-discount-value">Value</Label>
                    <Input
                      id="invoice-discount-value"
                      type="number"
                      min={0}
                      max={discountType === "percentage" ? 100 : undefined}
                      step="0.01"
                      value={discountValue}
                      disabled={discountType === "none"}
                      onFocus={handleNumberInputFocus}
                      onChange={(event) => setDiscountValue(Math.max(0, parseNumber(event.target.value)))}
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button onClick={handleCreateInvoice} disabled={isCreating} className="min-w-[10rem] max-md:w-full">
                    {isCreating ? "Saving..." : "Next: Preview"}
                  </Button>
                </div>
              </div>

              <InvoiceCreateSidebar
                client={selectedClient}
                issueDate={issueDate}
                dueDate={dueDate}
                currency={lineItemEntryCurrency}
                targetCurrency={convertsInvoiceCurrency ? invoiceCurrency : undefined}
                subtotal={totals.subtotal}
                taxAmount={totals.taxAmount}
                totalAmount={totals.totalAmount}
                grossSubtotal={totals.grossSubtotal}
                discountAmount={totals.discountAmount}
                vatLabel={vatLabel}
              />
            </div>
          </CardContent>
        ) : null}
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div className="space-y-2">
            <CardTitle>Invoices</CardTitle>
            {activeFilterLabel ? (
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 dark:border-slate-800 dark:bg-slate-950/60">
                  Filter: {activeFilterLabel}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => router.push(searchQuery ? `/invoices?q=${encodeURIComponent(searchQuery)}` : "/invoices")}
                >
                  Clear filter
                </Button>
              </div>
            ) : null}
          </div>
          <div className="hidden md:flex flex-wrap gap-2">
            <Button asChild size="sm" variant={statusFilter === "created-not-sent" ? "default" : "outline"}>
              <Link href="/invoices?status=created-not-sent">Created, not sent</Link>
            </Button>
            <Button asChild size="sm" variant={statusFilter === "needs-action" ? "default" : "outline"}>
              <Link href="/invoices?status=needs-action">Needs Action</Link>
            </Button>
            <Button asChild size="sm" variant={statusFilter === "awaiting-payment" ? "default" : "outline"}>
              <Link href="/invoices?status=awaiting-payment">Awaiting Payment</Link>
            </Button>
            <Button asChild size="sm" variant={statusFilter === "paid-recently" ? "default" : "outline"}>
              <Link href="/invoices?status=paid-recently">Paid Recently</Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {selectedInvoiceIds.length > 0 ? (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
              <p className="text-sm text-slate-700 dark:text-slate-300">{selectedInvoiceIds.length} selected</p>
              <Button size="sm" variant="outline" onClick={() => handleBulkAction("send")} disabled={bulkActionLabel !== null}>
                {bulkActionLabel === "send" ? "Sending..." : "Send"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => handleBulkAction("paid")} disabled={bulkActionLabel !== null}>
                {bulkActionLabel === "paid" ? "Updating..." : "Mark Paid"}
              </Button>
              <Button size="sm" variant="outline" onClick={handleExportSelected} disabled={bulkActionLabel !== null}>
                Export CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => handleBulkAction("delete")} disabled={bulkActionLabel !== null} className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800">
                {bulkActionLabel === "delete" ? "Deleting..." : "Delete Drafts"}
              </Button>
            </div>
          ) : null}
          {invoices.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-slate-200 bg-slate-50 px-6 py-10 text-center dark:border-slate-800 dark:bg-slate-950/60">
              <p className="text-base font-medium text-slate-900 dark:text-slate-100">No invoices yet</p>
              <p className="text-sm text-slate-600 dark:text-slate-300">Create your first invoice to start billing clients.</p>
              <Button
                onClick={() => {
                  setIsCreateFormOpen(true);
                  createInvoiceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                Start Invoice
              </Button>
            </div>
          ) : filteredInvoices.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-6 py-10 text-center dark:border-slate-800 dark:bg-slate-950/60">
              <p className="text-base font-medium text-slate-900 dark:text-slate-100">No invoices match your search</p>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Try a different term for invoice number, client, status, or currency.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {activeFilterLabel ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => router.push(searchQuery ? `/invoices?q=${encodeURIComponent(searchQuery)}` : "/invoices")}
                  >
                    Clear Filter
                  </Button>
                ) : null}
                <Button
                  type="button"
                  onClick={() => {
                    setIsCreateFormOpen(true);
                    createInvoiceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                >
                  Start Invoice
                </Button>
              </div>
            </div>
          ) : (
            <>
            <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label="Select all visible invoices"
                    />
                  </TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Invoice Number</TableHead>
                  <TableHead>Client</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredInvoices.map((invoice) => (
                  <TableRow
                    key={invoice.id}
                    className="cursor-pointer"
                    role="link"
                    tabIndex={0}
                    onClick={() => handleOpenInvoice(invoice.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        handleOpenInvoice(invoice.id);
                      }
                    }}
                  >
                    <TableCell>
                      <input
                        type="checkbox"
                        checked={selectedInvoiceIds.includes(invoice.id)}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => toggleInvoiceSelection(invoice.id)}
                        aria-label={`Select ${invoice.invoiceNumber}`}
                      />
                    </TableCell>
                    <TableCell>{formatShortDate(invoice.issueDate)}</TableCell>
                    <TableCell>{invoice.invoiceNumber}</TableCell>
                    <TableCell>{getInvoiceClientName(invoice)}</TableCell>
                    <TableCell>{renderInvoiceAmount(invoice)}</TableCell>
                    <TableCell>
                      <div className="space-y-1.5">
                        {renderInvoiceStatusBadges(invoice)}
                        {invoice.status === "issued" && !invoice.scheduledSendAt ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Not emailed yet
                          </p>
                        ) : null}
                        {invoice.status === "issued" && !hasInvoiceClientEmail(invoice) ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            No email saved
                          </p>
                        ) : null}
                        {(invoice.status === "draft" || invoice.status === "issued") && invoice.scheduledSendAt ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Sends {formatShortDate(invoice.scheduledSendAt)}
                            {invoice.scheduledSendFailure ? ` - ${invoice.scheduledSendFailure}` : ""}
                          </p>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="grid grid-cols-[8.5rem_7rem] gap-2">
                        {invoice.status === "draft" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-[8.5rem] justify-start"
                            disabled={isIssuingId === invoice.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              handleIssueInvoice(invoice.id);
                            }}
                          >
                            <FileCheck2 className="h-4 w-4" />
                            {isIssuingId === invoice.id ? "Creating..." : "Create"}
                          </Button>
                        ) : invoice.status === "issued" && hasInvoiceClientEmail(invoice) ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-[8.5rem] justify-start"
                            disabled={isSendingId === invoice.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleSendInvoice(invoice.id);
                            }}
                          >
                            <Send className="h-4 w-4" />
                            {isSendingId === invoice.id ? "Sending..." : "Send"}
                          </Button>
                        ) : invoice.status === "paid" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-[8.5rem] justify-start"
                            disabled={isSendingId === invoice.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleSendInvoice(invoice.id);
                            }}
                          >
                            <Send className="h-4 w-4" />
                            {isSendingId === invoice.id
                              ? "Sending..."
                              : invoice.status === "paid"
                                ? "Send Paid"
                                : "Send"}
                          </Button>
                        ) : invoice.status === "sent" || invoice.status === "overdue" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-[8.5rem] justify-start"
                            disabled={isSendingReminderId === invoice.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleSendReminder(invoice.id);
                            }}
                          >
                            <BellRing className="h-4 w-4" />
                            {isSendingReminderId === invoice.id ? "Sending..." : "Reminder"}
                          </Button>
                        ) : (
                          <div className="h-9 w-[8.5rem]" />
                        )}
                        {renderActionMenu(invoice, undefined, "w-[8.5rem]")}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </div>

            <div className="space-y-3 md:hidden">
              {filteredInvoices.map((invoice) => (
                <div
                  key={invoice.id}
                  className="cursor-pointer rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/80"
                  role="link"
                  tabIndex={0}
                  onClick={() => handleOpenInvoice(invoice.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleOpenInvoice(invoice.id);
                    }
                  }}
                >
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedInvoiceIds.includes(invoice.id)}
                          onClick={(event) => event.stopPropagation()}
                          onChange={() => toggleInvoiceSelection(invoice.id)}
                          aria-label={`Select ${invoice.invoiceNumber}`}
                        />
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{invoice.invoiceNumber}</p>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{formatShortDate(invoice.issueDate)}</p>
                      <p className="text-sm text-slate-600 dark:text-slate-300">{getInvoiceClientName(invoice)}</p>
                      <div className="text-sm text-slate-600 dark:text-slate-300">
                        {renderInvoiceAmount(invoice)}
                      </div>
                    </div>
                    {renderInvoiceStatusBadges(invoice)}
                  </div>

                  {(invoice.status === "draft" || invoice.status === "issued") && invoice.scheduledSendAt ? (
                    <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                      Sends {formatShortDate(invoice.scheduledSendAt)}
                      {invoice.scheduledSendFailure ? ` - ${invoice.scheduledSendFailure}` : ""}
                    </div>
                  ) : null}
                  {invoice.status === "issued" && !invoice.scheduledSendAt ? (
                    <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                      {hasInvoiceClientEmail(invoice)
                        ? "Created, not emailed yet."
                        : "No email saved. Download or deliver manually."}
                    </div>
                  ) : null}

                  <div className="grid grid-cols-2 gap-2">
                    {invoice.status === "draft" ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isIssuingId === invoice.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleIssueInvoice(invoice.id);
                        }}
                        className="col-span-2"
                      >
                        <FileCheck2 className="h-4 w-4" />
                        {isIssuingId === invoice.id ? "Creating..." : "Create Invoice"}
                      </Button>
                    ) : invoice.status === "issued" && hasInvoiceClientEmail(invoice) ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isSendingId === invoice.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleSendInvoice(invoice.id);
                        }}
                        className="col-span-2"
                      >
                        <Send className="h-4 w-4" />
                        {isSendingId === invoice.id ? "Sending..." : "Send Invoice"}
                      </Button>
                    ) : invoice.status === "paid" && hasInvoiceClientEmail(invoice) ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isSendingId === invoice.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleSendInvoice(invoice.id);
                        }}
                        className="col-span-2"
                      >
                        <Send className="h-4 w-4" />
                        {isSendingId === invoice.id
                          ? "Sending..."
                          : invoice.status === "paid"
                            ? "Send Paid"
                            : "Send"}
                      </Button>
                    ) : (invoice.status === "sent" || invoice.status === "overdue") && hasInvoiceClientEmail(invoice) ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isSendingReminderId === invoice.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleSendReminder(invoice.id);
                        }}
                        className="col-span-2"
                      >
                        <BellRing className="h-4 w-4" />
                        {isSendingReminderId === invoice.id ? "Sending..." : "Reminder"}
                      </Button>
                    ) : invoice.status === "issued" || invoice.status === "sent" || invoice.status === "overdue" || invoice.status === "paid" ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleOpenInvoice(invoice.id);
                        }}
                        className="col-span-2"
                      >
                        <Eye className="h-4 w-4" />
                        Open / Download
                      </Button>
                    ) : (
                      <div className="col-span-2">{renderActionMenu(invoice, "w-full", "w-full")}</div>
                    )}
                    {invoice.status === "draft" || invoice.status === "issued" || invoice.status === "sent" || invoice.status === "overdue" || invoice.status === "paid" ? (
                      <div className="col-span-2">{renderActionMenu(invoice, "w-full", "w-full")}</div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Draft</DialogTitle>
            <DialogDescription>
              Delete draft invoice <strong>{deleteTarget?.invoiceNumber}</strong>? This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={isDeleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDeleteInvoice} disabled={isDeleting}>
              {isDeleting ? "Deleting..." : "Delete Draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(scheduleTarget)} onOpenChange={(open) => !open && setScheduleTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule Invoice Send</DialogTitle>
            <DialogDescription>
              Choose when the final invoice should be emailed to the client.
              {scheduleTarget?.status === "draft"
                ? " If this is still a draft on the selected date, Sierra Invoices will create the official invoice first, then send it."
                : " This invoice already has its official number, so only the email send is scheduled."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="scheduled-send-date">Send final invoice on</Label>
            <Input
              id="scheduled-send-date"
              type="date"
              min={getTodayDateInputValue()}
              value={scheduleDate}
              onChange={(event) => setScheduleDate(event.target.value)}
            />
            <p className="text-sm text-slate-500 dark:text-slate-400">
              On the selected date, the final invoice will be sent to the client.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setScheduleTarget(null)} disabled={isSchedulingId !== null}>
              Cancel
            </Button>
            <Button onClick={handleScheduleInvoice} disabled={!scheduleDate || isSchedulingId !== null}>
              {isSchedulingId ? "Scheduling..." : "Schedule Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(confirmDialog)}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmDialog(null);
          }
        }}
        title={confirmDialog?.title ?? ""}
        description={confirmDialog?.description ?? ""}
        confirmLabel={confirmDialog?.confirmLabel}
        confirmVariant={confirmDialog?.confirmVariant}
        onConfirm={() => confirmDialog?.onConfirm()}
      />

      <UpgradeDialog
        open={Boolean(billingLimitDetails)}
        onOpenChange={(open) => {
          if (!open) {
            setBillingLimitDetails(null);
          }
        }}
        details={billingLimitDetails}
        onUpgrade={() => void openBillingCheckout()}
        onManageBilling={billingLimitDetails?.portalAvailable ? () => void openBillingPortal() : undefined}
        isSubmitting={isOpeningBilling}
      />
    </div>
  );
}

export default function InvoicePage() {
  return (
    <Suspense fallback={<div>Loading invoices...</div>}>
      <InvoicePageContent />
    </Suspense>
  );
}
