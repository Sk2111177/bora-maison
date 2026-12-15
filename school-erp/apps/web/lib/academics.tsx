'use client';

import type { ReactNode } from 'react';

/** Types et libellés partagés par les pages de la Phase 2 (scolarité). */

export interface Year {
  id: string; name: string; starts_on: string; ends_on: string;
  status: 'planned' | 'open' | 'closed'; is_current: boolean;
  class_count: number; enrollment_count: number;
}
export interface Level { id: string; code: string; name: string; cycle: string; sort_order: number; is_active: boolean }
export interface Section { id: string; code: string; name: string; sort_order: number; is_active: boolean; class_count: number }
export interface ClassRow {
  id: string; name: string; division: string | null; section_id: string | null; section_name: string | null; section_code: string | null; option_label: string | null; capacity: number | null; room: string | null; is_active: boolean;
  academic_year_id: string; level_id: string; level_name: string; level_code: string; cycle: string;
  homeroom_name: string | null; active_count: number; girls: number; boys: number;
}
export interface StudentRow {
  id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null;
  gender: 'M' | 'F'; birth_date: string | null; status: string;
  enrollment_id: string | null; class_id: string | null; class_name: string | null; enrollment_status: string | null;
}
export interface EnrollmentEvent { event: string; at: string; reason: string | null; from_class: string | null; to_class: string | null }
export interface Enrollment {
  id: string; class_id: string; class_name: string; level_name: string; academic_year_id: string; year_name: string; year_status: string;
  kind: string; status: string; enrolled_on: string; left_on: string | null; leave_reason: string | null; events: EnrollmentEvent[];
}
export interface Guardian {
  id: string; full_name: string; phone: string | null; phone2: string | null; email: string | null; address: string | null;
  profession: string | null; relationship: string; is_primary: boolean; can_pickup: boolean;
  /** Compte de l'espace parent relié à ce responsable (Phase 7). */
  user_id?: string | null;
}
export interface StudentDetail extends Omit<StudentRow, 'enrollment_id' | 'class_id' | 'class_name' | 'enrollment_status'> {
  birth_place: string | null; nationality: string; address: string | null; phone: string | null; email: string | null;
  previous_school: string | null; medical_notes: string | null; notes: string | null;
  guardians: Guardian[]; enrollments: Enrollment[];
}

export const fullName = (s: { last_name: string; post_name?: string | null; first_name?: string | null }) =>
  [s.last_name, s.post_name, s.first_name].filter(Boolean).join(' ');

export const YEAR_STATUS: Record<string, string> = { planned: 'Planifiée', open: 'Ouverte', closed: 'Clôturée' };
export const CYCLES: Record<string, string> = {
  maternelle: 'Maternelle', primaire: 'Primaire', education_de_base: 'Éducation de base',
  humanites: 'Humanités', superieur: 'Supérieur', autre: 'Autre',
};
export const STUDENT_STATUS: Record<string, string> = {
  active: 'Actif', inactive: 'Inactif', graduated: 'Diplômé', transferred: 'Transféré', withdrawn: 'Retiré',
};
export const ENROLLMENT_STATUS: Record<string, string> = {
  active: 'En cours', withdrawn: 'Parti', completed: 'Terminée', cancelled: 'Annulée',
};
export const ENROLLMENT_KIND: Record<string, string> = { new: 'Nouvelle inscription', reenrollment: 'Réinscription', transfer_in: 'Arrivée par transfert' };
export const EVENT_LABELS: Record<string, string> = {
  enrolled: 'Inscription', transferred: 'Changement de classe', withdrawn: 'Départ', cancelled: 'Annulation',
  completed: 'Fin d\'année', reactivated: 'Réactivation',
};
export const RELATIONSHIPS: Record<string, string> = {
  pere: 'Père', mere: 'Mère', tuteur: 'Tuteur', tutrice: 'Tutrice', grand_parent: 'Grand-parent', frere_soeur: 'Frère / sœur', autre: 'Autre',
};

/** Date AAAA-MM-JJ → affichage JJ/MM/AAAA, sans conversion de fuseau. */
export function fmtDay(d: string | null | undefined) {
  if (!d) return '—';
  const [y, m, j] = d.slice(0, 10).split('-');
  return `${j}/${m}/${y}`;
}

export function Pill({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'amber' | 'red' | 'blue' }) {
  const s = {
    slate: 'bg-slate-100 text-slate-700', green: 'bg-emerald-100 text-emerald-800', amber: 'bg-amber-100 text-amber-900',
    red: 'bg-red-100 text-red-800', blue: 'bg-sky-100 text-sky-800',
  }[tone];
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${s}`}>{children}</span>;
}

export const enrollmentTone = (s: string) => (s === 'active' ? 'green' : s === 'withdrawn' ? 'amber' : s === 'cancelled' ? 'red' : 'slate') as 'green';

/** Identifiant de soumission (idempotence). crypto.randomUUID n'existe qu'en
 *  contexte sécurisé (HTTPS) : repli sur getRandomValues sinon. */
export function newRef(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Lettres proposées pour les classes parallèles. */
export const DIVISIONS = 'ABCDEFGHIJKL'.split('');
