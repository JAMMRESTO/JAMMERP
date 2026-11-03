import type { PaymentMethod } from '../types/database';

export interface PaymentLine {
  method: PaymentMethod;
  tendered: number;
  reference: string;
}

export interface SettledPayment {
  method: PaymentMethod;
  amount: number;
  tendered: number;
  change: number;
  reference: string;
}

export interface PaymentSettlement {
  settled: SettledPayment[];
  paid: number;
  remaining: number;
  change: number;
}

export function settlePayments(total: number, lines: PaymentLine[]): PaymentSettlement {
  let remaining = total;
  const settled: SettledPayment[] = [];

  for (const line of lines) {
    const tendered = Math.max(0, line.tendered);
    if (remaining <= 0 || tendered <= 0) continue;
    const applied = Math.min(tendered, remaining);
    const change = line.method === 'cash' ? tendered - applied : 0;
    settled.push({ method: line.method, amount: applied, tendered, change, reference: line.reference });
    remaining -= applied;
  }

  return {
    settled,
    paid: total - remaining,
    remaining,
    change: settled.reduce((s, p) => s + p.change, 0),
  };
}
