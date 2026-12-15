'use client';

import { Fragment, useState } from 'react';
import { CONDUCT, fmtCell, fmtPct, fmtScore, type ReportPayload, type ReportStudent } from '@/lib/pedagogy';
import { Button } from './ui';

/**
 * Bulletins imprimables (un par page) et palmarès d'une classe, rendus
 * exclusivement à partir des chiffres calculés par le serveur.
 */
export function ReportCards({ data, watermark, single = false }: { data: ReportPayload; watermark: string | null; single?: boolean }) {
  const [view, setView] = useState<'list' | 'cards'>('list');
  const [only, setOnly] = useState<string>('');
  if (single) {
    // Espace parent : le serveur n'a renvoyé que la ligne de l'enfant ; pas de palmarès.
    return (
      <>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="secondary" onClick={() => window.print()}>Imprimer</Button>
        </div>
        {data.report.students.map((s) => <Card key={s.enrollmentId} data={data} student={s} watermark={watermark} />)}
      </>
    );
  }
  const r = data.report;
  const last = r.columns[r.columns.length - 1]?.key;
  const ranked = [...r.students].sort((a, b) => (a.totals[last]?.rank ?? 1e9) - (b.totals[last]?.rank ?? 1e9) || a.name.localeCompare(b.name));
  const shown = only ? r.students.filter((s) => s.enrollmentId === only) : r.students;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="flex rounded-lg ring-1 ring-slate-300">
          <button onClick={() => setView('list')} className={`px-3 py-1.5 text-sm ${view === 'list' ? 'bg-brand-600 text-white' : ''} rounded-l-lg`}>Palmarès</button>
          <button onClick={() => setView('cards')} className={`px-3 py-1.5 text-sm ${view === 'cards' ? 'bg-brand-600 text-white' : ''} rounded-r-lg`}>Bulletins</button>
        </div>
        {view === 'cards' && (
          <select className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm" value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Élève">
            <option value="">Toute la classe ({r.students.length})</option>
            {r.students.map((s) => <option key={s.enrollmentId} value={s.enrollmentId}>{s.name}</option>)}
          </select>
        )}
        <Button variant="secondary" onClick={() => window.print()}>Imprimer</Button>
      </div>

      {view === 'list' ? (
        <section className="relative rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 print:shadow-none print:ring-0">
          {watermark && <Watermark text={watermark} />}
          <Header data={data} title={`PALMARÈS — ${r.upto.name.toUpperCase()}`} />
          <div className="-mx-5 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left">Place</th><th className="px-3 py-2 text-left">Élève</th>
                  {r.columns.map((c) => <th key={c.key} className="px-2 py-2 text-right">{c.label}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ranked.map((s) => (
                  <tr key={s.enrollmentId}>
                    <td className="px-3 py-1.5">{s.totals[last] ? rankLabel(s.totals[last]!.rank, s.gender) : '—'}</td>
                    <td className="px-3 py-1.5"><div>{s.name}</div><div className="text-xs text-slate-500">{s.matricule}</div></td>
                    {r.columns.map((c) => <td key={c.key} className="px-2 py-1.5 text-right tabular-nums">{fmtPct(s.totals[c.key]?.percent)}</td>)}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 text-xs text-slate-600">
                <tr><td className="px-3 py-1.5" colSpan={2}>Moyenne de la classe</td>{r.columns.map((c) => <td key={c.key} className="px-2 py-1.5 text-right">{fmtPct(r.stats[c.key]?.average)}</td>)}</tr>
                <tr><td className="px-3 py-1.5" colSpan={2}>Réussites (≥ 50 %)</td>{r.columns.map((c) => <td key={c.key} className="px-2 py-1.5 text-right">{r.stats[c.key]?.passed ?? 0} / {r.stats[c.key]?.ranked ?? 0}</td>)}</tr>
              </tfoot>
            </table>
          </div>
        </section>
      ) : (
        shown.map((s) => <Card key={s.enrollmentId} data={data} student={s} watermark={watermark} />)
      )}
    </>
  );
}

function rankLabel(rank: number, gender: string) {
  return rank === 1 ? (gender === 'F' ? '1re' : '1er') : `${rank}e`;
}

function Watermark({ text }: { text: string }) {
  return <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-7xl font-bold text-red-200/60 -rotate-12 select-none">{text}</div>;
}

function Header({ data, title, student }: { data: ReportPayload; title: string; student?: ReportStudent }) {
  const s = data.school;
  const c = data.class;
  return (
    <div className="mb-3 border-b border-slate-300 pb-3">
      <div className="flex flex-wrap justify-between gap-3">
        <div>
          <div className="text-lg font-semibold">{s.name}</div>
          {s.legal_name && <div className="text-xs text-slate-600">{s.legal_name}</div>}
          <div className="text-xs text-slate-600">{[s.address, s.city, s.province].filter(Boolean).join(', ')}{s.phone ? ` · ${s.phone}` : ''}</div>
        </div>
        <div className="text-right text-sm">
          <div>Année scolaire <strong>{data.year.name}</strong></div>
          <div>Classe <strong>{c.name}</strong>{c.section_name ? ` · ${c.section_name}` : ''}{c.option_label ? ` · ${c.option_label}` : ''}</div>
          <div className="text-xs text-slate-600">{c.level_name}{c.homeroom_name ? ` · titulaire : ${c.homeroom_name}` : ''}</div>
        </div>
      </div>
      <div className="mt-2 text-center text-base font-semibold tracking-wide">{title}</div>
      {student && (
        <div className="mt-1 text-center text-sm">
          Élève : <strong>{student.name}</strong> · matricule {student.matricule} · sexe {student.gender}
        </div>
      )}
    </div>
  );
}

function Card({ data, student: s, watermark }: { data: ReportPayload; student: ReportStudent; watermark: string | null }) {
  const r = data.report;
  const periodCols = r.columns.filter((c) => c.kind === 'period' || c.kind === 'exam');
  let domain: string | null | undefined;
  return (
    <section className="relative break-after-page rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 print:rounded-none print:p-0 print:shadow-none print:ring-0">
      {watermark && <Watermark text={watermark} />}
      <Header data={data} student={s} title={`BULLETIN — ${r.upto.name.toUpperCase()}`} />
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-xs">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-300 px-2 py-1 text-left">Cours</th>
              {r.columns.map((c) => <th key={c.key} className="border border-slate-300 px-1.5 py-1 text-center">{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {r.courses.map((course) => {
              const head = course.domain !== domain ? course.domain : undefined;
              domain = course.domain;
              return (
                <Fragment key={course.id}>
                  {head && <tr><td colSpan={r.columns.length + 1} className="border border-slate-300 bg-slate-50 px-2 py-0.5 font-semibold uppercase text-slate-600">{head}</td></tr>}
                  <tr>
                    <td className="border border-slate-300 px-2 py-1">{course.name}</td>
                    {r.columns.map((c) => (
                      <td key={c.key} className={`border border-slate-300 px-1.5 py-1 text-center tabular-nums ${c.kind === 'term' || c.kind === 'annual' ? 'bg-slate-50 font-medium' : ''}`}>
                        {fmtCell(s.cells[course.id]?.[c.key] ?? null)}<span className="text-slate-400"> /{fmtScore(course.max[c.key])}</span>
                      </td>
                    ))}
                  </tr>
                </Fragment>
              );
            })}
            <SummaryRow label="Total" cols={r.columns} get={(k) => fmtScore(s.totals[k]?.points)} bold />
            <SummaryRow label="Maximum" cols={r.columns} get={(k) => fmtScore(s.totals[k]?.max ?? r.maxTotals[k])} />
            <SummaryRow label="Pourcentage" cols={r.columns} get={(k) => fmtPct(s.totals[k]?.percent)} bold />
            <SummaryRow label="Place" cols={r.columns} get={(k) => (s.totals[k] ? `${rankLabel(s.totals[k]!.rank, s.gender)} / ${r.stats[k].ranked}` : '—')} />
            <SummaryRow label="Moyenne de la classe" cols={r.columns} get={(k) => fmtPct(r.stats[k]?.average)} />
            <SummaryRow label="Conduite" cols={r.columns} get={(k) => (periodCols.some((c) => c.key === k) ? (s.conduct[k]?.conduct ?? '—') : '')} />
            <SummaryRow label="Absences (jours)" cols={r.columns} get={(k) => (periodCols.some((c) => c.key === k) ? String(s.conduct[k]?.absences ?? '—') : '')} />
          </tbody>
        </table>
      </div>
      <div className="mt-3 space-y-1 text-xs">
        {periodCols.filter((c) => s.conduct[c.key]?.remark).map((c) => <div key={c.key}><strong>{c.label}</strong> — appréciation : {s.conduct[c.key].remark}</div>)}
        <div className="text-slate-500">Conduite : {Object.entries(CONDUCT).map(([k, v]) => `${k} ${v}`).join(' · ')}. « Abs. J » : absence justifiée, exclue du calcul ; « 0 (abs.) » : absence non justifiée.</div>
      </div>
      <div className="mt-8 grid grid-cols-3 gap-6 text-center text-xs">
        <div className="border-t border-slate-400 pt-1">Le titulaire</div>
        <div className="border-t border-slate-400 pt-1">Le préfet des études / directeur</div>
        <div className="border-t border-slate-400 pt-1">Le parent</div>
      </div>
      <div className="mt-2 text-right text-[10px] text-slate-400">
        {data.provisional ? 'Aperçu provisoire, non publié' : `Publié le ${data.publication ? new Date(data.publication.published_at).toLocaleDateString('fr-FR') : ''} — réf. ${data.publication?.id.slice(0, 8)}`}
      </div>
    </section>
  );
}

function SummaryRow({ label, cols, get, bold }: { label: string; cols: { key: string; kind: string }[]; get: (k: string) => string; bold?: boolean }) {
  return (
    <tr className="bg-slate-50">
      <td className={`border border-slate-300 px-2 py-1 ${bold ? 'font-semibold' : ''}`}>{label}</td>
      {cols.map((c) => <td key={c.key} className={`border border-slate-300 px-1.5 py-1 text-center tabular-nums ${bold ? 'font-semibold' : ''}`}>{get(c.key)}</td>)}
    </tr>
  );
}
