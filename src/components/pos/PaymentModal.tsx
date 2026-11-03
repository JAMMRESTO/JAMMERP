import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Banknote, Smartphone, CreditCard,
  Plus, CheckCircle2, Loader2, ChevronRight, Clock,
  type LucideIcon
} from 'lucide-react';
import { usePOS } from '../../context/POSContext';
import { useSettings } from '../../context/SettingsContext';
import { useAuth } from '../../context/AuthContext';
import { printDeferredReceipt, type EscposDeferredReceiptData } from '../../lib/escpos';
import { settlePayments, type PaymentLine, type SettledPayment } from '../../lib/paymentSplit';
import { useToast } from '../ui/Toast';
import type { Sale, SaleItem, PaymentMethod } from '../../types/database';

const methods: { id: PaymentMethod; label: string; icon: LucideIcon; color: string }[] = [
  { id: 'cash', label: 'Espèces', icon: Banknote, color: '#10B981' },
  { id: 'wave', label: 'Wave', icon: Smartphone, color: '#3B82F6' },
  { id: 'orange_money', label: 'Orange Money', icon: Smartphone, color: '#F97316' },
  { id: 'card', label: 'Carte', icon: CreditCard, color: '#8B5CF6' },
];

const methodLabel = (id: PaymentMethod) => methods.find(m => m.id === id)?.label ?? id;

interface PaymentModalProps {
  onClose: () => void;
  onSuccess: (result: { sale: Sale; items: SaleItem[]; payments: SettledPayment[] }) => void;
  onDeferred: () => void;
}

export function PaymentModal({ onClose, onSuccess, onDeferred }: PaymentModalProps) {
  const { total, subtotal, taxAmount, discountAmount, completeSale, deferSale, isPendingResume, saleType, tableNumber, customerName, selectedCustomer, cart } = usePOS();
  const { settings } = useSettings();
  const { currentUser } = useAuth();
  const { toast } = useToast();
  const sym = settings.currency_symbol;

  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('cash');
  const [splitMode, setSplitMode] = useState(false);
  const [lines, setLines] = useState<PaymentLine[]>([]);
  const [cashInput, setCashInput] = useState('');
  const [reference, setReference] = useState('');
  const [entryMethod, setEntryMethod] = useState<PaymentMethod>('wave');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryReference, setEntryReference] = useState('');
  const [loading, setLoading] = useState(false);

  const cashAmount = parseFloat(cashInput) || 0;
  const singleLines: PaymentLine[] = [{
    method: selectedMethod,
    tendered: selectedMethod === 'cash' && cashAmount > 0 ? cashAmount : total,
    reference: selectedMethod !== 'cash' ? reference : '',
  }];
  const settlement = settlePayments(total, splitMode ? lines : singleLines);
  const { remaining, change, paid } = settlement;
  const canConfirm = total > 0 && remaining === 0 && settlement.settled.length > 0;

  const entryValue = parseFloat(entryAmount) || 0;
  const entryChange = entryMethod === 'cash' && entryValue > remaining ? entryValue - remaining : 0;

  function addLine() {
    if (remaining <= 0) return;
    const tendered = entryValue > 0 ? entryValue : remaining;
    setLines(prev => [...prev, { method: entryMethod, tendered, reference: entryMethod !== 'cash' ? entryReference : '' }]);
    setEntryAmount('');
    setEntryReference('');
  }

  function removeLine(i: number) {
    setLines(prev => prev.filter((_, idx) => idx !== i));
  }

  function toggleSplit() {
    setSplitMode(s => !s);
    setLines([]);
    setCashInput('');
    setEntryAmount('');
  }

  const quickAmounts = [
    total, Math.ceil(total / 500) * 500,
    Math.ceil(total / 1000) * 1000, Math.ceil(total / 2000) * 2000,
  ].filter((v, i, arr) => arr.indexOf(v) === i).slice(0, 4);

  async function handleDefer() {
    setLoading(true);
    const result = await deferSale();
    setLoading(false);
    if (result) {
      const receiptData: EscposDeferredReceiptData = {
        saleNumber: result.sale.sale_number,
        createdAt: result.sale.created_at,
        saleType,
        tableNumber,
        cashierName: currentUser?.name ?? 'Caissier',
        customerName: selectedCustomer?.name || customerName,
        customerPhone: selectedCustomer?.phone ?? null,
        customerAddress: selectedCustomer?.address ?? null,
        items: result.items.map(item => ({
          quantity: item.quantity,
          product_name: item.product_name,
          unit_price: item.unit_price,
          subtotal: item.subtotal,
          variant_label: item.variant_label,
          sauces: item.sauces as { name: string; price_supplement?: number }[] | null,
          flavors: null,
          menu_drink: (item as any).menu_drink ?? null,
        })),
        subtotal,
        taxAmount,
        discountAmount,
        total,
      };
      const ok = await printDeferredReceipt(receiptData, settings);
      if (!ok) {
        toast('error', 'Echec impression ticket en attente. Verifiez l\'imprimante Zadig.');
      }
      onDeferred();
    }
  }

  async function handlePay() {
    if (!canConfirm) return;
    setLoading(true);
    const paymentsToSubmit = settlement.settled;
    const result = await completeSale(paymentsToSubmit);
    setLoading(false);
    if (!result) {
      toast('error', 'La vente n\'a pas pu être enregistrée. Vérifiez votre connexion et réessayez.');
      return;
    }
    if ('error' in result) {
      if (result.error === 'insufficient_stock' && result.componentName) {
        toast('error', `Stock insuffisant pour « ${result.componentName} ». Il faut ${result.needed} mais seulement ${result.available} disponible(s).`);
      } else {
        toast('error', 'La vente a échoué lors de la vérification du stock. Réessayez ou contactez le support.');
      }
      return;
    }
    onSuccess({ sale: result.sale, items: result.items, payments: paymentsToSubmit });
  }

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 safe-pt safe-pl safe-pr"
        onClick={e => e.target === e.currentTarget && onClose()}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          className="w-full sm:max-w-lg bg-gray-900 border border-white/10 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto safe-pb"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-white/8">
            <div>
              <h2 className="text-white font-bold text-base sm:text-lg">Paiement</h2>
              <p className="text-white/40 text-[10px] sm:text-xs mt-0.5">
                {saleType === 'dine_in' && tableNumber ? `Table ${tableNumber}` :
                 saleType === 'delivery' ? `Vente directe — ${customerName || 'Client'}` :
                 saleType === 'takeaway' ? `Commandes client — ${customerName || 'Client'}` : ''}
                {' · '}{cart.length} article{cart.length > 1 ? 's' : ''}
              </p>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/40 hover:text-white/80 transition-all"
            >
              <X size={16} className="sm:hidden" />
              <X size={17} className="hidden sm:block" />
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
            {/* Total */}
            <div className="text-center py-3 sm:py-4 rounded-xl sm:rounded-2xl bg-blue-600/10 border border-blue-500/20">
              <p className="text-white/50 text-xs sm:text-sm mb-1">Montant à payer</p>
              <p className="text-2xl sm:text-4xl font-black text-white">
                {total.toLocaleString('fr-FR')}
                <span className="text-lg sm:text-2xl text-white/50 ml-1 sm:ml-2">{sym}</span>
              </p>
              <div className="flex items-center justify-center gap-2 sm:gap-4 mt-1.5 sm:mt-2 text-[10px] sm:text-xs text-white/30">
                <span>HT: {subtotal.toLocaleString('fr-FR')}</span>
                {discountAmount > 0 && <span className="text-amber-400">-{discountAmount.toLocaleString('fr-FR')}</span>}
                <span>TVA: {taxAmount.toLocaleString('fr-FR')}</span>
              </div>
            </div>

            {/* Split toggle */}
            <div className="flex items-center justify-between">
              <p className="text-white/60 text-xs sm:text-sm font-medium">Mode de paiement</p>
              <button
                onClick={toggleSplit}
                className={`flex items-center gap-1 sm:gap-1.5 text-[10px] sm:text-xs px-2 sm:px-3 py-1 sm:py-1.5 rounded-xl border transition-all
                  ${splitMode ? 'bg-blue-600/20 border-blue-500/30 text-blue-400' : 'bg-white/5 border-white/10 text-white/40 hover:text-white/70'}`}
              >
                <Plus size={10} className="sm:hidden" />
                <Plus size={11} className="hidden sm:block" />
                <span className="hidden sm:inline">Paiement mixte</span>
                <span className="sm:hidden">Mixte</span>
              </button>
            </div>

            {!splitMode && (
              <>
                {/* Payment methods */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2">
                  {methods.map(m => {
                    const Icon = m.icon;
                    const active = selectedMethod === m.id;
                    return (
                      <button
                        key={m.id}
                        onClick={() => setSelectedMethod(m.id)}
                        className={`flex flex-col items-center gap-1 sm:gap-1.5 p-2 sm:p-3 rounded-xl sm:rounded-2xl border text-[10px] sm:text-xs font-medium transition-all
                          ${active
                            ? 'text-white border-opacity-60 shadow-lg'
                            : 'bg-white/5 border-white/10 text-white/50 hover:text-white/80 hover:bg-white/8'
                          }`}
                        style={active ? {
                          backgroundColor: m.color + '22',
                          borderColor: m.color + '60',
                          boxShadow: `0 4px 14px ${m.color}25`,
                        } : {}}
                      >
                        <Icon size={16} className="sm:hidden" style={active ? { color: m.color } : {}} />
                        <Icon size={18} className="hidden sm:block" style={active ? { color: m.color } : {}} />
                        <span>{m.label}</span>
                      </button>
                    );
                  })}
                </div>

                {selectedMethod !== 'cash' && (
                  <input
                    type="text"
                    value={reference}
                    onChange={e => setReference(e.target.value)}
                    placeholder="Référence (optionnel)"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 text-white text-xs sm:text-sm placeholder-white/25 focus:outline-none focus:border-blue-500/50 transition-all"
                  />
                )}

                {selectedMethod === 'cash' && (
                  <div className="space-y-2 sm:space-y-3">
                    <div className="flex gap-1.5 sm:gap-2 flex-wrap">
                      {quickAmounts.map(amt => (
                        <button
                          key={amt}
                          onClick={() => setCashInput(String(amt))}
                          className={`px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg sm:rounded-xl border text-[10px] sm:text-xs font-medium transition-all
                            ${parseFloat(cashInput) === amt
                              ? 'bg-emerald-600/20 border-emerald-500/30 text-emerald-400'
                              : 'bg-white/5 border-white/10 text-white/50 hover:text-white/80 hover:bg-white/8'}`}
                        >
                          {amt.toLocaleString('fr-FR')} {sym}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2 items-center">
                      <input
                        type="number"
                        value={cashInput}
                        onChange={e => setCashInput(e.target.value)}
                        placeholder="Montant reçu"
                        className="flex-1 bg-white/5 border border-white/10 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 text-white text-xs sm:text-sm placeholder-white/25 focus:outline-none focus:border-emerald-500/50 transition-all"
                      />
                      {cashAmount >= total && (
                        <div className="flex-shrink-0 text-right">
                          <p className="text-white/40 text-[9px] sm:text-[10px]">Monnaie</p>
                          <p className="text-emerald-400 font-bold text-xs sm:text-sm">{change.toLocaleString('fr-FR')} {sym}</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {splitMode && (
              <div className="space-y-3 sm:space-y-4">
                {/* Live summary */}
                <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                  <div className="p-2 sm:p-3 rounded-xl bg-white/5 border border-white/10 text-center">
                    <p className="text-white/40 text-[9px] sm:text-[10px]">Total</p>
                    <p className="text-white font-bold text-xs sm:text-sm tabular-nums">{total.toLocaleString('fr-FR')}</p>
                  </div>
                  <div className="p-2 sm:p-3 rounded-xl bg-white/5 border border-white/10 text-center">
                    <p className="text-white/40 text-[9px] sm:text-[10px]">Réparti</p>
                    <p className="text-emerald-400 font-bold text-xs sm:text-sm tabular-nums">{paid.toLocaleString('fr-FR')}</p>
                  </div>
                  <div className={`p-2 sm:p-3 rounded-xl border text-center ${remaining > 0 ? 'bg-amber-500/8 border-amber-500/20' : 'bg-emerald-500/8 border-emerald-500/20'}`}>
                    <p className="text-white/40 text-[9px] sm:text-[10px]">{remaining > 0 ? 'Reste à répartir' : 'Complet'}</p>
                    <p className={`font-bold text-xs sm:text-sm tabular-nums ${remaining > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>{remaining.toLocaleString('fr-FR')}</p>
                  </div>
                </div>

                {change > 0 && (
                  <div className="flex items-center justify-between p-2 sm:p-3 rounded-xl bg-emerald-500/8 border border-emerald-500/15">
                    <span className="text-white/60 text-xs sm:text-sm">Monnaie à rendre</span>
                    <span className="text-emerald-400 font-bold text-xs sm:text-sm">{change.toLocaleString('fr-FR')} {sym}</span>
                  </div>
                )}

                {/* Added lines */}
                <AnimatePresence initial={false}>
                  {lines.map((line, i) => {
                    const settled = settlement.settled[i];
                    return (
                      <motion.div
                        key={i}
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -10 }}
                        className="flex items-center gap-2 sm:gap-3 p-2 sm:p-3 rounded-xl bg-emerald-500/8 border border-emerald-500/15"
                      >
                        <CheckCircle2 size={14} className="text-emerald-400 flex-shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-white/80 text-xs sm:text-sm">
                            {methodLabel(line.method)} — {settled ? settled.amount.toLocaleString('fr-FR') : 0} {sym}
                          </p>
                          {line.method === 'cash' && settled && settled.change > 0 && (
                            <p className="text-white/40 text-[10px] sm:text-xs">
                              Reçu {line.tendered.toLocaleString('fr-FR')} · rendu {settled.change.toLocaleString('fr-FR')} {sym}
                            </p>
                          )}
                        </div>
                        <button onClick={() => removeLine(i)} className="text-white/30 hover:text-red-400 transition-colors" aria-label="Retirer ce règlement">
                          <X size={12} className="sm:hidden" />
                          <X size={13} className="hidden sm:block" />
                        </button>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>

                {/* Entry form */}
                {remaining > 0 && (
                  <div className="space-y-2 sm:space-y-3 p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-white/[0.03] border border-white/10">
                    <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                      {methods.map(m => {
                        const active = entryMethod === m.id;
                        return (
                          <button
                            key={m.id}
                            onClick={() => setEntryMethod(m.id)}
                            className={`py-1.5 sm:py-2 rounded-lg sm:rounded-xl border text-[10px] sm:text-xs font-medium transition-all
                              ${active ? 'text-white' : 'bg-white/5 border-white/10 text-white/50 hover:text-white/80'}`}
                            style={active ? { backgroundColor: m.color + '22', borderColor: m.color + '60' } : {}}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex gap-2 items-center">
                      <input
                        type="number"
                        inputMode="decimal"
                        value={entryAmount}
                        onChange={e => setEntryAmount(e.target.value)}
                        placeholder={`Montant (${remaining.toLocaleString('fr-FR')})`}
                        className="flex-1 min-w-0 bg-white/5 border border-white/10 rounded-xl px-3 py-2 sm:py-2.5 text-white text-xs sm:text-sm placeholder-white/25 focus:outline-none focus:border-blue-500/50 transition-all"
                      />
                      <button
                        onClick={() => setEntryAmount(String(remaining))}
                        className="px-2.5 sm:px-3 py-2 sm:py-2.5 rounded-xl bg-white/5 border border-white/10 text-white/60 hover:text-white text-[10px] sm:text-xs font-medium transition-all"
                      >
                        Reste
                      </button>
                    </div>
                    {entryMethod === 'cash' && entryChange > 0 && (
                      <p className="text-emerald-400 text-[10px] sm:text-xs">Monnaie à rendre : {entryChange.toLocaleString('fr-FR')} {sym}</p>
                    )}
                    {entryMethod !== 'cash' && (
                      <input
                        type="text"
                        value={entryReference}
                        onChange={e => setEntryReference(e.target.value)}
                        placeholder="Référence (optionnel)"
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 sm:py-2.5 text-white text-xs sm:text-sm placeholder-white/25 focus:outline-none focus:border-blue-500/50 transition-all"
                      />
                    )}
                    <button
                      onClick={addLine}
                      className="w-full flex items-center justify-center gap-1.5 py-2 sm:py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-medium transition-all"
                    >
                      <Plus size={13} />
                      Ajouter ce règlement
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Defer button — only for dine_in and takeaway, hidden when resuming a pending ticket */}
            {!isPendingResume && (saleType === 'dine_in' || saleType === 'takeaway') && <motion.button
              onClick={handleDefer}
              disabled={loading}
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              className="w-full flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl font-semibold text-sm sm:text-sm transition-all
                disabled:opacity-40 disabled:cursor-not-allowed
                bg-amber-600/15 hover:bg-amber-600/25 border border-amber-500/30 text-amber-400"
            >
              {loading ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <>
                  <Clock size={15} />
                  Payer plus tard
                </>
              )}
            </motion.button>}

            {/* Pay button */}
            <motion.button
              onClick={handlePay}
              disabled={loading || !canConfirm}
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              className="w-full flex items-center justify-center gap-1.5 sm:gap-2 py-3 sm:py-4 rounded-xl sm:rounded-2xl font-bold text-sm sm:text-base shadow-2xl transition-all
                disabled:opacity-40 disabled:cursor-not-allowed
                bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/30"
            >
              {loading ? (
                <Loader2 size={16} className="sm:hidden animate-spin" />
              ) : (
                <>
                  <CheckCircle2 size={16} className="sm:hidden" />
                  <CheckCircle2 size={18} className="hidden sm:block" />
                  <span className="hidden sm:inline">Confirmer le paiement</span>
                  <span className="sm:hidden">Confirmer</span>
                  <ChevronRight size={14} className="sm:hidden" />
                  <ChevronRight size={16} className="hidden sm:block" />
                </>
              )}
            </motion.button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
