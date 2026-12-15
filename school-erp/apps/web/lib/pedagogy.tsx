'use client';

/**
 * Types et libellés de la pédagogie et des bulletins (Phase 6).
 * Les cotes circulent en chaînes « 12.50 » (numeric en base) ; les bulletins
 * publiés sont des instantanés figés calculés par le serveur.
 */

export const PERIOD_STATUS: Record<string, string> = { planned: 'Prévue', open: 'Ouverte à la saisie', closed: 'Clôturée' };
export const periodTone = (s: string) => (s === 'open' ? 'green' : s === 'closed' ? 'slate' : 'amber') as 'green';
export const SHEET_STATUS: Record<string, string> = { draft: 'Brouillon', submitted: 'Remise', validated: 'Validée' };
export const sheetTone = (s: string | null) => (s === 'validated' ? 'green' : s === 'submitted' ? 'blue' : s === 'draft' ? 'amber' : 'slate') as 'green';
export const KIND: Record<string, string> = { period: 'Période', exam: 'Examen' };
export const CONDUCT: Record<string, string> = { E: 'Élite', TB: 'Très bien', B: 'Bien', AB: 'Assez bien', M: 'Mauvais', MA: 'Médiocre' };
export const ABSENCE: Record<string, string> = { justified: 'Absence justifiée', unjustified: 'Absence non justifiée' };

export interface Period {
  id: string; scheme_id: string; code: string; name: string; kind: 'period' | 'exam'; term_no: number; sort_order: number;
  starts_on: string | null; ends_on: string | null; status: 'planned' | 'open' | 'closed'; sheet_count?: number; validated_count?: number;
}
export interface Scheme {
  id: string; name: string; term_label: string; class_count: number; periods: Period[]; classes: { id: string; name: string }[];
}
export interface Subject { id: string; code: string; name: string; domain: string | null; sort_order: number; is_active: boolean; usage: number }
export interface ClassCourse {
  id: string; class_id: string; subject_id: string; subject_code: string; subject_name: string; domain: string | null;
  max_period: string; max_exam: string; teacher_membership_id: string | null; teacher_name: string | null; sort_order: number; sheet_count: number;
}
export interface TeacherOption { membership_id: string; full_name: string; email: string; is_teacher: boolean; roles: string | null }

/** « 12.50 » → « 12,5 » ; nombres JSON → format français. */
export function fmtScore(v: string | number | null | undefined) {
  if (v === null || v === undefined || v === '') return '—';
  const n = typeof v === 'number' ? v : Number(v);
  return n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
}
export const fmtPct = (v: number | null | undefined) => (v == null ? '—' : `${v.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`);

/** Saisie française : « 12,5 » ou « 12.5 », deux décimales au plus. */
export function parseScore(s: string): number | null | 'invalid' {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return 'invalid';
  return Number(t);
}

// ---------------- Bulletins (instantané calculé par le serveur) ----------------
export type Cell = number | 'AJ' | 'NJ' | null;
export interface ReportColumn { key: string; label: string; kind: 'period' | 'exam' | 'term' | 'annual'; termNo: number | null; periodIds: string[] }
export interface StudentTotal { points: number; max: number; percent: number; rank: number }
export interface ReportStudent {
  enrollmentId: string; studentId: string; matricule: string; name: string; gender: string;
  cells: Record<string, Record<string, Cell>>;
  totals: Record<string, StudentTotal | null>;
  conduct: Record<string, { conduct: string | null; absences: number | null; remark: string | null }>;
}
export interface ReportPayload {
  school: { name: string; legal_name: string | null; address: string | null; city: string | null; province: string | null; phone: string | null; logo_url: string | null };
  class: { id: string; name: string; level_name: string; section_name: string | null; option_label: string | null; homeroom_name: string | null };
  year: { id: string; name: string };
  scheme: { id: string; name: string; term_label: string };
  report: {
    upto: { id: string; code: string; name: string };
    columns: ReportColumn[];
    courses: { id: string; code: string; name: string; domain: string | null; max: Record<string, number> }[];
    maxTotals: Record<string, number>;
    students: ReportStudent[];
    stats: Record<string, { ranked: number; average: number | null; passed: number; best: number | null; worst: number | null }>;
  };
  provisional: boolean;
  generatedAt?: string;
  publication?: { id: string; status: 'published' | 'cancelled'; published_at: string; published_by_name: string | null; cancelled_at: string | null; cancel_reason: string | null } | null;
  missing?: { subject_name: string; period_code: string; status: string | null }[];
}

export function fmtCell(c: Cell | undefined) {
  if (c === 'AJ') return 'Abs. J';
  if (c === 'NJ') return '0 (abs.)';
  return fmtScore(c ?? null);
}
