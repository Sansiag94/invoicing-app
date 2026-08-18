"use client";

import Link from "next/link";
import { FocusEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Banknote, BellRing, CalendarClock, CheckCircle2, CircleOff, Copy, Download, Eye, FileCheck2, GripVertical, PencilLine, Plus, RotateCcw, Send, Trash2 } from "lucide-react";
import UpgradeDialog from "@/components/billing/UpgradeDialog";
import InvoiceAttachmentsPanel from "@/components/invoices/InvoiceAttachmentsPanel";
import InvoiceDraftMoreMenu from "@/components/invoices/InvoiceDraftMoreMenu";
import { arrayMove } from "@/lib/arrayMove";
import { getBillingLimitDetails } from "@/lib/billingClient";
import { calculateInvoiceTotals, calculateLineNetAmount, getInvoiceVatLabel } from "@/lib/invoice";
import { buildInvoicePdfFilename } from "@/lib/pdfFilename";
import { BillingLimitDetails, DiscountType, InvoiceAttachmentRecord, InvoiceDetails, LineItemData, PortfolioItemRecord } from "@/lib/types";
import {
  isSupportedSwissVatRate,
  SWISS_VAT_RATES,
} from "@/lib/vat";
import { authenticatedFetch } from "@/utils/authenticatedFetch";
import { getDefaultDueDate, getTodayDateInputValue, toDateInputValue } from "@/lib/invoiceDates";
import { getSettledPaymentAmount } from "@/lib/payments";
import ServiceDescriptionInput from "@/components/invoices/ServiceDescriptionInput";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import ConfirmDialog from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

function parseNumberInput(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const MIN_QUANTITY = 0.01;
const SWISS_VAT_RATE_OPTIONS = SWISS_VAT_RATES.map((rate) => ({
  value: String(rate),
  label: `${rate}%`,
}));

function handleNumberInputFocus(event: FocusEvent<HTMLInputElement>) {
  event.target.select();
}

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

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString();
}

function formatMoney(value: number): string {
  return value.toFixed(2);
}

function formatEventLabel(type: string): string {
  switch (type) {
    case "created":
      return "Created";
    case "edited":
      return "Edited";
    case "issued":
      return "Created";
    case "sent":
      return "Sent";
    case "reminder_sent":
      return "Reminder sent";
    case "viewed":
      return "Viewed online";
    case "paid":
      return "Paid";
    case "cancelled":
      return "Cancelled";
    case "cancellation_note":
      return "Cancellation note";
    case "payment_review":
      return "Payment review";
    case "payment_recorded":
      return "Payment recorded";
    case "reopened":
      return "Reopened";
    case "duplicated":
      return "Duplicated";
    case "scheduled_send":
      return "Scheduled send";
    case "scheduled_send_cancelled":
      return "Schedule cleared";
    case "scheduled_send_failed":
      return "Scheduled send failed";
    case "test_email_sent":
      return "Test email sent";
    default:
      return type;
  }
}

function formatPaymentProvider(provider: string, reference: string | null): string {
  if (provider === "stripe") return "Paid via Stripe";
  if (reference === "manual-status") return "Marked paid manually";
  if (provider === "twint") return "TWINT payment";
  if (provider === "cash") return "Cash payment";
  if (provider === "revolut") return "Revolut payment";
  if (provider === "other") return "Other payment";
  return "Bank transfer payment";
}

export default function InvoiceDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = params?.id;
  const shouldStartEditing = searchParams.get("mode") === "edit";
  const [invoice, setInvoice] = useState<InvoiceDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [isIssuing, setIsIssuing] = useState(false);
  const [isSendingReminder, setIsSendingReminder] = useState(false);
  const [isDuplicating, setIsDuplicating] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showReopenEditDialog, setShowReopenEditDialog] = useState(false);
  const [showIssueConfirmDialog, setShowIssueConfirmDialog] = useState(false);
  const [showScheduleDialog, setShowScheduleDialog] = useState(false);
  const [showReminderConfirmDialog, setShowReminderConfirmDialog] = useState(false);
  const [showCancelConfirmDialog, setShowCancelConfirmDialog] = useState(false);
  const [cancellationReason, setCancellationReason] = useState("");
  const [isSavingCancellationReason, setIsSavingCancellationReason] = useState(false);
  const [showRecordPaymentDialog, setShowRecordPaymentDialog] = useState(false);
  const [showPreviewDialog, setShowPreviewDialog] = useState(false);
  const [billingLimitDetails, setBillingLimitDetails] = useState<BillingLimitDetails | null>(null);
  const [isOpeningBilling, setIsOpeningBilling] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isRecordingPayment, setIsRecordingPayment] = useState(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [previewLoadError, setPreviewLoadError] = useState<string | null>(null);
  const [previewUsesNativeViewer, setPreviewUsesNativeViewer] = useState(false);
  const { toast } = useToast();

  const [issueDate, setIssueDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [subject, setSubject] = useState("");
  const [discountType, setDiscountType] = useState<DiscountType>("none");
  const [discountValue, setDiscountValue] = useState(0);
  const [notes, setNotes] = useState("");
  const [saveNotesAsClientDefault, setSaveNotesAsClientDefault] = useState(false);
  const [paymentNote, setPaymentNote] = useState("");
  const [recordPaymentAmount, setRecordPaymentAmount] = useState("");
  const [scheduledSendDate, setScheduledSendDate] = useState("");
  const [isSchedulingSend, setIsSchedulingSend] = useState(false);
  const [recordPaymentProvider, setRecordPaymentProvider] = useState("bank_transfer");
  const [recordPaymentPaidAt, setRecordPaymentPaidAt] = useState(getTodayDateInputValue());
  const [recordPaymentNote, setRecordPaymentNote] = useState("");
  const [lineItems, setLineItems] = useState<LineItemData[]>([]);
  const [portfolioItems, setPortfolioItems] = useState<PortfolioItemRecord[]>([]);
  const [draggedLineItemIndex, setDraggedLineItemIndex] = useState<number | null>(null);
  const [dragOverLineItemIndex, setDragOverLineItemIndex] = useState<number | null>(null);

  const editedTotals = useMemo(
    () => calculateInvoiceTotals(lineItems, { discountType, discountValue }),
    [discountType, discountValue, lineItems]
  );
  const vatLabel = useMemo(
    () => getInvoiceVatLabel(isEditing ? lineItems : invoice?.lineItems ?? []),
    [invoice?.lineItems, isEditing, lineItems]
  );
  const billingReturnPath = id ? `/invoices/${id}` : "/invoices";
  const vatRegistered = Boolean(invoice?.business.vatRegistered);
  const invoiceCurrency = invoice?.currency ?? "CHF";

  function handleBillingLimitResponse(payload: { code?: string; details?: unknown }): boolean {
    const details = getBillingLimitDetails(payload);
    if (!details) {
      return false;
    }

    setBillingLimitDetails(details);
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
          returnPath: billingReturnPath,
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
          returnPath: billingReturnPath,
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

  const handleIssueDateChange = (nextIssueDate: string) => {
    setIssueDate(nextIssueDate);
    setDueDate(getDefaultDueDate(nextIssueDate, invoice?.business.defaultPaymentTermDays));
  };

  function loadInvoiceIntoForm(dataInvoice: InvoiceDetails) {
    setIssueDate(toDateInputValue(dataInvoice.issueDate));
    setDueDate(toDateInputValue(dataInvoice.dueDate));
    setSubject(dataInvoice.subject ?? "");
    setDiscountType(dataInvoice.discountType ?? "none");
    setDiscountValue(dataInvoice.discountValue ?? 0);
    setNotes(dataInvoice.notes ?? "");
    setSaveNotesAsClientDefault(false);
    setPaymentNote(dataInvoice.paymentNote ?? "");
    setCancellationReason(dataInvoice.cancellationReason ?? "");
    setLineItems(
      dataInvoice.lineItems.map((item) => ({
        id: item.id,
        position: item.position,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        taxRate: item.taxRate,
        discountType: item.discountType ?? "none",
        discountValue: item.discountValue ?? 0,
      }))
    );
  }

  const fetchInvoice = useCallback(async (invoiceId: string) => {
    const response = await authenticatedFetch(`/api/invoices/${invoiceId}`);
    const dataInvoice = (await response.json()) as InvoiceDetails | { error?: string };

    if (!response.ok || ("error" in dataInvoice && dataInvoice.error)) {
      throw new Error(("error" in dataInvoice ? dataInvoice.error : null) ?? "Failed to load invoice");
    }

    const safeInvoice = dataInvoice as InvoiceDetails;
    setInvoice(safeInvoice);
    loadInvoiceIntoForm(safeInvoice);
  }, []);

  const fetchPortfolioItems = useCallback(async () => {
    const response = await authenticatedFetch("/api/portfolio-items");
    const data = (await response.json()) as PortfolioItemRecord[] | { error?: string };

    if (!response.ok || ("error" in data && data.error)) {
      throw new Error(("error" in data ? data.error : null) ?? "Failed to load saved services");
    }

    setPortfolioItems(Array.isArray(data) ? data : []);
  }, []);

  useEffect(() => {
    if (!id) return;

    let mounted = true;

    (async () => {
      try {
        setIsLoading(true);
        setLoadError(null);
        await fetchInvoice(id);
        fetchPortfolioItems().catch((error) => {
          console.error("Error fetching saved services:", error);
        });
      } catch (error) {
        console.error("Error fetching invoice:", error);
        if (mounted) {
          setInvoice(null);
          setLoadError("Unable to load this invoice.");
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
  }, [fetchInvoice, fetchPortfolioItems, id]);

  useEffect(() => {
    if (vatRegistered) {
      return;
    }

    setLineItems((current) =>
      current.map((item) => (item.taxRate === 0 ? item : { ...item, taxRate: 0 }))
    );
  }, [vatRegistered]);

  useEffect(() => {
    if (!successMessage) return;
    const timeoutId = window.setTimeout(() => setSuccessMessage(null), 3000);
    return () => window.clearTimeout(timeoutId);
  }, [successMessage]);

  useEffect(() => {
    setIsEditing(shouldStartEditing);
  }, [shouldStartEditing]);

  useEffect(() => {
    return () => {
      if (previewPdfUrl) {
        window.URL.revokeObjectURL(previewPdfUrl);
      }
    };
  }, [previewPdfUrl]);

  const createPdfObjectUrl = async () => {
    if (!invoice) {
      return null;
    }

    const response = await authenticatedFetch(`/api/invoices/${invoice.id}/pdf`);
    if (!response.ok) {
      const result = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(result?.error ?? "Failed to load invoice preview");
    }

    const pdfBlob = await response.blob();
    return window.URL.createObjectURL(pdfBlob);
  };

  const replacePreviewPdfUrl = (nextUrl: string | null) => {
    setPreviewPdfUrl((currentUrl) => {
      if (currentUrl && currentUrl !== nextUrl) {
        window.URL.revokeObjectURL(currentUrl);
      }

      return nextUrl;
    });
  };

  const closePreviewDialog = () => {
    setShowPreviewDialog(false);
    setPreviewLoadError(null);
    setPreviewUsesNativeViewer(false);
    replacePreviewPdfUrl(null);
  };

  const handleOpenPdfPreview = async () => {
    if (!invoice || isPreviewLoading) {
      return;
    }

    const isSmallScreen = window.matchMedia("(max-width: 767px)").matches;
    const previewWindow = isSmallScreen ? window.open("about:blank", "_blank") : null;

    if (previewWindow) {
      previewWindow.document.title = "Loading invoice preview";
      previewWindow.document.body.innerHTML =
        '<p style="font-family: system-ui, sans-serif; padding: 24px;">Loading invoice preview...</p>';
    }

    try {
      setIsPreviewLoading(true);
      setPreviewLoadError(null);
      setPreviewUsesNativeViewer(isSmallScreen);

      const nextUrl = await createPdfObjectUrl();
      if (!nextUrl) {
        return;
      }

      replacePreviewPdfUrl(nextUrl);

      if (isSmallScreen && previewWindow) {
        previewWindow.opener = null;
        previewWindow.location.href = nextUrl;
        return;
      }

      setShowPreviewDialog(true);
    } catch (error) {
      console.error("Error loading invoice preview:", error);
      if (previewWindow) {
        previewWindow.close();
      }
      const message = error instanceof Error ? error.message : "Failed to load invoice preview";
      setPreviewLoadError(message);
      setShowPreviewDialog(true);
      toast({
        title: "Failed to load preview",
        description: message,
        variant: "error",
      });
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!invoice) {
      return;
    }

    try {
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/pdf`);
      if (!response.ok) {
        const result = (await response.json()) as { error?: string };
        toast({
          title: "Failed to download PDF",
          description: result?.error ?? "Failed to download PDF",
          variant: "error",
        });
        return;
      }

      const pdfBlob = await response.blob();
      const downloadUrl = window.URL.createObjectURL(pdfBlob);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = buildInvoicePdfFilename(invoice.invoiceNumber);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(downloadUrl);
    } catch (error) {
      console.error("Error downloading PDF:", error);
      toast({
        title: "Failed to download PDF",
        description: "Failed to download PDF",
        variant: "error",
      });
    }
  };

  const sendInvoiceNow = async () => {
    if (!invoice) {
      return;
    }

    try {
      setIsSending(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/send`, {
        method: "POST",
      });
      const result = (await response.json()) as {
        message?: string;
        status?: InvoiceDetails["status"];
        invoiceNumber?: string;
        error?: string;
        code?: string;
        details?: unknown;
      };

      if (!response.ok) {
        if (handleBillingLimitResponse(result)) {
          return;
        }

        toast({
          title: "Failed to send invoice",
          description: result?.error ?? "Failed to send invoice",
          variant: "error",
        });
        return;
      }

      setInvoice((current) =>
        current
          ? {
              ...current,
              status: result.status ?? (current.status === "paid" ? "paid" : "sent"),
              invoiceNumber: result.invoiceNumber ?? current.invoiceNumber,
            }
          : current
      );
      setSuccessMessage(result?.message ?? "Invoice sent");
    } catch (error) {
      console.error("Error sending invoice:", error);
      toast({
        title: "Failed to send invoice",
        description: "Failed to send invoice",
        variant: "error",
      });
    } finally {
      setIsSending(false);
    }
  };

  const sendTestInvoiceEmail = async () => {
    if (!invoice) {
      return;
    }

    try {
      setIsSendingTest(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/send-test`, {
        method: "POST",
      });
      const result = (await response.json()) as {
        message?: string;
        clientEmail?: string;
        error?: string;
      };

      if (!response.ok) {
        toast({
          title: "Failed to send test email",
          description: result?.error ?? "Failed to send test email",
          variant: "error",
        });
        return;
      }

      setSuccessMessage(`Test email sent to ${result.clientEmail ?? "your account email"}.`);
      await fetchInvoice(invoice.id);
    } catch (error) {
      console.error("Error sending test invoice email:", error);
      toast({
        title: "Failed to send test email",
        description: "Failed to send test email",
        variant: "error",
      });
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleSendInvoice = () => {
    if (!invoice) {
      return;
    }

    if (invoice.status === "draft") {
      toast({
        title: "Create invoice before sending",
        description: "Drafts need an official invoice number before the final version can be emailed.",
        variant: "error",
      });
      return;
    }

    void sendInvoiceNow();
  };

  const issueInvoiceNow = async () => {
    if (!invoice) {
      return;
    }

    try {
      setIsIssuing(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/issue`, {
        method: "POST",
      });
      const result = (await response.json()) as {
        message?: string;
        status?: InvoiceDetails["status"];
        invoiceNumber?: string;
        error?: string;
        code?: string;
        details?: unknown;
      };

      if (!response.ok) {
        if (handleBillingLimitResponse(result)) {
          return;
        }

        toast({
          title: "Failed to issue invoice",
          description: result?.error ?? "Failed to issue invoice",
          variant: "error",
        });
        return;
      }

      setInvoice((current) =>
        current
          ? {
              ...current,
              status: result.status ?? "issued",
              invoiceNumber: result.invoiceNumber ?? current.invoiceNumber,
              scheduledSendAt: null,
              scheduledSendFailure: null,
            }
          : current
      );
      setSuccessMessage(result?.message ?? "Invoice created. Next: send it now, schedule it, or download the PDF.");
      await fetchInvoice(invoice.id);
    } catch (error) {
      console.error("Error issuing invoice:", error);
      toast({
        title: "Failed to issue invoice",
        description: "Failed to issue invoice",
        variant: "error",
      });
    } finally {
      setIsIssuing(false);
    }
  };

  const handleIssueInvoice = () => {
    if (!invoice || invoice.status !== "draft") {
      return;
    }

    setShowIssueConfirmDialog(true);
  };

  const openScheduleDialog = () => {
    if (!invoice) return;
    setScheduledSendDate(
      invoice.scheduledSendAt ? toDateInputValue(invoice.scheduledSendAt) : getTodayDateInputValue()
    );
    setShowScheduleDialog(true);
  };

  const scheduleInvoiceSend = async () => {
    if (!invoice || !scheduledSendDate) return;

    setIsSchedulingSend(true);
    try {
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/schedule-send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ scheduledSendDate }),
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

      setShowScheduleDialog(false);
      setSuccessMessage(result.message ?? "Invoice scheduled.");
      await fetchInvoice(invoice.id);
    } catch (error) {
      console.error("Error scheduling invoice:", error);
      toast({
        title: "Unable to schedule invoice",
        description: "Unable to schedule invoice",
        variant: "error",
      });
    } finally {
      setIsSchedulingSend(false);
    }
  };

  const clearScheduledInvoiceSend = async () => {
    if (!invoice) return;

    setIsSchedulingSend(true);
    try {
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/schedule-send`, {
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
      await fetchInvoice(invoice.id);
    } catch (error) {
      console.error("Error clearing scheduled invoice:", error);
      toast({
        title: "Unable to clear scheduled send",
        description: "Unable to clear scheduled send",
        variant: "error",
      });
    } finally {
      setIsSchedulingSend(false);
    }
  };

  const handleAttachmentsChange = (attachments: InvoiceAttachmentRecord[]) => {
    setInvoice((current) => (current ? { ...current, attachments } : current));
  };

  const handleDuplicateInvoice = async () => {
    if (!invoice || isDuplicating) {
      return;
    }

    try {
      setIsDuplicating(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/duplicate`, {
        method: "POST",
      });
      const result = (await response.json()) as InvoiceDetails & { error?: string };

      if (!response.ok || !result?.id) {
        toast({
          title: "Failed to duplicate invoice",
          description: result?.error ?? "Failed to duplicate invoice",
          variant: "error",
        });
        return;
      }

      router.push(`/invoices/${result.id}`);
    } catch (error) {
      console.error("Error duplicating invoice:", error);
      toast({
        title: "Failed to duplicate invoice",
        description: "Failed to duplicate invoice",
        variant: "error",
      });
    } finally {
      setIsDuplicating(false);
    }
  };

  const sendReminderNow = async () => {
    if (!invoice || isSendingReminder) {
      return;
    }

    try {
      setIsSendingReminder(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/reminder`, {
        method: "POST",
      });
      const result = (await response.json()) as InvoiceDetails & { error?: string; message?: string };

      if (!response.ok) {
        toast({
          title: "Failed to send reminder",
          description: result?.error ?? "Failed to send reminder",
          variant: "error",
        });
        return;
      }

      await fetchInvoice(invoice.id);
      setSuccessMessage(result?.message ?? "Reminder sent.");
    } catch (error) {
      console.error("Error sending reminder:", error);
      toast({
        title: "Failed to send reminder",
        description: "Failed to send reminder",
        variant: "error",
      });
    } finally {
      setIsSendingReminder(false);
    }
  };

  const handleSendReminder = () => {
    if (!invoice || isSendingReminder) {
      return;
    }

    setShowReminderConfirmDialog(true);
  };

  const handleManualStatusChange = async (
    nextStatus: "paid" | "unpaid" | "cancelled",
    options?: { cancellationReason?: string }
  ) => {
    if (!invoice || isUpdatingStatus || isEditing) {
      return;
    }

    try {
      setIsUpdatingStatus(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: nextStatus, cancellationReason: options?.cancellationReason }),
      });

      const result = (await response.json()) as (InvoiceDetails & {
        error?: string;
        code?: string;
        details?: unknown;
      });

      if (!response.ok) {
        if (handleBillingLimitResponse(result)) {
          return;
        }

        toast({
          title: "Failed to update invoice status",
          description: result?.error ?? "Failed to update invoice status",
          variant: "error",
        });
        return;
      }

      setInvoice(result);
      loadInvoiceIntoForm(result);
      setSuccessMessage(
        nextStatus === "paid"
          ? "Invoice marked as paid."
          : nextStatus === "cancelled"
            ? "Invoice cancelled. No payment is due."
            : "Invoice reopened as unpaid."
      );
    } catch (error) {
      console.error("Error updating invoice status:", error);
      toast({
        title: "Failed to update invoice status",
        description: "Failed to update invoice status",
        variant: "error",
      });
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleSaveCancellationReason = async () => {
    if (!invoice || invoice.status !== "cancelled" || isSavingCancellationReason || isEditing) {
      return;
    }

    try {
      setIsSavingCancellationReason(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "cancelled", cancellationReason }),
      });

      const result = (await response.json()) as (InvoiceDetails & {
        error?: string;
        code?: string;
        details?: unknown;
      });

      if (!response.ok) {
        toast({
          title: "Failed to save cancellation note",
          description: result?.error ?? "Failed to save cancellation note",
          variant: "error",
        });
        return;
      }

      setInvoice(result);
      loadInvoiceIntoForm(result);
      setSuccessMessage("Cancellation note saved.");
    } catch (error) {
      console.error("Error saving cancellation note:", error);
      toast({
        title: "Failed to save cancellation note",
        description: "Failed to save cancellation note",
        variant: "error",
      });
    } finally {
      setIsSavingCancellationReason(false);
    }
  };

  const openRecordPaymentDialog = () => {
    if (!invoice) {
      return;
    }

    const remainingAmount =
      invoice.status === "paid" || invoice.status === "cancelled"
        ? 0
        : Math.max(0, invoice.totalAmount - getSettledPaymentAmount(invoice.payments));
    setRecordPaymentAmount(remainingAmount > 0 ? remainingAmount.toFixed(2) : "");
    setRecordPaymentProvider("bank_transfer");
    setRecordPaymentPaidAt(getTodayDateInputValue());
    setRecordPaymentNote("");
    setShowRecordPaymentDialog(true);
  };

  const handleRecordPayment = async () => {
    if (!invoice || isRecordingPayment) {
      return;
    }

    try {
      setIsRecordingPayment(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: recordPaymentAmount,
          provider: recordPaymentProvider,
          paidAt: recordPaymentPaidAt,
          note: recordPaymentNote,
        }),
      });
      const result = (await response.json()) as InvoiceDetails & { error?: string };

      if (!response.ok) {
        toast({
          title: "Failed to record payment",
          description: result?.error ?? "Failed to record payment",
          variant: "error",
        });
        return;
      }

      setInvoice(result);
      loadInvoiceIntoForm(result);
      setShowRecordPaymentDialog(false);
      setSuccessMessage(result.status === "paid" ? "Payment recorded. Invoice is fully paid." : "Partial payment recorded.");
    } catch (error) {
      console.error("Error recording payment:", error);
      toast({
        title: "Failed to record payment",
        description: "Failed to record payment",
        variant: "error",
      });
    } finally {
      setIsRecordingPayment(false);
    }
  };

  const handleAddLineItem = () => {
    setLineItems((current) => [
      ...current,
      {
        description: "",
        quantity: 1,
        unitPrice: 0,
        taxRate: 0,
        discountType: "none",
        discountValue: 0,
      },
    ]);
  };

  const handleRemoveLineItem = (index: number) => {
    setLineItems((current) => current.filter((_, itemIndex) => itemIndex !== index));
  };

  const handleLineItemChange = (
    index: number,
    key: keyof LineItemData,
    value: string | number
  ) => {
    setLineItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [key]: value } : item
      )
    );
  };

  const applyPortfolioItemToLineItem = (index: number, portfolioItem: PortfolioItemRecord) => {
    setLineItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              description: portfolioItem.description,
              quantity: 1,
              unitPrice: portfolioItem.unitPrice,
              taxRate: vatRegistered ? item.taxRate : 0,
              discountType: item.discountType ?? "none",
              discountValue: item.discountValue ?? 0,
            }
          : item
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

  const handleCancelEdit = () => {
    if (!invoice) {
      return;
    }

    loadInvoiceIntoForm(invoice);
    router.replace(`/invoices/${invoice.id}`);
  };

  const handleOpenEdit = () => {
    if (!invoice) {
      return;
    }

    if (invoice.status === "draft") {
      router.push(`/invoices/${invoice.id}?mode=edit`);
      return;
    }

    setShowReopenEditDialog(true);
  };

  const handleSaveInvoice = async () => {
    if (!invoice || !id || isSaving) {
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

    if (!issueDate || !dueDate) {
      toast({
        title: "Missing dates",
        description: "Issue date and due date are required.",
        variant: "error",
      });
      return;
    }

    if (new Date(dueDate) < new Date(issueDate)) {
      toast({
        title: "Invalid due date",
        description: "Due date must be on or after issue date.",
        variant: "error",
      });
      return;
    }

    if (lineItems.length === 0) {
      toast({
        title: "Missing line items",
        description: "Invoice must contain at least one line item.",
        variant: "error",
      });
      return;
    }

    if (hasInvalidLineItems) {
      toast({
        title: "Invalid line items",
        description: "Please fix invalid line items before saving.",
        variant: "error",
      });
      return;
    }

    if (discountType === "percentage" && discountValue > 100) {
      toast({
        title: "Invalid invoice discount",
        description: "Percentage discounts cannot be greater than 100%.",
        variant: "error",
      });
      return;
    }

    setIsSaving(true);

    try {
      const response = await authenticatedFetch(`/api/invoices/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          issueDate,
          dueDate,
          subject,
          notes,
          saveMessageAsClientDefault: saveNotesAsClientDefault,
          paymentNote,
          discountType,
          discountValue: discountType === "none" ? 0 : discountValue,
          lineItems: normalizedLineItems.map((item) => ({
            id: item.id,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            taxRate: item.taxRate,
            discountType: item.discountType,
            discountValue: item.discountValue,
          })),
        }),
      });

      const result = (await response.json()) as InvoiceDetails & { error?: string };

      if (!response.ok) {
        toast({
          title: "Failed to update invoice",
          description: result?.error ?? "Failed to update invoice",
          variant: "error",
        });
        return;
      }

      setInvoice(result);
      loadInvoiceIntoForm(result);
      setIsEditing(false);
      router.replace(`/invoices/${id}`);
      setSuccessMessage("Invoice updated successfully.");
    } catch (error) {
      console.error("Error updating invoice:", error);
      toast({
        title: "Failed to update invoice",
        description: "Failed to update invoice",
        variant: "error",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteInvoice = async () => {
    if (!invoice || !id || isDeleting) {
      return;
    }

    setIsDeleting(true);

    try {
      const response = await authenticatedFetch(`/api/invoices/${id}`, {
        method: "DELETE",
      });
      const result = (await response.json()) as { error?: string };

      if (!response.ok) {
        toast({
          title: "Failed to delete invoice",
          description: result?.error ?? "Failed to delete invoice",
          variant: "error",
        });
        return;
      }

      setShowDeleteDialog(false);
      router.push("/invoices");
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

  if (isLoading) {
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-slate-600">Loading invoice details...</CardContent>
      </Card>
    );
  }

  if (!invoice) {
    return (
      <Card className={loadError ? "border-red-200 bg-red-50/80 dark:border-red-900/70 dark:bg-red-950/35" : undefined}>
        <CardContent className={`pt-6 ${loadError ? "text-red-800 dark:text-red-100" : "text-slate-600"}`}>
          {loadError ?? "Invoice not found."}
        </CardContent>
      </Card>
    );
  }

  const balanceTotalAmount = isEditing ? editedTotals.totalAmount : invoice.totalAmount;
  const settledPaymentAmount = getSettledPaymentAmount(invoice.payments);
  const paidAmount =
    invoice.status === "paid"
      ? Math.max(settledPaymentAmount, balanceTotalAmount)
      : settledPaymentAmount;
  const invoiceAmountDue =
    invoice.status === "paid" || invoice.status === "cancelled"
      ? 0
      : Math.max(0, balanceTotalAmount - settledPaymentAmount);
  const hasPartialPayment = invoiceAmountDue > 0.005 && settledPaymentAmount > 0.005;

  const timelineSteps = [
    {
      label: "Created",
      description: `Created ${new Date(invoice.createdAt).toLocaleDateString()}`,
      active: true,
    },
    {
      label: "Sent",
      description:
        invoice.status === "sent" || invoice.status === "overdue" || invoice.status === "paid"
          ? "Client-facing invoice"
          : "Not sent yet",
      active: invoice.status === "sent" || invoice.status === "overdue" || invoice.status === "paid",
    },
    {
      label: "Due",
      description: `Due ${new Date(invoice.dueDate).toLocaleDateString()}`,
      active: invoice.status === "overdue" || invoice.status === "paid",
    },
    {
      label: invoice.status === "cancelled" ? "Cancelled" : hasPartialPayment ? "Partially paid" : "Paid",
      description:
        invoice.status === "cancelled"
          ? "No payment due"
          : invoice.status === "paid"
          ? "Payment completed"
          : hasPartialPayment
            ? `${invoice.currency} ${formatMoney(invoiceAmountDue)} still due`
          : invoice.status === "overdue"
            ? "Still awaiting payment"
            : "Awaiting payment",
      active: invoice.status === "paid" || invoice.status === "cancelled",
      danger: invoice.status === "overdue",
    },
  ];
  const latestViewedEvent = invoice.events.find((event) => event.type === "viewed") ?? null;
  const isDraft = invoice.status === "draft";
  const draftSendHintId = "draft-send-hint-detail";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/invoices">
              <ArrowLeft className="h-4 w-4" />
              Back to invoices
            </Link>
          </Button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-3xl font-bold">Invoice {invoice.invoiceNumber}</h1>
              {isDraft ? <Badge variant="warning">Draft</Badge> : null}
            </div>
            <p className="text-sm text-slate-500">
              Client: {invoice.client.companyName || invoice.client.contactName || invoice.client.email}
            </p>
          </div>
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:w-auto sm:grid-cols-2 xl:flex xl:flex-wrap">
          {!isEditing && invoice.status !== "cancelled" ? (
            invoice.status === "draft" ? (
              <Button
                variant="default"
                onClick={handleIssueInvoice}
                disabled={isIssuing || isSending || isDuplicating}
                className="col-span-2 w-full sm:col-span-1 sm:w-auto"
              >
                <FileCheck2 className="h-4 w-4" />
                {isIssuing ? "Creating..." : "Create Final Invoice"}
              </Button>
            ) : invoice.status === "issued" && invoice.client.email?.trim() ? (
              <Button
                variant="default"
                onClick={handleSendInvoice}
                disabled={isSending || isIssuing || isDuplicating}
                className="col-span-2 w-full sm:col-span-1 sm:w-auto"
              >
                <Send className="h-4 w-4" />
                {isSending ? "Sending..." : "Send Invoice"}
              </Button>
            ) : invoice.status === "paid" ? (
              <Button
                variant="default"
                onClick={handleSendInvoice}
                disabled={isSending || isIssuing || isDuplicating}
                className="col-span-2 w-full sm:col-span-1 sm:w-auto"
              >
                <Send className="h-4 w-4" />
                {isSending ? "Sending..." : invoice.status === "paid" ? "Send Paid Invoice" : "Send"}
              </Button>
            ) : invoice.status === "sent" || invoice.status === "overdue" ? (
              <Button
                variant="outline"
                onClick={handleSendReminder}
                disabled={isSendingReminder || isDuplicating}
                className="col-span-2 w-full sm:col-span-1 sm:w-auto"
              >
                <BellRing className="h-4 w-4" />
                {isSendingReminder ? "Sending..." : "Send Reminder"}
              </Button>
            ) : null
          ) : null}
          {!isEditing && isDraft && invoice.client.email?.trim() ? (
            <span className="w-full sm:w-auto">
              <Button
                variant="outline"
                disabled
                aria-describedby={draftSendHintId}
                className="pointer-events-none w-full sm:w-auto"
              >
                <Send className="h-4 w-4" />
                Send Invoice
              </Button>
            </span>
          ) : null}
          {!isEditing && (invoice.status === "draft" || invoice.status === "issued") && invoice.client.email?.trim() ? (
            <Button
              variant="outline"
              onClick={openScheduleDialog}
              disabled={isSchedulingSend || isSending || isSendingTest || isIssuing || isDuplicating}
              className="w-full sm:w-auto"
            >
              <CalendarClock className="h-4 w-4" />
              {invoice.scheduledSendAt ? "Reschedule Final Send" : "Schedule Final Send"}
            </Button>
          ) : null}
          {!isEditing && invoice.status !== "draft" && invoice.status !== "cancelled" ? (
            <Button
              variant="outline"
              onClick={() => void sendTestInvoiceEmail()}
              disabled={isSendingTest || isSending || isIssuing || isDuplicating}
              className="w-full sm:w-auto"
            >
              <Send className="h-4 w-4" />
              {isSendingTest ? "Sending..." : "Send Test to Me"}
            </Button>
          ) : null}
          {!isEditing ? (
            invoice.status === "paid" ? (
              <Button
                variant="outline"
                onClick={() => void handleManualStatusChange("unpaid")}
                disabled={isUpdatingStatus || isSending || isDuplicating || isDeleting}
                className="w-full sm:w-auto"
              >
                <RotateCcw className="h-4 w-4" />
                {isUpdatingStatus ? "Updating..." : "Mark Unpaid"}
              </Button>
            ) : invoice.status === "cancelled" ? (
              <Button
                variant="outline"
                onClick={() => void handleManualStatusChange("unpaid")}
                disabled={isUpdatingStatus || isSending || isDuplicating || isDeleting}
                className="w-full sm:w-auto"
              >
                <RotateCcw className="h-4 w-4" />
                {isUpdatingStatus ? "Updating..." : "Reopen Invoice"}
              </Button>
            ) : invoice.status === "issued" || invoice.status === "sent" || invoice.status === "overdue" ? (
              <>
                {invoice.status === "issued" || invoice.status === "sent" || invoice.status === "overdue" ? (
                  <Button
                    variant="outline"
                    onClick={openRecordPaymentDialog}
                    disabled={isUpdatingStatus || isSending || isDuplicating || isDeleting || isRecordingPayment}
                    className="w-full sm:w-auto"
                  >
                    <Banknote className="h-4 w-4" />
                    Record Payment
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  onClick={() => void handleManualStatusChange("paid")}
                  disabled={isUpdatingStatus || isSending || isDuplicating || isDeleting}
                  className="w-full sm:w-auto"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {isUpdatingStatus ? "Updating..." : "Mark Paid"}
                </Button>
              </>
            ) : null
          ) : null}
          {!isEditing && (invoice.status === "issued" || invoice.status === "sent" || invoice.status === "overdue") ? (
            <Button
              variant="outline"
              onClick={() => {
                setCancellationReason(invoice.cancellationReason ?? "");
                setShowCancelConfirmDialog(true);
              }}
              disabled={isUpdatingStatus || isSending || isDuplicating || isDeleting}
              className="w-full sm:w-auto"
            >
              <CircleOff className="h-4 w-4" />
              Cancel Invoice
            </Button>
          ) : null}
          {!isEditing ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleOpenPdfPreview()}
              disabled={isPreviewLoading || isSaving || isDeleting}
              className="w-full sm:w-auto"
            >
              <Eye className="h-4 w-4" />
              {isPreviewLoading ? "Loading Preview..." : isDraft ? "Preview Draft" : "Preview Invoice"}
            </Button>
          ) : null}
          {!isEditing ? (
            <Button variant="outline" onClick={handleOpenEdit} className="w-full sm:w-auto">
              <PencilLine className="h-4 w-4" />
              {isDraft ? "Edit Draft" : "Reopen & Edit"}
            </Button>
          ) : (
            <>
              <Button onClick={handleSaveInvoice} disabled={isSaving} className="w-full sm:w-auto">
                {isSaving ? "Saving..." : "Save Invoice"}
              </Button>
              <Button variant="outline" onClick={handleCancelEdit} disabled={isSaving} className="w-full sm:w-auto">
                Cancel
              </Button>
            </>
          )}

          <Button variant="outline" onClick={handleDownloadPdf} disabled={isSaving || isDeleting || isIssuing} className="w-full sm:w-auto">
            {isDraft ? <FileCheck2 className="h-4 w-4" /> : <Download className="h-4 w-4" />}
            {isDraft ? "Download Draft PDF" : "Download PDF"}
          </Button>
          {!isEditing ? (
            <>
              <Button
                variant="outline"
                onClick={handleDuplicateInvoice}
                disabled={isDuplicating || isDeleting}
                className="w-full sm:min-w-[10rem] sm:w-auto"
              >
                <Copy className="h-4 w-4" />
                {isDuplicating ? "Duplicating..." : "Duplicate"}
              </Button>
              {isDraft ? (
                <InvoiceDraftMoreMenu
                  disabled={isDeleting || isDuplicating}
                  onDeleteDraft={() => setShowDeleteDialog(true)}
                />
              ) : null}
            </>
          ) : null}
          {!isEditing && isDraft && invoice.client.email?.trim() ? (
            <p id={draftSendHintId} className="col-span-2 text-xs leading-5 text-slate-500 dark:text-slate-400 xl:basis-full xl:text-right">
              Create the final invoice before sending it to the client.
            </p>
          ) : null}
        </div>
      </div>

      {successMessage ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/35 dark:text-emerald-100">
          {successMessage}
        </div>
      ) : null}
      {(invoice.status === "draft" || invoice.status === "issued") && invoice.scheduledSendAt ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
          <span>
            Scheduled to send on {new Date(invoice.scheduledSendAt).toLocaleDateString()}.
            {invoice.scheduledSendFailure ? ` Last attempt failed: ${invoice.scheduledSendFailure}` : ""}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void clearScheduledInvoiceSend()}
            disabled={isSchedulingSend}
          >
            Clear Schedule
          </Button>
        </div>
      ) : null}
      {invoice.status === "issued" && !invoice.scheduledSendAt ? (
        <div className="rounded-md border border-slate-200 bg-slate-50/80 px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
          Official invoice number assigned. This invoice has not been emailed to the client yet.
        </div>
      ) : null}
      {(invoice.status === "draft" || invoice.status === "issued") && !invoice.client.email?.trim() ? (
        <div className="rounded-md border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
          No client email saved. You can download or deliver this invoice manually; add an email to enable sending, scheduling, and reminders.
        </div>
      ) : null}
      {invoice.status === "cancelled" ? (
        <div className="space-y-4 rounded-md border border-slate-200 bg-slate-50/80 px-4 py-3 text-sm text-slate-700">
          <div>
            <p className="font-medium text-slate-900">This invoice is cancelled.</p>
            <p>
              It stays on record, reminders and payment collection are stopped, and amount due is
              treated as {invoice.currency} 0.00 until you reopen it.
            </p>
            {invoice.cancelledAt ? (
              <p className="mt-1 text-xs text-slate-500">Cancelled on {formatDateTime(invoice.cancelledAt)}.</p>
            ) : null}
          </div>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
            <div className="space-y-2">
              <Label htmlFor="cancellation-reason">Cancellation note for records</Label>
              <Textarea
                id="cancellation-reason"
                rows={3}
                value={cancellationReason}
                onChange={(event) => setCancellationReason(event.target.value)}
                placeholder="Example: Recreated as EUR invoice at client's request."
                className="bg-white"
              />
              <p className="text-xs text-slate-500">
                This note appears in the activity history and on cancelled invoice PDFs.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleSaveCancellationReason()}
              disabled={isSavingCancellationReason || isUpdatingStatus}
              className="w-full lg:w-auto"
            >
              {isSavingCancellationReason ? "Saving..." : "Save cancellation note"}
            </Button>
          </div>
        </div>
      ) : null}

      {!isEditing ? (
        <InvoiceAttachmentsPanel
          invoiceId={invoice.id}
          attachments={invoice.attachments ?? []}
          onAttachmentsChange={handleAttachmentsChange}
          disabled={isSending || isDeleting || isDuplicating}
        />
      ) : null}

      {!isEditing ? (
        <Card>
          <CardHeader>
            <CardTitle>Invoice Progress</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-4">
            {timelineSteps.map((step) => (
              <div
                key={step.label}
                className={`rounded-lg border px-4 py-3 ${
                  step.danger
                    ? "border-red-200 bg-red-50/70 dark:border-red-900/70 dark:bg-red-950/35"
                    : step.active
                      ? "border-slate-300 bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-50"
                      : "border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
                }`}
              >
                <p
                  className={`text-xs font-semibold uppercase tracking-wide ${
                    step.danger ? "text-red-700 dark:text-red-200" : step.active ? "text-slate-500 dark:text-slate-300" : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {step.label}
                </p>
                <p className={`mt-1 font-medium ${step.active && !step.danger ? "text-slate-900 dark:text-slate-50" : "text-slate-900 dark:text-slate-100"}`}>
                  {step.description}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {!isEditing ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Payment History</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {invoice.payments.length === 0 ? (
                <p className="text-slate-500">No payments recorded yet.</p>
              ) : (
                invoice.payments.map((payment) => (
                  <div key={payment.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium text-slate-900">
                          {formatPaymentProvider(payment.provider, payment.reference)}
                        </p>
                        <p className="text-slate-600">{formatDateTime(payment.paidAt ?? payment.createdAt)}</p>
                      </div>
                      <p className="font-semibold text-slate-900">
                        {payment.currency} {formatMoney(payment.amount)}
                      </p>
                    </div>
                    {payment.reference ? (
                      <p className="mt-2 text-xs text-slate-500">Reference: {payment.reference}</p>
                    ) : null}
                    {payment.note ? (
                      <p className="mt-2 text-xs text-slate-600">Note: {payment.note}</p>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Activity History</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {invoice.events.length === 0 ? (
                <p className="text-slate-500">No activity recorded yet.</p>
              ) : (
                invoice.events.map((event) => (
                  <div key={event.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium text-slate-900">{formatEventLabel(event.type)}</p>
                        {event.details ? <p className="text-slate-600">{event.details}</p> : null}
                        {event.actor ? <p className="text-xs text-slate-500">By {event.actor}</p> : null}
                      </div>
                      <p className="text-xs text-slate-500">{formatDateTime(event.createdAt)}</p>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Invoice Summary</CardTitle>
          <Badge variant={hasPartialPayment ? "warning" : statusVariant(invoice.status)}>
            {hasPartialPayment ? "partially paid" : formatInvoiceStatus(invoice.status)}
          </Badge>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 text-sm md:grid-cols-3">
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Issue Date</p>
            <p className="font-medium text-slate-900">
              {new Date(invoice.issueDate).toLocaleDateString()}
            </p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Due Date</p>
            <p className="font-medium text-slate-900">{new Date(invoice.dueDate).toLocaleDateString()}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Currency</p>
            <p className="font-medium text-slate-900">{invoice.currency}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Paid So Far</p>
            <p className="font-medium text-slate-900">
              {invoice.currency} {formatMoney(paidAmount)}
            </p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Amount Due</p>
            <p className="font-medium text-slate-900">
              {invoice.currency} {formatMoney(invoiceAmountDue)}
            </p>
          </div>
          <div className="md:col-span-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-4">
              <div className="flex items-start gap-3">
                <div className="rounded-full bg-slate-200 p-2 text-slate-700">
                  <Eye className="h-4 w-4" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs uppercase tracking-wide text-slate-500">Online view</p>
                  <p className="font-medium text-slate-900">
                    {latestViewedEvent
                      ? `Viewed online on ${formatDateTime(latestViewedEvent.createdAt)}`
                      : invoice.status === "draft"
                        ? "No online view yet. This starts tracking after the invoice is shared."
                        : "No online view recorded yet."}
                  </p>
                  <p className="text-xs text-slate-500">
                    Recorded when the client opens the online invoice page. Email opens and PDF opens are not tracked.
                  </p>
                </div>
              </div>
            </div>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Subject</p>
            <p className="font-medium text-slate-900">{invoice.subject || "-"}</p>
          </div>
          {isEditing ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="issueDate">Edit Issue Date</Label>
                <Input
                  id="issueDate"
                  type="date"
                  value={issueDate}
                  onChange={(event) => handleIssueDateChange(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="dueDate">Edit Due Date</Label>
                <Input
                  id="dueDate"
                  type="date"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="subject">Subject</Label>
                <Input id="subject" value={subject} onChange={(event) => setSubject(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="invoice-discount-type">Invoice Discount</Label>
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
                  <option value="fixed">Fixed {invoice.currency}</option>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="invoice-discount-value">Discount Value</Label>
                <Input
                  id="invoice-discount-value"
                  type="number"
                  min={0}
                  max={discountType === "percentage" ? 100 : undefined}
                  step="0.01"
                  value={discountValue}
                  disabled={discountType === "none"}
                  onFocus={handleNumberInputFocus}
                  onChange={(event) => setDiscountValue(Math.max(0, parseNumberInput(event.target.value)))}
                />
              </div>
              <div className="space-y-2 md:col-span-3">
                <Label htmlFor="notes">Message</Label>
                <Textarea
                  id="notes"
                  rows={4}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Add the greeting or message shown on the invoice"
                />
                <label className="flex items-start gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    checked={saveNotesAsClientDefault}
                    onChange={(event) => setSaveNotesAsClientDefault(event.target.checked)}
                    className="mt-1"
                  />
                  <span>
                    Use this message for future invoices for{" "}
                    {invoice.client.companyName || invoice.client.contactName || invoice.client.email}.
                  </span>
                </label>
              </div>
              <div className="space-y-2 md:col-span-3">
                <Label htmlFor="paymentNote">Payment Note</Label>
                <Textarea
                  id="paymentNote"
                  rows={4}
                  value={paymentNote}
                  onChange={(event) => setPaymentNote(event.target.value)}
                  className="min-h-[112px] resize-y"
                  placeholder="Optional payment instructions shown on the invoice"
                />
              </div>
            </>
          ) : (
            <>
              <div className="md:col-span-3">
                <p className="text-xs uppercase tracking-wide text-slate-500">Message</p>
                <p className="font-medium whitespace-pre-line text-slate-900">{invoice.notes || "-"}</p>
              </div>
              <div className="md:col-span-3">
                <p className="text-xs uppercase tracking-wide text-slate-500">Payment Note</p>
                <p className="font-medium whitespace-pre-wrap break-words text-slate-900">{invoice.paymentNote || "-"}</p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Line Items</CardTitle>
        </CardHeader>
        <CardContent>
          {isEditing ? (
            <div className="space-y-3 lg:hidden">
              {lineItems.map((item, index) => (
                <div
                  key={item.id ?? `editable-card-${index}`}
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
                      <Label htmlFor={`edit-description-${index}`}>Description</Label>
                      <ServiceDescriptionInput
                        id={`edit-description-${index}`}
                        value={item.description}
                        placeholder="Description"
                        portfolioItems={portfolioItems}
                        currency={invoiceCurrency}
                        onChange={(value) => handleLineItemChange(index, "description", value)}
                        onSelect={(portfolioItem) => applyPortfolioItemToLineItem(index, portfolioItem)}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label htmlFor={`edit-quantity-${index}`}>Quantity</Label>
                        <Input
                          id={`edit-quantity-${index}`}
                          type="number"
                          min={0.01}
                          step="0.01"
                          value={item.quantity}
                          onFocus={handleNumberInputFocus}
                          onBlur={(event) => {
                            if (parseNumberInput(event.target.value) <= 0) {
                              handleLineItemChange(index, "quantity", MIN_QUANTITY);
                            }
                          }}
                          onChange={(event) =>
                            handleLineItemChange(
                              index,
                              "quantity",
                              Math.max(0, parseNumberInput(event.target.value))
                            )
                          }
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor={`edit-unit-price-${index}`}>Unit Price</Label>
                        <Input
                          id={`edit-unit-price-${index}`}
                          type="number"
                          min={0}
                          step="0.01"
                          value={item.unitPrice}
                          onFocus={handleNumberInputFocus}
                          onChange={(event) =>
                            handleLineItemChange(
                              index,
                              "unitPrice",
                              Math.max(0, parseNumberInput(event.target.value))
                            )
                          }
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label htmlFor={`edit-tax-rate-${index}`}>Tax %</Label>
                        <Select
                          id={`edit-tax-rate-${index}`}
                          value={String(vatRegistered ? item.taxRate : 0)}
                          disabled={!vatRegistered}
                          onChange={(event) =>
                            handleLineItemChange(index, "taxRate", Number(event.target.value))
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
                          {calculateLineNetAmount(item).toFixed(2)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
                      <div className="space-y-2">
                        <Label htmlFor={`edit-discount-type-${index}`}>Discount</Label>
                        <Select
                          id={`edit-discount-type-${index}`}
                          value={item.discountType ?? "none"}
                          onChange={(event) => {
                            const nextType = event.target.value as DiscountType;
                            handleLineItemChange(index, "discountType", nextType);
                            if (nextType === "none") {
                              handleLineItemChange(index, "discountValue", 0);
                            }
                          }}
                        >
                          <option value="none">No discount</option>
                          <option value="percentage">Percent %</option>
                          <option value="fixed">Fixed {invoice.currency}</option>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor={`edit-discount-value-${index}`}>Value</Label>
                        <Input
                          id={`edit-discount-value-${index}`}
                          type="number"
                          min={0}
                          max={(item.discountType ?? "none") === "percentage" ? 100 : undefined}
                          step="0.01"
                          value={item.discountValue ?? 0}
                          disabled={(item.discountType ?? "none") === "none"}
                          onFocus={handleNumberInputFocus}
                          onChange={(event) =>
                            handleLineItemChange(index, "discountValue", Math.max(0, parseNumberInput(event.target.value)))
                          }
                        />
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => handleRemoveLineItem(index)}
                      className="w-full"
                    >
                      <Trash2 className="h-4 w-4" />
                      Remove Line Item
                    </Button>
                  </div>
                </div>
              ))}

              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleAddLineItem}
                className="w-full justify-center"
              >
                <Plus className="h-4 w-4" />
                Add Line Item
              </Button>
            </div>
          ) : null}

          <div className={cn("overflow-x-auto", isEditing ? "hidden lg:block" : "block")}>
          <Table className={isEditing ? "table-fixed" : undefined}>
            {isEditing ? (
              <colgroup>
                <col className="w-10" />
                <col />
                <col className="w-16" />
                <col className="w-24" />
                <col className="w-32" />
                <col className="w-20" />
                <col className="w-20" />
                <col className="w-10" />
              </colgroup>
            ) : null}
            <TableHeader>
              <TableRow>
                {isEditing ? (
                  <TableHead className="w-10 px-1">
                    <span className="sr-only">Reorder</span>
                  </TableHead>
                ) : null}
                <TableHead className={isEditing ? "min-w-[24rem] pl-1" : undefined}>Description</TableHead>
                <TableHead className={isEditing ? "w-16 px-1" : undefined}>Quantity</TableHead>
                <TableHead className={isEditing ? "w-24 px-1" : undefined}>Unit Price</TableHead>
                <TableHead className={isEditing ? "w-32 px-1" : undefined}>Discount</TableHead>
                <TableHead className={isEditing ? "w-20 px-1" : undefined}>Tax %</TableHead>
                <TableHead className={isEditing ? "w-20 px-1" : undefined}>Line Total</TableHead>
                {isEditing ? (
                  <TableHead className="w-10 px-1 text-center">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {isEditing ? (
                <>
                  {lineItems.map((item, index) => (
                    <TableRow
                      key={item.id ?? `editable-${index}`}
                      className={dragOverLineItemIndex === index ? "bg-slate-50" : undefined}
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
                      <TableCell className="w-10 px-1">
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
                      </TableCell>
                      <TableCell className="min-w-[24rem] pl-1 pr-2">
                        <ServiceDescriptionInput
                          value={item.description}
                          placeholder="Description"
                          portfolioItems={portfolioItems}
                          currency={invoiceCurrency}
                          onChange={(value) => handleLineItemChange(index, "description", value)}
                          onSelect={(portfolioItem) => applyPortfolioItemToLineItem(index, portfolioItem)}
                        />
                      </TableCell>
                      <TableCell className="px-1">
                        <Input
                          type="number"
                          min={0.01}
                          step="0.01"
                          value={item.quantity}
                          onFocus={handleNumberInputFocus}
                          onBlur={(event) => {
                            if (parseNumberInput(event.target.value) <= 0) {
                              handleLineItemChange(index, "quantity", MIN_QUANTITY);
                            }
                          }}
                          onChange={(event) =>
                            handleLineItemChange(
                              index,
                              "quantity",
                              Math.max(0, parseNumberInput(event.target.value))
                            )
                          }
                        />
                      </TableCell>
                      <TableCell className="px-1">
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={item.unitPrice}
                          onFocus={handleNumberInputFocus}
                          onChange={(event) =>
                            handleLineItemChange(
                              index,
                              "unitPrice",
                              Math.max(0, parseNumberInput(event.target.value))
                            )
                          }
                        />
                      </TableCell>
                      <TableCell className="px-1">
                        <div className="grid grid-cols-[minmax(0,1fr)_3.75rem] gap-1">
                          <Select
                            value={item.discountType ?? "none"}
                            onChange={(event) => {
                              const nextType = event.target.value as DiscountType;
                              handleLineItemChange(index, "discountType", nextType);
                              if (nextType === "none") {
                                handleLineItemChange(index, "discountValue", 0);
                              }
                            }}
                          >
                            <option value="none">None</option>
                            <option value="percentage">%</option>
                            <option value="fixed">{invoice.currency}</option>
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
                              handleLineItemChange(index, "discountValue", Math.max(0, parseNumberInput(event.target.value)))
                            }
                          />
                        </div>
                      </TableCell>
                      <TableCell className="px-1">
                        <Select
                          value={String(vatRegistered ? item.taxRate : 0)}
                          disabled={!vatRegistered}
                          onChange={(event) =>
                            handleLineItemChange(index, "taxRate", Number(event.target.value))
                          }
                        >
                          {SWISS_VAT_RATE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </Select>
                      </TableCell>
                      <TableCell className="px-1 text-sm">{calculateLineNetAmount(item).toFixed(2)}</TableCell>
                      <TableCell className="w-10 px-1 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove line item ${index + 1}`}
                          onClick={() => handleRemoveLineItem(index)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell className="px-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleAddLineItem}
                        className="justify-start"
                      >
                        <Plus className="h-4 w-4" />
                        Add Line Item
                      </Button>
                    </TableCell>
                    <TableCell colSpan={7} />
                  </TableRow>
                </>
              ) : (
                invoice.lineItems.map((item, index) => (
                  <TableRow key={item.id ?? `${item.description}-${index}`}>
                    <TableCell>{item.description}</TableCell>
                    <TableCell>{item.quantity}</TableCell>
                    <TableCell>{item.unitPrice.toFixed(2)}</TableCell>
                    <TableCell>
                      {(item.discountValue ?? 0) > 0
                        ? item.discountType === "percentage"
                          ? `${item.discountValue}%`
                          : `${invoice.currency} ${(item.discountValue ?? 0).toFixed(2)}`
                        : "-"}
                    </TableCell>
                    <TableCell>{item.taxRate}</TableCell>
                    <TableCell>{calculateLineNetAmount(item).toFixed(2)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          </div>

          <div className="mt-6 space-y-1 text-right text-sm text-slate-700">
            <p>
              Subtotal: {invoice.currency}{" "}
              {isEditing
                ? (editedTotals.discountAmount > 0 ? editedTotals.grossSubtotal : editedTotals.subtotal).toFixed(2)
                : ((invoice.lineItems ?? []).some((item) => (item.discountValue ?? 0) > 0) || (invoice.discountValue ?? 0) > 0
                    ? calculateInvoiceTotals(invoice.lineItems, invoice).grossSubtotal
                    : invoice.subtotal
                  ).toFixed(2)}
            </p>
            {(isEditing ? editedTotals.discountAmount : calculateInvoiceTotals(invoice.lineItems, invoice).discountAmount) > 0 ? (
              <p>
                Discount: - {invoice.currency}{" "}
                {(isEditing ? editedTotals.discountAmount : calculateInvoiceTotals(invoice.lineItems, invoice).discountAmount).toFixed(2)}
              </p>
            ) : null}
            <p>
              {vatLabel}: {invoice.currency}{" "}
              {isEditing ? editedTotals.taxAmount.toFixed(2) : invoice.taxAmount.toFixed(2)}
            </p>
            <p className="text-base font-semibold text-slate-900">
              Total: {invoice.currency}{" "}
              {isEditing ? editedTotals.totalAmount.toFixed(2) : invoice.totalAmount.toFixed(2)}
            </p>
          </div>
        </CardContent>
      </Card>

      <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Draft</DialogTitle>
            <DialogDescription>
              Delete draft invoice <strong>{invoice.invoiceNumber}</strong>? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDeleteDialog(false)} disabled={isDeleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDeleteInvoice} disabled={isDeleting}>
              {isDeleting ? "Deleting..." : "Delete Draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={showIssueConfirmDialog}
        onOpenChange={setShowIssueConfirmDialog}
        title="Create Final Invoice"
        description={
          <>
            Create the final invoice from draft <strong>{invoice.invoiceNumber}</strong>?
            This assigns the official invoice number and keeps it in your invoice history.
          </>
        }
        confirmLabel="Create Final Invoice"
        isConfirming={isIssuing}
        onConfirm={() => {
          setShowIssueConfirmDialog(false);
          void issueInvoiceNow();
        }}
      />

      <Dialog open={showScheduleDialog} onOpenChange={setShowScheduleDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule Final Send</DialogTitle>
            <DialogDescription>
              Choose when the final invoice should be emailed to the client.
              {invoice.status === "draft"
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
              value={scheduledSendDate}
              onChange={(event) => setScheduledSendDate(event.target.value)}
            />
            <p className="text-sm text-slate-500 dark:text-slate-400">
              On the selected date, the final invoice will be sent to the client.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowScheduleDialog(false)} disabled={isSchedulingSend}>
              Cancel
            </Button>
            <Button onClick={scheduleInvoiceSend} disabled={!scheduledSendDate || isSchedulingSend}>
              {isSchedulingSend ? "Scheduling..." : "Schedule Final Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showPreviewDialog}
        onOpenChange={(open) => {
          if (!open) {
            closePreviewDialog();
            return;
          }

          setShowPreviewDialog(true);
        }}
      >
        <DialogContent className="flex h-[92vh] max-w-[min(96vw,1120px)] flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b border-slate-200 px-5 py-4 pr-12 dark:border-slate-800">
            <DialogTitle>{isDraft ? "Draft Preview" : "Invoice Preview"}</DialogTitle>
            <DialogDescription>
              {isDraft
                ? "Review the draft PDF here. The invoice actions remain available after closing this preview."
                : "Review the final invoice PDF here. Close the preview to continue with invoice actions."}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 bg-slate-950">
            {previewLoadError ? (
              <div className="flex h-full items-center justify-center bg-white p-6 text-sm text-red-700 dark:bg-slate-950 dark:text-red-200">
                {previewLoadError}
              </div>
            ) : previewUsesNativeViewer ? (
              <div className="flex h-full flex-col items-center justify-center gap-4 bg-white p-6 text-center dark:bg-slate-950">
                <p className="max-w-md text-sm text-slate-600 dark:text-slate-300">
                  The PDF opened in your device viewer. Close this window to keep working on the invoice.
                </p>
                {previewPdfUrl ? (
                  <Button asChild variant="outline">
                    <a href={previewPdfUrl} target="_blank" rel="noreferrer">
                      <Eye className="h-4 w-4" />
                      Open PDF again
                    </a>
                  </Button>
                ) : null}
              </div>
            ) : previewPdfUrl ? (
              <iframe
                title="Invoice PDF preview"
                src={`${previewPdfUrl}#toolbar=0&navpanes=0&scrollbar=1`}
                className="h-full w-full bg-white"
              />
            ) : (
              <div className="flex h-full items-center justify-center bg-white p-6 text-sm text-slate-600 dark:bg-slate-950 dark:text-slate-300">
                Loading invoice preview...
              </div>
            )}
          </div>
          <DialogFooter className="mt-0 border-t border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
            {previewPdfUrl ? (
              <Button type="button" variant="outline" onClick={handleDownloadPdf}>
                <Download className="h-4 w-4" />
                {isDraft ? "Download Draft PDF" : "Download PDF"}
              </Button>
            ) : null}
            <Button type="button" onClick={closePreviewDialog}>
              Close Preview
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={showReminderConfirmDialog}
        onOpenChange={setShowReminderConfirmDialog}
        title="Send Reminder"
        description={
          <>
            Send a reminder for invoice <strong>{invoice.invoiceNumber}</strong> now?
          </>
        }
        confirmLabel="Send Reminder"
        isConfirming={isSendingReminder}
        onConfirm={() => {
          setShowReminderConfirmDialog(false);
          void sendReminderNow();
        }}
      />

      <Dialog open={showCancelConfirmDialog} onOpenChange={setShowCancelConfirmDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Invoice</DialogTitle>
            <DialogDescription>
              Cancel invoice <strong>{invoice.invoiceNumber}</strong>? It will stay on record,
              reminders and payment collection will stop, and the amount due will be treated as{" "}
              <strong>{invoice.currency} 0.00</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="cancel-invoice-reason">Cancellation note</Label>
            <Textarea
              id="cancel-invoice-reason"
              rows={3}
              value={cancellationReason}
              onChange={(event) => setCancellationReason(event.target.value)}
              placeholder="Optional. Example: Recreated as EUR invoice at client's request."
            />
            <p className="text-xs text-slate-500">
              This note appears in the activity history and on cancelled invoice PDFs.
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowCancelConfirmDialog(false)}
              disabled={isUpdatingStatus}
            >
              Keep Invoice
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setShowCancelConfirmDialog(false);
                void handleManualStatusChange("cancelled", { cancellationReason });
              }}
              disabled={isUpdatingStatus}
            >
              {isUpdatingStatus ? "Cancelling..." : "Cancel Invoice"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showRecordPaymentDialog} onOpenChange={setShowRecordPaymentDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Payment</DialogTitle>
            <DialogDescription>
              Add a partial or full payment received for invoice{" "}
              <strong>{invoice.invoiceNumber}</strong>. Reminders continue until the amount due reaches zero.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="recordPaymentAmount">Amount received</Label>
              <Input
                id="recordPaymentAmount"
                type="number"
                min="0.01"
                step="0.01"
                value={recordPaymentAmount}
                onChange={(event) => setRecordPaymentAmount(event.target.value)}
                onFocus={handleNumberInputFocus}
              />
              <p className="text-xs text-slate-500">
                Remaining before this payment: {invoice.currency} {formatMoney(invoiceAmountDue)}
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="recordPaymentProvider">Method</Label>
                <Select
                  id="recordPaymentProvider"
                  value={recordPaymentProvider}
                  onChange={(event) => setRecordPaymentProvider(event.target.value)}
                >
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="twint">TWINT</option>
                  <option value="cash">Cash</option>
                  <option value="revolut">Revolut</option>
                  <option value="other">Other</option>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="recordPaymentPaidAt">Paid date</Label>
                <Input
                  id="recordPaymentPaidAt"
                  type="date"
                  value={recordPaymentPaidAt}
                  onChange={(event) => setRecordPaymentPaidAt(event.target.value)}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="recordPaymentNote">Internal note</Label>
              <Textarea
                id="recordPaymentNote"
                value={recordPaymentNote}
                onChange={(event) => setRecordPaymentNote(event.target.value)}
                placeholder="Example: Client paid 50% by TWINT. Remaining balance still open."
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRecordPaymentDialog(false)} disabled={isRecordingPayment}>
              Cancel
            </Button>
            <Button onClick={handleRecordPayment} disabled={isRecordingPayment}>
              {isRecordingPayment ? "Recording..." : "Record Payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showReopenEditDialog} onOpenChange={setShowReopenEditDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reopen Invoice for Editing</DialogTitle>
            <DialogDescription>
              This invoice has already moved beyond draft. Reopen it only if you need to change financial details before sending or sharing an updated version.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowReopenEditDialog(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setShowReopenEditDialog(false);
                router.push(`/invoices/${invoice.id}?mode=edit`);
              }}
            >
              Reopen & Edit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
