/**
 * Calcul des bulletins (fonctions pures, sans base de données).
 *
 * Toutes les cotes sont manipulées en centièmes entiers (numeric(6,2) en
 * base) : aucune erreur d'arrondi flottant sur les totaux ni sur les places.
 *
 *  * cote saisie                → comptée (points et maximum) ;
 *  * absence non justifiée      → 0 point, maximum compté ;
 *  * absence justifiée / vide   → exclue (ni points, ni maximum) ;
 *  * pourcentage                → arrondi au dixième, demi supérieur ;
 *  * place                      → classement « olympique » (1, 2, 2, 4) sur
 *                                 la comparaison EXACTE des fractions.
 */

export interface CalcCourse {
  id: string;
  code: string;
  name: string;
  domain: string | null;
  maxPeriod: string;
  maxExam: string;
}
export interface CalcPeriod {
  id: string;
  code: string;
  name: string;
  kind: 'period' | 'exam';
  termNo: number;
  sortOrder: number;
}
export interface CalcStudent {
  enrollmentId: string;
  studentId: string;
  matricule: string;
  name: string;
  gender: string;
}
export interface CalcGrade {
  courseId: string;
  periodId: string;
  enrollmentId: string;
  score: string | null;
  absence: 'justified' | 'unjustified' | null;
}
export interface CalcConduct {
  enrollmentId: string;
  periodId: string;
  conduct: string | null;
  absences: number | null;
  remark: string | null;
}

/** Cellule d'une période : cote, « NJ » (absence non justifiée, 0), « AJ » (justifiée), null (rien). */
export type PeriodCell = number | 'AJ' | 'NJ' | null;

export interface Column {
  key: string;
  label: string;
  kind: 'period' | 'exam' | 'term' | 'annual';
  termNo: number | null;
  periodIds: string[];
}

export interface StudentTotal {
  points: number;
  max: number;
  percent: number;
  rank: number;
}

export interface ReportData {
  version: 1;
  termLabel: string;
  upto: { id: string; code: string; name: string };
  columns: Column[];
  courses: (Omit<CalcCourse, 'maxPeriod' | 'maxExam'> & { max: Record<string, number> })[];
  maxTotals: Record<string, number>;
  students: {
    enrollmentId: string;
    studentId: string;
    matricule: string;
    name: string;
    gender: string;
    cells: Record<string, Record<string, PeriodCell | number>>;
    totals: Record<string, StudentTotal | null>;
    conduct: Record<string, { conduct: string | null; absences: number | null; remark: string | null }>;
  }[];
  stats: Record<string, { ranked: number; average: number | null; passed: number; best: number | null; worst: number | null }>;
  ranked: number;
}

export const PASS_PERCENT = 50;

export const toHundredths = (s: string) => {
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) throw new Error(`invalid score ${s}`);
  const [i, d = ''] = s.split('.');
  return Number(i) * 100 + Number(d.padEnd(2, '0'));
};
const fromHundredths = (n: number) => n / 100;

/** Pourcentage au dixième, demi supérieur, en arithmétique entière. */
export function percent1(points: number, max: number): number {
  if (max <= 0) return 0;
  return Math.floor((points * 2000 + max) / (2 * max)) / 10;
}

/** Colonnes affichées : périodes, puis total de chaque tranche complète, puis total général si l'année est complète. */
export function buildColumns(allPeriods: CalcPeriod[], uptoSort: number, termLabel: string): Column[] {
  const periods = [...allPeriods].sort((a, b) => a.sortOrder - b.sortOrder);
  const terms = [...new Set(periods.map((p) => p.termNo))];
  const cols: Column[] = [];
  const abbrev = termLabel === 'Semestre' ? 'SEM' : termLabel === 'Trimestre' ? 'TRIM' : 'TR';
  for (const t of terms) {
    const tp = periods.filter((p) => p.termNo === t);
    const included = tp.filter((p) => p.sortOrder <= uptoSort);
    for (const p of included) cols.push({ key: p.id, label: p.code, kind: p.kind, termNo: t, periodIds: [p.id] });
    if (included.length === tp.length && tp.length > 1) {
      cols.push({ key: `T${t}`, label: `TOT ${abbrev} ${t}`, kind: 'term', termNo: t, periodIds: tp.map((p) => p.id) });
    }
  }
  if (periods.every((p) => p.sortOrder <= uptoSort) && terms.length > 1) {
    cols.push({ key: 'ANNUAL', label: 'TOTAL GÉNÉRAL', kind: 'annual', termNo: null, periodIds: periods.map((p) => p.id) });
  }
  return cols;
}

/** Classement « olympique » sur fractions exactes (points / max). */
function rankTotals(entries: { idx: number; points: number; max: number }[]): Map<number, number> {
  const sorted = [...entries].sort((a, b) => b.points * a.max - a.points * b.max);
  const ranks = new Map<number, number>();
  sorted.forEach((e, i) => {
    const prev = sorted[i - 1];
    if (prev && prev.points * e.max === e.points * prev.max) ranks.set(e.idx, ranks.get(prev.idx)!);
    else ranks.set(e.idx, i + 1);
  });
  return ranks;
}

export function computeReport(input: {
  termLabel: string;
  allPeriods: CalcPeriod[];
  uptoPeriodId: string;
  courses: CalcCourse[];
  students: CalcStudent[];
  grades: CalcGrade[];
  conduct?: CalcConduct[];
}): ReportData {
  const upto = input.allPeriods.find((p) => p.id === input.uptoPeriodId);
  if (!upto) throw new Error('upto period not in scheme');
  const columns = buildColumns(input.allPeriods, upto.sortOrder, input.termLabel);
  const periodById = new Map(input.allPeriods.map((p) => [p.id, p]));
  const includedPeriods = input.allPeriods.filter((p) => p.sortOrder <= upto.sortOrder);

  const gradeMap = new Map<string, CalcGrade>();
  for (const g of input.grades) gradeMap.set(`${g.courseId}|${g.periodId}|${g.enrollmentId}`, g);

  const courseMax = (c: CalcCourse, p: CalcPeriod) => toHundredths(p.kind === 'exam' ? c.maxExam : c.maxPeriod);

  const courses = input.courses.map((c) => {
    const max: Record<string, number> = {};
    for (const col of columns) {
      max[col.key] = fromHundredths(col.periodIds.reduce((s, pid) => s + courseMax(c, periodById.get(pid)!), 0));
    }
    return { id: c.id, code: c.code, name: c.name, domain: c.domain, max };
  });
  const maxTotals: Record<string, number> = {};
  for (const col of columns) maxTotals[col.key] = courses.reduce((s, c) => s + Math.round(c.max[col.key] * 100), 0) / 100;

  // Points et maxima en centièmes : [élève][colonne] = {points, max}
  const raw: { points: number; max: number }[][] = [];
  const students = input.students.map((st, si) => {
    const cells: Record<string, Record<string, PeriodCell | number>> = {};
    const acc = columns.map(() => ({ points: 0, max: 0 }));
    for (const c of input.courses) {
      const per = new Map<string, { p: number; m: number } | null>();
      const row: Record<string, PeriodCell | number> = {};
      for (const p of includedPeriods) {
        const g = gradeMap.get(`${c.id}|${p.id}|${st.enrollmentId}`);
        const m = courseMax(c, p);
        if (g?.score != null) {
          const v = toHundredths(g.score);
          per.set(p.id, { p: v, m });
          row[p.id] = fromHundredths(v);
        } else if (g?.absence === 'unjustified') {
          per.set(p.id, { p: 0, m });
          row[p.id] = 'NJ';
        } else {
          per.set(p.id, null);
          row[p.id] = g?.absence === 'justified' ? 'AJ' : null;
        }
      }
      columns.forEach((col, ci) => {
        let pts = 0;
        let mx = 0;
        let any = false;
        for (const pid of col.periodIds) {
          const v = per.get(pid);
          if (v) { pts += v.p; mx += v.m; any = true; }
        }
        if (col.kind === 'term' || col.kind === 'annual') row[col.key] = any ? fromHundredths(pts) : null;
        acc[ci].points += pts;
        acc[ci].max += mx;
      });
      cells[c.id] = row;
    }
    raw[si] = acc;
    const conduct: Record<string, { conduct: string | null; absences: number | null; remark: string | null }> = {};
    for (const k of input.conduct ?? []) {
      if (k.enrollmentId === st.enrollmentId && periodById.has(k.periodId)) {
        conduct[k.periodId] = { conduct: k.conduct, absences: k.absences, remark: k.remark };
      }
    }
    return { ...st, cells, totals: {} as Record<string, StudentTotal | null>, conduct };
  });

  const stats: ReportData['stats'] = {};
  columns.forEach((col, ci) => {
    const entries = raw.map((r, idx) => ({ idx, ...r[ci] })).filter((e) => e.max > 0);
    const ranks = rankTotals(entries);
    const pcts: number[] = [];
    students.forEach((s, idx) => {
      const r = raw[idx][ci];
      if (r.max <= 0) { s.totals[col.key] = null; return; }
      const pct = percent1(r.points, r.max);
      pcts.push(pct);
      s.totals[col.key] = { points: fromHundredths(r.points), max: fromHundredths(r.max), percent: pct, rank: ranks.get(idx)! };
    });
    stats[col.key] = {
      ranked: entries.length,
      average: pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : null,
      passed: pcts.filter((p) => p >= PASS_PERCENT).length,
      best: pcts.length ? Math.max(...pcts) : null,
      worst: pcts.length ? Math.min(...pcts) : null,
    };
  });

  return {
    version: 1,
    termLabel: input.termLabel,
    upto: { id: upto.id, code: upto.code, name: upto.name },
    columns,
    courses,
    maxTotals,
    students,
    stats,
    ranked: students.length,
  };
}
