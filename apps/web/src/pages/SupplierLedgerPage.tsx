import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import useSWR from "swr";
import {
  ArrowLeft,
  Copy,
  CreditCard,
  Download,
  Loader2,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Scale,
  Trash2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { SupplierPaymentMethods, type SupplierPaymentMethodValue } from "@dms/shared";
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@dms/ui";
import { api, downloadBlob, failureMessage, fetcher, printDocument } from "../lib/api";
import { formatDate, formatMoney } from "../lib/format";
import { exportCustomerLedgerCSV } from "../lib/csv";
import { invalidateDomains } from "../lib/mutation";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ListPageHeader } from "../components/list/ListPageHeader";
import { StatTileRow } from "../components/list/StatTileRow";

const METHODS: readonly SupplierPaymentMethodValue[] = SupplierPaymentMethods;

interface SupplierLedgerEntry {
  date: string;
  type: "purchase" | "credit" | "payment";
  reference: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
  paymentId?: string;
}

interface SupplierLedger {
  supplier: {
    id: string;
    supplierCode: string;
    companyName: string;
    contactPerson: string;
    phone: string | null;
    address: string | null;
  };
  from: string | null;
  to: string | null;
  openingBalance: number;
  entries: SupplierLedgerEntry[];
  totals: {
    purchases: number;
    credits: number;
    payments: number;
    closingBalance: number;
  };
}

interface PurchaseOption {
  id: string;
  purchaseCode: string;
  purchaseDate: string;
  status: string;
  totalAmount: number | string;
  amountPaid: number | string;
}

interface SupplierPaymentBody {
  supplierId: string;
  purchaseId?: string;
  amount: number;
  paymentMethod: SupplierPaymentMethodValue;
  referenceNumber?: string;
  notes?: string;
  paymentDate?: string;
}

const emptyDraft = () => ({
  purchaseId: "", // "" means unallocated (on account / advance)
  amount: "",
  paymentMethod: "Cash" as SupplierPaymentMethodValue,
  referenceNumber: "",
  notes: "",
  paymentDate: "",
});

/**
 * The supplier's statement & payment page.
 *
 * Mirrors `CustomerLedgerPage`: every figure is derived from live purchases,
 * purchase returns, and supplier payments in chronological order. Payments can
 * be recorded directly against an open purchase bill or unallocated on account.
 */
export default function SupplierLedgerPage() {
  const { id } = useParams<{ id: string }>();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [downloadBusy, setDownloadBusy] = useState(false);

  // Record payment modal state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [saving, setSaving] = useState(false);

  // Reverse payment confirmation state
  const [reverseTarget, setReverseTarget] = useState<{
    id: string;
    reference: string;
    amount: number;
  } | null>(null);

  const [reverseBusy, setReverseBusy] = useState(false);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();

    if (from) params.set("from", from);

    if (to) params.set("to", to);

    const qs = params.toString();

    return qs ? `?${qs}` : "";
  }, [from, to]);

  const { data, isLoading, mutate } = useSWR(
    id ? `/suppliers/${id}/ledger${queryString}` : null,
    fetcher
  );

  const { data: purchaseData, mutate: mutatePurchases } = useSWR(
    dialogOpen && id ? `/purchases/supplier/${id}?pageSize=100` : null,
    fetcher
  );

  const ledger = data as SupplierLedger | undefined;

  const openPurchases = useMemo(() => {
    const raw = (purchaseData?.data ?? []) as PurchaseOption[];

    return raw.filter((p) => {
      const total = Number(p.totalAmount ?? 0);
      const paid = Number(p.amountPaid ?? 0);

      return (p.status ?? "").toLowerCase() !== "cancelled" && paid < total;
    });
  }, [purchaseData?.data]);

  const selectedPurchase = useMemo(
    () => openPurchases.find((p) => p.id === draft.purchaseId) ?? null,
    [openPurchases, draft.purchaseId]
  );

  const amountNumber = Number(draft.amount);
  const amountValid = Number.isFinite(amountNumber) && amountNumber > 0;

  const maxPayment = selectedPurchase
    ? Number(selectedPurchase.totalAmount) - Number(selectedPurchase.amountPaid ?? 0)
    : null;

  const overPayment = maxPayment !== null && amountValid && amountNumber > maxPayment;
  const canSubmit = Boolean(id) && amountValid && !overPayment && !saving;

  const typeBadge = (type: SupplierLedgerEntry["type"]) => {
    switch (type) {
      case "purchase":
        return (
          <Badge
            variant="secondary"
            className="bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30"
          >
            Purchase
          </Badge>
        );
      case "credit":
        return (
          <Badge
            variant="secondary"
            className="bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30"
          >
            Return
          </Badge>
        );
      case "payment":
        return (
          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30">
            Payment
          </Badge>
        );
      default:
        return null;
    }
  };

  const handleCreatePayment = async () => {
    if (!id) return;
    setSaving(true);

    try {
      const payload: SupplierPaymentBody = {
        supplierId: id,
        amount: amountNumber,
        paymentMethod: draft.paymentMethod,
      };

      if (draft.purchaseId) {
        payload.purchaseId = draft.purchaseId;
      }

      if (draft.referenceNumber.trim()) {
        payload.referenceNumber = draft.referenceNumber.trim();
      }

      if (draft.notes.trim()) {
        payload.notes = draft.notes.trim();
      }

      if (draft.paymentDate) {
        payload.paymentDate = draft.paymentDate;
      }

      await api.post("/supplier-payments", payload);
      invalidateDomains("suppliers");
      toast.success("Supplier payment recorded");
      setDialogOpen(false);
      setDraft(emptyDraft());
      await Promise.all([mutate(), mutatePurchases()]);
    } catch (err: unknown) {
      toast.error(failureMessage(err, "Failed to record supplier payment"));
    } finally {
      setSaving(false);
    }
  };

  const handleReversePayment = async () => {
    if (!reverseTarget) return;
    setReverseBusy(true);

    try {
      await api.delete(`/supplier-payments/${reverseTarget.id}`);
      invalidateDomains("suppliers");
      toast.success("Supplier payment reversed");
      setReverseTarget(null);
      await Promise.all([mutate(), mutatePurchases()]);
    } catch (err: unknown) {
      toast.error(failureMessage(err, "Failed to reverse supplier payment"));
    } finally {
      setReverseBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!ledger) return;

    try {
      const text = ledger.entries
        .map(
          (e) =>
            `${formatDate(e.date)}  ${e.description}  ${e.debit ? `debit ${formatMoney(e.debit)}` : `credit ${formatMoney(e.credit)}`}  balance ${formatMoney(e.balance)}`
        )
        .join("\n");

      await navigator.clipboard.writeText(text);
      toast.success("Ledger copied to the clipboard");
    } catch {
      toast.error("Failed to copy the ledger");
    }
  };

  const handleDownloadPdf = async () => {
    if (!id || !ledger) return;
    setDownloadBusy(true);

    try {
      const safeName = ledger.supplier.companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const dateStr = new Date().toISOString().split("T")[0];
      const filename = `supplier-statement-${safeName}-${dateStr}.pdf`;
      await downloadBlob(`/suppliers/${id}/statement/pdf${queryString}`, filename);
      toast.success("Supplier statement PDF downloaded");
    } catch {
      toast.error("Failed to generate supplier statement PDF");
    } finally {
      setDownloadBusy(false);
    }
  };

  const handlePrint = () => {
    if (!id || !ledger) return;
    printDocument(`/suppliers/${id}/statement/html${queryString}`);
  };

  return (
    <div className="space-y-5 animate-slideInUp">
      <ListPageHeader
        breadcrumb={
          <>
            <Link to="/" className="hover:text-primary transition-colors">
              Dashboard
            </Link>
            <span>/</span>
            <Link to="/suppliers" className="hover:text-primary transition-colors">
              Suppliers
            </Link>
            <span>/</span>
            <span className="text-foreground font-semibold">
              {ledger?.supplier.companyName ?? "Statement"}
            </span>
          </>
        }
        title={ledger ? `Supplier Statement — ${ledger.supplier.companyName}` : "Supplier Statement"}
        subtitle="Purchase bills, purchase returns, and payments folded into one running payable balance"
        actions={
          <>
            <Link to="/suppliers">
              <Button variant="outline" size="sm" className="btn-secondary h-9 rounded-md cursor-pointer">
                <ArrowLeft className="size-3.5 mr-2" />
                Suppliers
              </Button>
            </Link>
            <Button
              variant="outline"
              size="sm"
              onClick={() => mutate()}
              disabled={isLoading}
              className="btn-secondary h-9 rounded-md cursor-pointer"
            >
              <RefreshCw className="size-3.5 mr-2" />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => setDialogOpen(true)}
              disabled={isLoading || !ledger}
              className="h-9 rounded-md shadow-sm cursor-pointer bg-amber-500 hover:bg-amber-600 text-stone-900"
            >
              <Plus className="size-4 mr-2" />
              Record Payment
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                exportCustomerLedgerCSV(
                  ledger?.supplier?.companyName || "supplier",
                  ledger?.entries || []
                )
              }
              disabled={isLoading || !ledger || ledger.entries.length === 0}
              className="btn-secondary h-9 rounded-md cursor-pointer"
            >
              <Download className="size-3.5 mr-2" />
              Export CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleDownloadPdf()}
              disabled={isLoading || !ledger || downloadBusy}
              className="btn-secondary h-9 rounded-md cursor-pointer"
            >
              {downloadBusy ? (
                <Loader2 className="size-3.5 mr-2 animate-spin" />
              ) : (
                <Download className="size-3.5 mr-2" />
              )}
              Download PDF
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handlePrint}
              disabled={isLoading || !ledger}
              className="btn-secondary h-9 rounded-md cursor-pointer"
            >
              <Printer className="size-3.5 mr-2" />
              Print
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleCopy()}
              disabled={!ledger || ledger.entries.length === 0}
              className="btn-secondary h-9 rounded-md cursor-pointer"
            >
              <Copy className="size-3.5 mr-2" />
              Copy
            </Button>
          </>
        }
      />

      {/* Statement window */}
      <div className="card p-4 flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="flex-1">
          <label
            htmlFor="supplier-ledger-from"
            className="text-xs font-bold uppercase tracking-wider text-muted-foreground"
          >
            From
          </label>
          <Input
            id="supplier-ledger-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="h-9 text-xs rounded-lg bg-background mt-1"
          />
        </div>
        <div className="flex-1">
          <label
            htmlFor="supplier-ledger-to"
            className="text-xs font-bold uppercase tracking-wider text-muted-foreground"
          >
            To
          </label>
          <Input
            id="supplier-ledger-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="h-9 text-xs rounded-lg bg-background mt-1"
          />
        </div>
        <p className="text-xs text-muted-foreground sm:pb-2">
          Everything before the window is folded into the opening balance.
        </p>
      </div>

      <StatTileRow
        tiles={[
          {
            label: "Opening balance",
            value: isLoading ? "—" : formatMoney(ledger?.openingBalance ?? 0),
            sublabel: "Payable before this window",
            icon: <Scale className="size-6" />,
            tone: "neutral",
          },
          {
            label: "Total Purchased",
            value: isLoading ? "—" : formatMoney(ledger?.totals.purchases ?? 0),
            sublabel: "Billed in this window",
            icon: <Receipt className="size-6" />,
            tone: "neutral",
          },
          {
            label: "Purchase Returns",
            value: isLoading ? "—" : formatMoney(ledger?.totals.credits ?? 0),
            sublabel: "Goods sent back",
            icon: <RotateCcw className="size-6" />,
            tone: "warning",
          },
          {
            label: "Total Paid",
            value: isLoading ? "—" : formatMoney(ledger?.totals.payments ?? 0),
            sublabel: "Purchases and on account",
            icon: <CreditCard className="size-6" />,
            tone: "success",
            sublabelTone: "success",
          },
          {
            label: "Balance Payable",
            value: isLoading ? "—" : formatMoney(ledger?.totals.closingBalance ?? 0),
            sublabel: "Closing position",
            icon: <Wallet className="size-6" />,
            tone: (ledger?.totals.closingBalance ?? 0) > 0 ? "warning" : "success",
          },
        ]}
      />

      <div className="card p-0 overflow-hidden">
        <div className="p-4 sm:p-5">
          {isLoading ? (
            <div className="space-y-3 py-4">
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
            </div>
          ) : (ledger?.entries.length ?? 0) === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="w-14 h-14 rounded-lg bg-muted/40 flex items-center justify-center mb-4">
                <Wallet className="size-7 text-muted-foreground" />
              </div>
              <h3 className="text-base font-semibold text-foreground">No activity in this window</h3>
              <p className="text-xs text-muted-foreground max-w-sm mt-1">
                Widen the dates to see earlier purchases, returns, and supplier payments.
              </p>
            </div>
          ) : (
            <Table className="data-table">
              <TableHeader className="[&_tr]:border-0">
                <TableRow>
                  <TableHead className="h-auto">Date</TableHead>
                  <TableHead className="h-auto">Entry</TableHead>
                  <TableHead className="h-auto">Reference</TableHead>
                  <TableHead className="h-auto text-right">Debit</TableHead>
                  <TableHead className="h-auto text-right">Credit</TableHead>
                  <TableHead className="h-auto text-right">Balance</TableHead>
                  <TableHead className="h-auto text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledger?.entries.map((entry) => (
                  <TableRow key={`${entry.type}-${entry.reference}-${entry.date}`}>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      {formatDate(entry.date)}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-0.5">
                        {typeBadge(entry.type)}
                        <span className="block text-xs text-muted-foreground">
                          {entry.description}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-primary">
                      {entry.reference}
                    </TableCell>
                    <TableCell className="text-right text-xs font-medium">
                      {entry.debit > 0 ? formatMoney(entry.debit) : "—"}
                    </TableCell>
                    <TableCell className="text-right text-xs font-medium text-emerald-600">
                      {entry.credit > 0 ? formatMoney(entry.credit) : "—"}
                    </TableCell>
                    <TableCell className="text-right text-xs font-bold">
                      {formatMoney(entry.balance)}
                    </TableCell>
                    <TableCell className="text-right">
                      {entry.type === "payment" && entry.paymentId ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-destructive hover:text-destructive hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
                          title="Reverse payment"
                          onClick={() =>
                            setReverseTarget({
                              id: entry.paymentId!,
                              reference: entry.reference,
                              amount: entry.credit,
                            })
                          }
                        >
                          <span className="sr-only">Reverse payment</span>
                          <Trash2 className="size-3.5" />
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell className="text-xs font-bold uppercase tracking-wider" colSpan={3}>
                    Closing balance
                  </TableCell>
                  <TableCell className="text-right text-xs font-semibold">
                    {formatMoney(ledger?.totals.purchases ?? 0)}
                  </TableCell>
                  <TableCell className="text-right text-xs font-semibold">
                    {formatMoney((ledger?.totals.credits ?? 0) + (ledger?.totals.payments ?? 0))}
                  </TableCell>
                  <TableCell className="text-right text-sm font-bold text-primary">
                    {formatMoney(ledger?.totals.closingBalance ?? 0)}
                  </TableCell>
                  <TableCell />
                </TableRow>
              </TableBody>
            </Table>
          )}
        </div>
      </div>

      {/* Record Supplier Payment Dialog */}
      {dialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => !saving && setDialogOpen(false)}
          />
          <div className="relative bg-background border rounded-xl shadow-xl w-full max-w-lg p-6 space-y-4">
            <div>
              <h2 className="text-lg font-semibold">Record supplier payment</h2>
              <p className="text-xs text-muted-foreground">
                Money paid to {ledger?.supplier.companyName ?? "this supplier"} against a specific
                purchase bill, or on account as an advance.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="supplier-payment-purchase">Purchase bill</Label>
              <Select
                value={draft.purchaseId}
                onValueChange={(v) => setDraft((d) => ({ ...d, purchaseId: v }))}
              >
                <SelectTrigger id="supplier-payment-purchase" className="h-9 text-xs rounded-lg">
                  <SelectValue
                    placeholder={
                      openPurchases.length === 0
                        ? "No open purchases — will go on account"
                        : "On account (no purchase)"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">On account (no purchase)</SelectItem>
                  {openPurchases.map((p) => {
                    const remaining = Number(p.totalAmount) - Number(p.amountPaid ?? 0);

                    return (
                      <SelectItem key={p.id} value={p.id}>
                        {p.purchaseCode} — payable {formatMoney(remaining)}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="supplier-payment-amount">Amount</Label>
                <Input
                  id="supplier-payment-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.amount}
                  onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))}
                  className="h-9 text-xs rounded-lg"
                  placeholder="0"
                />
                {overPayment && maxPayment !== null && (
                  <p className="text-xs text-destructive">
                    Balance payable is {formatMoney(maxPayment)}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="supplier-payment-method">Method</Label>
                <Select
                  value={draft.paymentMethod}
                  onValueChange={(v) =>
                    setDraft((d) => ({ ...d, paymentMethod: v as SupplierPaymentMethodValue }))
                  }
                >
                  <SelectTrigger id="supplier-payment-method" className="h-9 text-xs rounded-lg">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {METHODS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="supplier-payment-reference">Reference</Label>
                <Input
                  id="supplier-payment-reference"
                  value={draft.referenceNumber}
                  onChange={(e) => setDraft((d) => ({ ...d, referenceNumber: e.target.value }))}
                  className="h-9 text-xs rounded-lg"
                  placeholder="Cheque no. / transaction id"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="supplier-payment-date">Paid on</Label>
                <Input
                  id="supplier-payment-date"
                  type="date"
                  value={draft.paymentDate}
                  onChange={(e) => setDraft((d) => ({ ...d, paymentDate: e.target.value }))}
                  className="h-9 text-xs rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="supplier-payment-notes">Notes</Label>
              <Input
                id="supplier-payment-notes"
                value={draft.notes}
                onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
                className="h-9 text-xs rounded-lg"
                placeholder="Optional"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={saving}
                className="h-9 rounded-md cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                onClick={() => void handleCreatePayment()}
                disabled={!canSubmit}
                className="h-9 rounded-md shadow-sm cursor-pointer bg-amber-500 hover:bg-amber-600 text-stone-900"
              >
                {saving ? "Recording…" : "Record payment"}
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={reverseTarget !== null}
        title={`Reverse payment "${reverseTarget?.reference ?? ""}"?`}
        description={`This ${formatMoney(reverseTarget?.amount ?? 0)} payment will be reversed and the supplier's payable balance will be updated accordingly.`}
        confirmLabel="Reverse payment"
        destructive
        busy={reverseBusy}
        onConfirm={() => void handleReversePayment()}
        onCancel={() => setReverseTarget(null)}
      />
    </div>
  );
}
