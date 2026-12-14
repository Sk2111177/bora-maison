'use client';

import { createContext, useContext } from 'react';

export interface SchoolContext {
  tenant: { id: string; slug: string; name: string; logo_url: string | null; status: string; base_currency: string; timezone: string; country: string };
  roles: { id: string; code: string; name: string }[];
  permissions: string[];
  support: { sessionId: string; readOnly: boolean } | null;
  readOnly: boolean;
}

export const SchoolCtx = createContext<{ ctx: SchoolContext; can: (p: string) => boolean; reload: () => void } | null>(null);

export function useSchool() {
  const v = useContext(SchoolCtx);
  if (!v) throw new Error('useSchool outside school layout');
  return v;
}
