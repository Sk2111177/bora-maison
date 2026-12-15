/**
 * Phase 5 : personnel et paie FICTIFS de démonstration.
 *
 * Contrairement au reste du seed, tout passe par les services de l'API, sur la
 * connexion applicative (erp_app, RLS active) : mêmes contrôles, mêmes
 * écritures, même journal d'audit que des utilisateurs réels. Idempotent :
 * rien n'est fait si l'école a déjà du personnel.
 */
import type { AppConfig } from '../config.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import { EmployeesService, type EmployeeInput } from '../hr/employees.service.js';
import { PayrollService } from '../hr/payroll.service.js';
import type { Currency } from '../finance/money.js';

interface StaffPlan {
  employee: Omit<EmployeeInput, 'payCurrency' | 'hireDate'> & { payCurrency: Currency; hireYearsAgo?: number; hireDay?: string };
  base: string;
  transport?: string;
  ipr?: string;
  linkEmail?: string;
  leaveOn?: string;
}

export interface PayrollSeedOptions {
  tenantId: string;
  hrEmail: string;
  validatorEmail: string;
  staff: (months: { m2: string; m1: string; today: string }) => StaffPlan[];
  advance: { employeeIndex: number; amount: string; installment: string; treasuryCode: string };
  bonus: { employeeIndex: number; label: string; amount: string };
}

export async function seedPayroll(databaseUrl: string, o: PayrollSeedOptions) {
  const db = new DbService({ DATABASE_URL: databaseUrl, DATABASE_POOL_MAX: 2 } as AppConfig);
  try {
    const raw = async <T>(sql: string, params: unknown[] = []) =>
      db.tx({ tenantId: o.tenantId, scope: 'tenant' }, async (c) => (await c.query(sql, params)).rows as T[]);
    if ((await raw(`SELECT 1 FROM employees LIMIT 1`)).length) return { skipped: true };
    const users = Object.fromEntries((await raw<{ email: string; id: string }>(
      `SELECT u.email, u.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = app_tenant_id()`)).map((u) => [u.email, u.id]));
    const ctx = (email: string): RequestContext => ({
      requestId: 'demo-seed', ip: null, userAgent: 'seed-demo', userId: users[email], sessionId: 'demo-seed', email, fullName: email,
      mfaEnabled: false, mfaVerified: false, isPlatformUser: false, scope: 'tenant', tenantId: o.tenantId, tenantStatus: 'active',
      permissions: new Set(['school.payroll.read']),
    });
    const hr = ctx(o.hrEmail);
    const validator = ctx(o.validatorEmail);
    const employees = new EmployeesService(db);
    const payroll = new PayrollService(db);

    const [{ today }] = await raw<{ today: string }>(
      `SELECT to_char((now() AT TIME ZONE coalesce(timezone, 'Africa/Kinshasa'))::date, 'YYYY-MM-DD') AS today FROM tenants WHERE id = app_tenant_id()`);
    const monthBack = (n: number) => {
      const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - n);
      return d.toISOString().slice(0, 7);
    };
    const m2 = monthBack(2);
    const m1 = monthBack(1);
    const plans = o.staff({ m2, m1, today });

    // 1. Registre du personnel et rémunérations (préparés par le RH).
    const ids: string[] = [];
    for (const p of plans) {
      const hireDate = p.employee.hireDay ?? `${Number(today.slice(0, 4)) - (p.employee.hireYearsAgo ?? 2)}-09-01`;
      const { hireYearsAgo: _y, hireDay: _d, ...fields } = p.employee;
      const e = await employees.create(hr, { ...fields, hireDate, userId: p.linkEmail ? users[p.linkEmail] : null });
      ids.push(e.id);
      await employees.setComponent(hr, e.id, { code: 'BASE', label: 'Salaire de base', kind: 'earning', amount: p.base, effectiveFrom: hireDate });
      if (p.transport) {
        await employees.setComponent(hr, e.id, { code: 'TRANSPORT', label: 'Indemnité de transport', kind: 'earning', amount: p.transport, contributable: false, effectiveFrom: hireDate });
      }
      if (p.ipr) {
        await employees.setComponent(hr, e.id, { code: 'IPR', label: 'Impôt professionnel sur les rémunérations', kind: 'deduction', amount: p.ipr, isTax: true, effectiveFrom: hireDate });
      }
    }
    // Une augmentation au 1er du mois dernier : l'historique garde l'ancien montant.
    const raised = plans.findIndex((p) => !p.employee.hireDay);
    if (raised >= 0) {
      const amount = (Number(plans[raised].base) * 1.1).toFixed(2);
      await employees.setComponent(hr, ids[raised], { code: 'BASE', label: 'Salaire de base', kind: 'earning', amount, effectiveFrom: `${m1}-01` });
    }

    // 2. Cotisations (taux indicatifs, chargés par la comptabilité).
    await payroll.loadSuggestedRules(validator);

    // 3. Une avance accordée il y a deux mois, retenue sur les paies suivantes.
    const [tr] = await raw<{ id: string }>(`SELECT id FROM ledger_accounts WHERE code = $1`, [o.advance.treasuryCode]);
    await payroll.grantAdvance(validator, {
      employeeId: ids[o.advance.employeeIndex], grantedOn: `${m2}-05`, amount: o.advance.amount, installment: o.advance.installment,
      treasuryAccountId: tr.id, reason: 'Avance pour frais médicaux',
    }).catch((e) => console.warn(`  (avance non accordée : ${(e as Error).message})`));

    // 4. Départs.
    for (const [i, p] of plans.entries()) {
      if (p.leaveOn) await employees.leave(hr, ids[i], p.leaveOn, 'Fin du contrat à durée déterminée');
    }

    // 5. Paies : M-2 validée et versée ; M-1 validée, versée en partie ; mois en cours en brouillon.
    const treasuries = await payroll.treasuryOptions(validator);
    // Banque d'abord, puis mobile money, puis caisse : premier compte assez approvisionné.
    const ORDER = ['bank', 'mobile_money', 'cash'];
    const payAll = async (runId: string, currencies: string[]) => {
      for (const ccy of currencies) {
        const candidates = treasuries.filter((t) => t.currency === ccy).sort((a, b) => ORDER.indexOf(a.treasury_kind) - ORDER.indexOf(b.treasury_kind));
        let paid = false;
        for (const t of candidates) {
          try {
            await payroll.pay(validator, runId, { treasuryAccountId: t.id });
            paid = true;
            break;
          } catch (e) {
            if (!/Solde insuffisant|INSUFFICIENT_FUNDS/.test((e as Error).message)) throw e;
          }
        }
        if (!paid) console.log(`    salaires ${ccy} laissés « à verser » (fonds de démonstration insuffisants)`);
      }
    };
    const r2 = await payroll.createRun(hr, { period: m2 });
    await payroll.validate(validator, r2.run.id);
    await payAll(r2.run.id, ['USD', 'CDF']);
    const r1 = await payroll.createRun(hr, { period: m1 });
    await payroll.addAdjustment(hr, r1.run.id, { employeeId: ids[o.bonus.employeeIndex], kind: 'bonus', label: o.bonus.label, amount: o.bonus.amount });
    await payroll.validate(validator, r1.run.id);
    const firstCcy = r1.totals[0]?.currency;
    await payAll(r1.run.id, firstCcy ? [firstCcy] : []);
    const r0 = await payroll.createRun(hr, { period: today.slice(0, 7) });
    return { employees: ids.length, runs: 3, payslips: r0.payslips.length };
  } finally {
    await db.onModuleDestroy();
  }
}
