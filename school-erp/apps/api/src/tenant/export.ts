import type { DbClient } from '../db/db.service.js';

/**
 * Export complet des données d'un établissement (format JSON).
 * Doit être appelé dans une transaction dont app.tenant_id est l'école
 * exportée : la RLS garantit qu'aucune ligne d'une autre école n'en sort.
 * Les secrets (hash de mot de passe, MFA) ne sont jamais exportés.
 *
 * Chaque nouvelle phase ajoute ses tables ici (élèves, paiements, écritures...).
 */
export async function exportTenantData(c: DbClient, tenantId: string) {
  const q = async (sql: string) => (await c.query(sql)).rows;
  const tenant = (await c.query('SELECT * FROM tenants WHERE id = $1', [tenantId])).rows[0];
  return {
    format: 'school-erp-tenant-export',
    version: 1,
    exported_at: new Date().toISOString(),
    tenant,
    users: await q(
      `SELECT u.id, u.email, u.full_name, u.phone, u.mfa_enabled, u.is_active, u.created_at,
              m.id AS membership_id, m.status AS membership_status, m.title, m.created_at AS member_since
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.tenant_id = app_tenant_id() ORDER BY u.full_name`,
    ),
    roles: await q(`SELECT * FROM roles WHERE tenant_id = app_tenant_id() ORDER BY code`),
    role_permissions: await q(`SELECT * FROM role_permissions WHERE tenant_id = app_tenant_id()`),
    membership_roles: await q(`SELECT * FROM membership_roles WHERE tenant_id = app_tenant_id()`),
    academic_years: await q(`SELECT * FROM academic_years WHERE tenant_id = app_tenant_id() ORDER BY starts_on`),
    levels: await q(`SELECT * FROM levels WHERE tenant_id = app_tenant_id() ORDER BY sort_order`),
    sections: await q(`SELECT * FROM sections WHERE tenant_id = app_tenant_id() ORDER BY sort_order, code`),
    classes: await q(`SELECT * FROM classes WHERE tenant_id = app_tenant_id() ORDER BY academic_year_id, name`),
    students: await q(`SELECT * FROM students WHERE tenant_id = app_tenant_id() ORDER BY matricule`),
    guardians: await q(`SELECT * FROM guardians WHERE tenant_id = app_tenant_id() ORDER BY full_name`),
    student_guardians: await q(`SELECT * FROM student_guardians WHERE tenant_id = app_tenant_id()`),
    enrollments: await q(`SELECT * FROM enrollments WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    enrollment_events: await q(`SELECT * FROM enrollment_events WHERE tenant_id = app_tenant_id() ORDER BY id`),
    exchange_rates: await q(`SELECT * FROM exchange_rates WHERE tenant_id = app_tenant_id() ORDER BY rate_date, created_at`),
    fee_types: await q(`SELECT * FROM fee_types WHERE tenant_id = app_tenant_id() ORDER BY sort_order, code`),
    fee_schedules: await q(`SELECT * FROM fee_schedules WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    student_charges: await q(`SELECT * FROM student_charges WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    charge_reductions: await q(`SELECT * FROM charge_reductions WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    payments: await q(`SELECT * FROM payments WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    payment_allocations: await q(`SELECT * FROM payment_allocations WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    ledger_accounts: await q(`SELECT * FROM ledger_accounts WHERE tenant_id = app_tenant_id() ORDER BY code`),
    accounting_settings: await q(`SELECT * FROM accounting_settings WHERE tenant_id = app_tenant_id()`),
    journal_entries: await q(`SELECT * FROM journal_entries WHERE tenant_id = app_tenant_id() ORDER BY entry_no`),
    journal_lines: await q(`SELECT * FROM journal_lines WHERE tenant_id = app_tenant_id() ORDER BY entry_id, line_no`),
    expenses: await q(`SELECT * FROM expenses WHERE tenant_id = app_tenant_id() ORDER BY expense_no`),
    treasury_transfers: await q(`SELECT * FROM treasury_transfers WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    cash_counts: await q(`SELECT * FROM cash_counts WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    employees: await q(`SELECT * FROM employees WHERE tenant_id = app_tenant_id() ORDER BY employee_no`),
    employee_pay_components: await q(`SELECT * FROM employee_pay_components WHERE tenant_id = app_tenant_id() ORDER BY employee_id, code, effective_from`),
    payroll_rules: await q(`SELECT * FROM payroll_rules WHERE tenant_id = app_tenant_id() ORDER BY code`),
    salary_advances: await q(`SELECT * FROM salary_advances WHERE tenant_id = app_tenant_id() ORDER BY advance_no`),
    payroll_runs: await q(`SELECT * FROM payroll_runs WHERE tenant_id = app_tenant_id() ORDER BY period, created_at`),
    payslips: await q(`SELECT * FROM payslips WHERE tenant_id = app_tenant_id() ORDER BY run_id, employee_id`),
    payslip_lines: await q(`SELECT * FROM payslip_lines WHERE tenant_id = app_tenant_id() ORDER BY payslip_id, line_no`),
    payroll_adjustments: await q(`SELECT * FROM payroll_adjustments WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    payroll_payments: await q(`SELECT * FROM payroll_payments WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    payroll_payment_items: await q(`SELECT * FROM payroll_payment_items WHERE tenant_id = app_tenant_id() ORDER BY payment_id, payslip_id`),
    announcements: await q(`SELECT * FROM announcements WHERE tenant_id = app_tenant_id() ORDER BY published_at`),
    stock_items: await q(`SELECT * FROM stock_items WHERE tenant_id = app_tenant_id() ORDER BY code`),
    stock_counts: await q(`SELECT * FROM stock_counts WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    stock_count_lines: await q(`SELECT * FROM stock_count_lines WHERE tenant_id = app_tenant_id() ORDER BY count_id, item_id`),
    stock_movements: await q(`SELECT * FROM stock_movements WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    subjects: await q(`SELECT * FROM subjects WHERE tenant_id = app_tenant_id() ORDER BY code`),
    grading_schemes: await q(`SELECT * FROM grading_schemes WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    evaluation_periods: await q(`SELECT * FROM evaluation_periods WHERE tenant_id = app_tenant_id() ORDER BY scheme_id, sort_order`),
    class_courses: await q(`SELECT * FROM class_courses WHERE tenant_id = app_tenant_id() ORDER BY class_id, sort_order`),
    grade_sheets: await q(`SELECT * FROM grade_sheets WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    grades: await q(`SELECT * FROM grades WHERE tenant_id = app_tenant_id() ORDER BY sheet_id, enrollment_id`),
    grade_history: await q(`SELECT * FROM grade_history WHERE tenant_id = app_tenant_id() ORDER BY id`),
    conduct_marks: await q(`SELECT * FROM conduct_marks WHERE tenant_id = app_tenant_id() ORDER BY period_id, enrollment_id`),
    report_publications: await q(`SELECT * FROM report_publications WHERE tenant_id = app_tenant_id() ORDER BY published_at`),
    support_sessions: await q(`SELECT * FROM support_sessions WHERE tenant_id = app_tenant_id() ORDER BY created_at`),
    audit_log: await q(`SELECT * FROM audit_log WHERE tenant_id = app_tenant_id() ORDER BY id`),
  };
}
