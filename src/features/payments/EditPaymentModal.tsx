import React, { useState, useEffect, useCallback } from 'react';
import { Modal } from '../../components/common/Modal';
import { Button } from '../../components/common/Button';
import { Input } from '../../components/common/Input';
import { installmentApi } from '../../api/installments';
import type { Installment, Loan, Payment, PaymentAuditEntry } from '../../api/types';
import { formatCurrency } from '../../utils/currency';
import { formatDate, toInputDateFormat } from '../../utils/date';
import {
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  User,
  CreditCard,
  Calendar,
  History,
} from 'lucide-react';

interface EditPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  installment: Installment | null;
  loan: Loan | null;
  onSuccess: () => void;
}

export const EditPaymentModal: React.FC<EditPaymentModalProps> = ({
  isOpen,
  onClose,
  installment,
  loan,
  onSuccess,
}) => {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [targetPayment, setTargetPayment] = useState<Payment | null>(null);
  const [replaceAll, setReplaceAll] = useState(true);

  // Form Fields
  const [correctedAmount, setCorrectedAmount] = useState<string>('');
  const [paymentDate, setPaymentDate] = useState<string>('');
  const [reason, setReason] = useState<string>('');

  // Confirmation Dialog Step ('none' | 'confirm_correction' | 'confirm_reversal')
  const [confirmationStep, setConfirmationStep] = useState<'none' | 'confirm_correction' | 'confirm_reversal'>('none');

  // Loading & Error States
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showAuditHistory, setShowAuditHistory] = useState(false);
  const [todayIso] = useState<string>(() => toInputDateFormat(new Date()));

  const fetchPaymentDetails = useCallback(async (instId: string) => {
    setLoadingPayments(true);
    setErrorMessage(null);
    try {
      const list = await installmentApi.getInstallmentPayments(instId);
      setPayments(list || []);

      // Select all active (non-reversed) payments
      const activeList = (list || []).filter(
        (p) => p.payment_method !== 'reversed' && !p.is_reversed
      );
      const active = activeList[0] || list?.[0] || null;
      setTargetPayment(active);
      setReplaceAll(activeList.length > 1);

      if (activeList.length > 1 && installment) {
        setCorrectedAmount(String(installment.amount_paid));
        setPaymentDate(toInputDateFormat(new Date(active.payment_date)));
      } else if (active) {
        setCorrectedAmount(String(active.amount));
        setPaymentDate(toInputDateFormat(new Date(active.payment_date)));
      } else if (installment) {
        setCorrectedAmount(String(installment.amount_paid));
        setPaymentDate(
          installment.paid_at
            ? toInputDateFormat(new Date(installment.paid_at))
            : toInputDateFormat(new Date())
        );
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to fetch payment details.');
    } finally {
      setLoadingPayments(false);
    }
  }, [installment]);

  useEffect(() => {
    if (isOpen && installment) {
      setConfirmationStep('none');
      setReason('');
      setErrorMessage(null);
      fetchPaymentDetails(installment.id);
    }
  }, [isOpen, installment, fetchPaymentDetails]);

  if (!isOpen || !installment) return null;

  const activePayments = payments.filter((p) => p.payment_method !== 'reversed' && !p.is_reversed);
  const hasMultipleActive = activePayments.length > 1;
  const previousPaid =
    hasMultipleActive && replaceAll
      ? installment.amount_paid
      : targetPayment
      ? Number(targetPayment.amount)
      : installment.amount_paid;
  const scheduledDue = installment.amount_due;
  const customerName = installment.customer_name || loan?.customer_name || 'Borrower';
  const planCode = installment.plan_code || loan?.plan_code || 'Loan Plan';
  const periodLabel = installment.period_label || `Period #${installment.installment_number}`;

  // Gather all audit entries from payments
  const allAuditEntries: PaymentAuditEntry[] = payments.flatMap((p) => p.audit_trail || []);

  // Validation
  const validateForm = (isReversal: boolean): boolean => {
    setErrorMessage(null);
    if (!reason.trim()) {
      setErrorMessage('A mandatory reason is required for payment audit compliance.');
      return false;
    }

    if (!isReversal) {
      const amt = parseFloat(correctedAmount);
      if (isNaN(amt) || amt <= 0) {
        setErrorMessage('Corrected amount must be greater than ₹0. To completely cancel this payment, click "Reverse Payment".');
        return false;
      }
    }

    return true;
  };

  // Trigger Confirmation Step
  const handleInitiateCorrection = () => {
    if (validateForm(false)) {
      setConfirmationStep('confirm_correction');
    }
  };

  const handleInitiateReversal = () => {
    if (validateForm(true)) {
      setConfirmationStep('confirm_reversal');
    }
  };

  // Execute Correction
  const handleExecuteCorrection = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await installmentApi.correctPayment(installment.id, {
        payment_id: targetPayment?.id,
        corrected_amount: parseFloat(correctedAmount),
        payment_date: paymentDate ? `${paymentDate}T00:00:00.000Z` : undefined,
        reason: reason.trim(),
        replace_all: hasMultipleActive ? replaceAll : false,
      });

      onSuccess();
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to save payment correction.');
      setConfirmationStep('none');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Execute Reversal
  const handleExecuteReversal = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      if (hasMultipleActive && replaceAll) {
        for (const p of activePayments) {
          await installmentApi.reversePayment(installment.id, {
            payment_id: p.id,
            reason: reason.trim(),
          });
        }
      } else {
        await installmentApi.reversePayment(installment.id, {
          payment_id: targetPayment?.id,
          reason: reason.trim(),
        });
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to reverse payment.');
      setConfirmationStep('none');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit / Revert Incorrect Payment"
      subtitle={`${periodLabel} • ${planCode} (${customerName})`}
      maxWidth="xl"
    >
      <div className="space-y-4">
        {/* Error Alert Box */}
        {errorMessage && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-red-600 flex-shrink-0 mt-0.5" />
            <div className="flex-1 font-medium">{errorMessage}</div>
          </div>
        )}

        {/* 1. Context Summary Card */}
        <div className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-200/60 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-slate-800">
              <User className="h-3.5 w-3.5 text-[#1E3A8A]" />
              <span>{customerName}</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-500 font-medium">
              <CreditCard className="h-3.5 w-3.5" />
              <span>{planCode}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="bg-white p-2.5 rounded-xl border border-slate-200/60">
              <span className="text-[11px] text-slate-400 block font-medium">Scheduled Due</span>
              <span className="text-sm font-bold text-[#0F172A]">
                {formatCurrency(scheduledDue)}
              </span>
            </div>
            <div className="bg-white p-2.5 rounded-xl border border-slate-200/60">
              <span className="text-[11px] text-slate-400 block font-medium">Recorded Paid</span>
              <span className="text-sm font-bold text-emerald-600">
                {formatCurrency(previousPaid)}
              </span>
            </div>
            <div className="bg-white p-2.5 rounded-xl border border-slate-200/60 col-span-2 sm:col-span-1">
              <span className="text-[11px] text-slate-400 block font-medium">Payment Date</span>
              <span className="text-xs font-semibold text-slate-700">
                {targetPayment ? formatDate(targetPayment.payment_date) : formatDate(installment.due_date)}
              </span>
            </div>
          </div>
        </div>

        {/* 2. Step: Confirmation Prompt for Correction */}
        {confirmationStep === 'confirm_correction' && (
          <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 space-y-3">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-xl bg-blue-100 flex items-center justify-center text-[#1E3A8A] flex-shrink-0">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-[#1E3A8A]">
                  Confirm Payment Correction
                </h4>
                <p className="text-xs text-blue-900 leading-relaxed">
                  Are you sure you want to correct this installment payment from{' '}
                  <span className="font-bold line-through text-slate-600">
                    {formatCurrency(previousPaid)}
                  </span>{' '}
                  to{' '}
                  <span className="font-bold text-emerald-700">
                    {formatCurrency(parseFloat(correctedAmount) || 0)}
                  </span>
                  ?
                </p>
                <div className="mt-2 p-2 rounded-lg bg-white/80 border border-blue-100 text-[11px] text-slate-700">
                  <span className="font-semibold text-slate-900">Audit Reason:</span> {reason}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-blue-200">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmationStep('none')}
                disabled={isSubmitting}
              >
                Go Back
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleExecuteCorrection}
                loading={isSubmitting}
                icon={<CheckCircle2 className="h-4 w-4" />}
              >
                Yes, Save Correction
              </Button>
            </div>
          </div>
        )}

        {/* 3. Step: Confirmation Prompt for Reversal */}
        {confirmationStep === 'confirm_reversal' && (
          <div className="p-4 rounded-2xl bg-red-50 border border-red-200 space-y-3">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-xl bg-red-100 flex items-center justify-center text-red-600 flex-shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-red-900">
                  Confirm Complete Payment Reversal
                </h4>
                <p className="text-xs text-red-800 leading-relaxed">
                  This action will completely REVERSE the recorded payment of{' '}
                  <span className="font-bold">{formatCurrency(previousPaid)}</span>.
                  The installment will revert to{' '}
                  <span className="font-bold uppercase">
                    {installment.due_date < todayIso ? 'Overdue' : 'Pending'}
                  </span>{' '}
                  with an outstanding balance of{' '}
                  <span className="font-bold">{formatCurrency(scheduledDue)}</span>.
                </p>
                <div className="mt-2 p-2 rounded-lg bg-white/80 border border-red-100 text-[11px] text-slate-700">
                  <span className="font-semibold text-slate-900">Reversal Reason:</span> {reason}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-red-200">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmationStep('none')}
                disabled={isSubmitting}
              >
                Go Back
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={handleExecuteReversal}
                loading={isSubmitting}
                icon={<RotateCcw className="h-4 w-4" />}
              >
                Yes, Reverse Payment
              </Button>
            </div>
          </div>
        )}

        {/* 4. Edit Form Fields (Active when not in confirmation dialog) */}
        {confirmationStep === 'none' && (
          <div className="space-y-3.5">
            {hasMultipleActive && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-2">
                <div className="font-semibold text-amber-900">
                  {activePayments.length} active payments recorded on this installment (Total: {formatCurrency(installment.amount_paid)})
                </div>
                <label className="flex items-center gap-2 text-amber-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceAll}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setReplaceAll(checked);
                      if (checked) {
                        setCorrectedAmount(String(installment.amount_paid));
                      } else if (targetPayment) {
                        setCorrectedAmount(String(targetPayment.amount));
                      }
                    }}
                    className="rounded border-amber-400 text-[#1E3A8A] focus:ring-[#1E3A8A]"
                  />
                  <span>Replace all receipts so total paid equals the corrected amount below</span>
                </label>
                {!replaceAll && (
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-900 mb-1">
                      Select Receipt to Edit / Reverse
                    </label>
                    <select
                      value={targetPayment?.id || ''}
                      onChange={(e) => {
                        const found = activePayments.find((p) => p.id === e.target.value) || null;
                        setTargetPayment(found);
                        if (found) {
                          setCorrectedAmount(String(found.amount));
                          setPaymentDate(toInputDateFormat(new Date(found.payment_date)));
                        }
                      }}
                      className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#1E3A8A]"
                    >
                      {activePayments.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.payment_reference} — {formatCurrency(p.amount)} ({formatDate(p.payment_date)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Corrected Payment Amount (₹) *"
                type="number"
                step="0.01"
                placeholder="e.g. 500"
                value={correctedAmount}
                onChange={(e) => setCorrectedAmount(e.target.value)}
                prefixIcon={<span className="font-bold text-xs">₹</span>}
                helperText={`Original: ${formatCurrency(previousPaid)}`}
              />

              <Input
                label="Payment Date *"
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                prefixIcon={<Calendar className="h-4 w-4" />}
              />
            </div>

            {/* Mandatory Reason Field */}
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Reason for Correction or Reversal *
              </label>
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain why this payment is being corrected or reversed (e.g. Accidental marked as paid, customer only paid ₹500 in cash, duplicate entry, etc.)"
                className="w-full rounded-xl border border-slate-300 p-2.5 text-xs text-slate-800 placeholder-slate-400 focus:border-[#1E3A8A] focus:outline-none focus:ring-1 focus:ring-[#1E3A8A] bg-white transition-all resize-none"
              />
              <p className="text-[11px] text-slate-400 mt-0.5">
                Mandatory for financial audit compliance. Recorded alongside admin identity.
              </p>
            </div>

            {/* Audit History Toggle & Preview */}
            {allAuditEntries.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => setShowAuditHistory(!showAuditHistory)}
                  className="w-full p-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-slate-700 font-semibold transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-[#1E3A8A]" />
                    <span>Audit History ({allAuditEntries.length} entries)</span>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {showAuditHistory ? 'Hide' : 'View'}
                  </span>
                </button>

                {showAuditHistory && (
                  <div className="p-3 bg-white space-y-2 max-h-40 overflow-y-auto divide-y divide-slate-100">
                    {allAuditEntries.map((entry, idx) => (
                      <div key={idx} className="pt-2 first:pt-0 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span
                            className={`font-bold px-1.5 py-0.2 rounded uppercase text-[9px] ${
                              entry.action === 'reversal'
                                ? 'bg-red-100 text-red-800'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {entry.action}
                          </span>
                          <span className="text-slate-400">{formatDate(entry.timestamp)}</span>
                        </div>
                        <div className="text-slate-700 font-medium">
                          {formatCurrency(entry.previous_amount)} &rarr;{' '}
                          <span className="font-bold text-slate-900">
                            {formatCurrency(entry.corrected_amount)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 italic">
                          "{entry.reason}" &bull; by <span className="font-semibold">{entry.admin}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Action Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
              <Button
                variant="ghost"
                size="sm"
                onClick={onClose}
                disabled={isSubmitting}
              >
                Cancel
              </Button>

              <div className="flex items-center gap-2 justify-end">
                <Button
                  variant="danger"
                  size="sm"
                  onClick={handleInitiateReversal}
                  disabled={isSubmitting || loadingPayments}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  Reverse Payment
                </Button>

                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleInitiateCorrection}
                  disabled={isSubmitting || loadingPayments}
                  icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                >
                  Save Correction
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
