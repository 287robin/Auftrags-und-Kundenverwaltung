// Umgebungsvariablen der Edge Functions (nur Deno).

export function umgebung(name: string): string {
  return Deno.env.get(name) ?? '';
}

/** SUPABASE_SECRET_KEYS und SUPABASE_PUBLISHABLE_KEYS: {"default": "sb_…", …} */
function schluesselListe(name: string): Record<string, string> {
  try {
    return JSON.parse(umgebung(name) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/** Geheimer Schlüssel für die Datenbank; ältere Projekte haben nur den service_role-Schlüssel. */
export function geheimerSchluessel(): string {
  const liste = schluesselListe('SUPABASE_SECRET_KEYS');
  return liste.default ?? Object.values(liste)[0] ?? umgebung('SUPABASE_SERVICE_ROLE_KEY');
}

export function oeffentlicheSchluessel(): string[] {
  return Object.values(schluesselListe('SUPABASE_PUBLISHABLE_KEYS')).filter(Boolean);
}
