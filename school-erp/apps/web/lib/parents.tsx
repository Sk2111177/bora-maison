'use client';

export interface Child {
  id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null; gender: string;
  birth_date: string | null; status: string; class_name: string | null; year_name: string | null; enrollment_status: string | null;
  name: string; balances: Record<string, string>; reportCount: number;
}
export interface ChildDetail {
  student: { id: string; matricule: string; name: string; gender: string; birth_date: string | null; birth_place: string | null; status: string };
  enrollments: { id: string; status: string; enrolled_on: string; class_name: string; year_name: string; is_current: boolean; homeroom_name: string | null }[];
  publications: { id: string; published_at: string; class_name: string; year_name: string; period_code: string; period_name: string }[];
}
export interface PortalAnnouncement { id: string; title: string; body: string; audience: string; published_at: string; class_name: string | null }

export const AUDIENCES: Record<string, string> = {
  all: 'Toute l’école', parents: 'Tous les parents', staff: 'Personnel', class: 'Parents d’une classe',
};
