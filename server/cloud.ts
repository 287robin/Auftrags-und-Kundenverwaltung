// Verbindung zu Supabase: Anmeldung (Auth) und Aufruf der Abgleich-Funktionen
// (REST). Ohne Zusatzpakete, nur mit fetch.
//
// Gespeichert wird nie das Passwort, nur die Sitzung (Zugangs- und
// Erneuerungsschlüssel) – im Programmfenster verschlüsselt mit dem Schutz von
// Windows (siehe programm/main.ts).

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Cloud, CloudSatz, CloudStand, Ergebnis, Posten } from './abgleich.ts';
import { AbgleichFehler } from './abgleich.ts';

export interface CloudZugang {
  /** Projekt-Adresse, z. B. https://abcdefgh.supabase.co */
  url: string;
  /** Öffentlicher Schlüssel (publishable / anon) */
  schluessel: string;
}

/** Ablage für die Sitzung; im Programmfenster verschlüsselt */
export interface Tresor {
  lies(): string | null;
  schreibe(inhalt: string | null): void;
}

interface Sitzung {
  access: string;
  refresh: string;
  /** Sekunden seit 1970 */
  ablauf: number;
  email: string;
}

/**
 * Sitzung als Datei neben den Einstellungen – für den Start aus der
 * Kommandozeile. Das Programmfenster verschlüsselt sie stattdessen mit dem
 * Schutz von Windows (programm/main.ts).
 */
export function dateiTresor(pfad: string): Tresor {
  return {
    lies: () => (existsSync(pfad) ? readFileSync(pfad, 'utf8') : null),
    schreibe: (inhalt) => {
      if (inhalt == null) {
        if (existsSync(pfad)) unlinkSync(pfad);
        return;
      }
      mkdirSync(dirname(pfad), { recursive: true });
      writeFileSync(`${pfad}.neu`, inhalt, { mode: 0o600 });
      renameSync(`${pfad}.neu`, pfad);
    },
  };
}

/** Prüft Projekt-Adresse und Schlüssel; wirft mit verständlicher Meldung. */
export function pruefeZugang(url: unknown, schluessel: unknown): CloudZugang {
  const u = String(url ?? '').trim().replace(/\/+$/, '');
  const s = String(schluessel ?? '').trim();
  let adresse: URL;
  try {
    adresse = new URL(u);
  } catch {
    throw new Error('Die Projekt-Adresse ist keine gültige Adresse (z. B. https://abcdefgh.supabase.co).');
  }
  const lokal = adresse.hostname === '127.0.0.1' || adresse.hostname === 'localhost';
  if (adresse.protocol !== 'https:' && !(lokal && adresse.protocol === 'http:')) {
    throw new Error('Die Projekt-Adresse muss mit https:// beginnen.');
  }
  if (adresse.pathname !== '/' || adresse.search || adresse.hash) {
    throw new Error('Bitte nur die Projekt-Adresse eingeben, ohne Pfad (z. B. https://abcdefgh.supabase.co).');
  }
  if (!s || /\s/.test(s) || s.length > 1000) throw new Error('Der öffentliche Schlüssel fehlt oder ist ungültig.');
  if (s.startsWith('sb_secret_')) {
    throw new Error('Das ist ein geheimer Schlüssel. Bitte den öffentlichen Schlüssel (publishable) eintragen.');
  }
  return { url: adresse.origin, schluessel: s };
}

const ZEITLIMIT = 30_000;

export class CloudVerbindung implements Cloud {
  private zugang: CloudZugang;
  private tresor: Tresor;
  private erneuerung: Promise<Sitzung> | null = null;

  constructor(zugang: CloudZugang, tresor: Tresor) {
    this.zugang = zugang;
    this.tresor = tresor;
  }

  private sitzung(): Sitzung | null {
    try {
      const roh = this.tresor.lies();
      const s = roh ? (JSON.parse(roh) as Sitzung) : null;
      return s && typeof s.access === 'string' && typeof s.refresh === 'string' ? s : null;
    } catch {
      return null;
    }
  }

  /** E-Mail des angemeldeten Kontos */
  angemeldet(): string | null {
    return this.sitzung()?.email ?? null;
  }

  private async anfrage(pfad: string, koerper: unknown, token?: string): Promise<Response> {
    try {
      return await fetch(`${this.zugang.url}${pfad}`, {
        method: 'POST',
        headers: {
          apikey: this.zugang.schluessel,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(koerper),
        signal: AbortSignal.timeout(ZEITLIMIT),
      });
    } catch {
      throw new AbgleichFehler('Keine Verbindung zur Cloud. Das Programm arbeitet hier weiter und gleicht später ab.', 'verbindung');
    }
  }

  private merke(antwort: { access_token: string; refresh_token: string; expires_in?: number; expires_at?: number }, email: string): Sitzung {
    const s: Sitzung = {
      access: antwort.access_token,
      refresh: antwort.refresh_token,
      ablauf: antwort.expires_at ?? Math.floor(Date.now() / 1000) + (antwort.expires_in ?? 3600),
      email,
    };
    this.tresor.schreibe(JSON.stringify(s));
    return s;
  }

  async anmelden(email: string, passwort: string): Promise<void> {
    const antwort = await this.anfrage('/auth/v1/token?grant_type=password', { email, password: passwort });
    if (!antwort.ok) {
      if (antwort.status === 400 || antwort.status === 401 || antwort.status === 422) {
        throw new AbgleichFehler('E-Mail-Adresse oder Passwort stimmen nicht.', 'abgemeldet');
      }
      throw new AbgleichFehler(`Anmeldung fehlgeschlagen (${antwort.status}).`, 'cloud');
    }
    const daten = (await antwort.json()) as { access_token: string; refresh_token: string; expires_in?: number; expires_at?: number; user?: { email?: string } };
    this.merke(daten, daten.user?.email ?? email);
  }

  async abmelden(): Promise<void> {
    const s = this.sitzung();
    this.tresor.schreibe(null);
    if (s) {
      // Sitzung auch in der Cloud beenden; klappt das nicht (offline), läuft sie dort von selbst ab.
      // Nur diese: Ohne scope=local beendet Supabase die Sitzungen aller Geräte des Kontos.
      await this.anfrage('/auth/v1/logout?scope=local', {}, s.access).catch(() => null);
    }
  }

  private async erneuere(s: Sitzung): Promise<Sitzung> {
    this.erneuerung ??= (async () => {
      const antwort = await this.anfrage('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh });
      if (!antwort.ok) {
        if (antwort.status >= 400 && antwort.status < 500) {
          this.tresor.schreibe(null);
          throw new AbgleichFehler('Die Anmeldung ist abgelaufen. Bitte in den Einstellungen neu anmelden.', 'abgemeldet');
        }
        throw new AbgleichFehler(`Die Cloud antwortet nicht richtig (${antwort.status}).`, 'verbindung');
      }
      return this.merke(await antwort.json(), s.email);
    })().finally(() => {
      this.erneuerung = null;
    });
    return this.erneuerung;
  }

  private async token(): Promise<Sitzung> {
    const s = this.sitzung();
    if (!s) throw new AbgleichFehler('Nicht angemeldet.', 'abgemeldet');
    if (s.ablauf - 60 < Date.now() / 1000) return this.erneuere(s);
    return s;
  }

  private async rpc<T>(name: string, argumente: Record<string, unknown>): Promise<T> {
    let s = await this.token();
    let antwort = await this.anfrage(`/rest/v1/rpc/${name}`, argumente, s.access);
    if (antwort.status === 401) {
      // Zugang abgelaufen (z. B. Rechner war im Ruhezustand): einmal erneuern
      s = await this.erneuere(s);
      antwort = await this.anfrage(`/rest/v1/rpc/${name}`, argumente, s.access);
    }
    if (antwort.ok) return (await antwort.json()) as T;
    let fehler: { code?: string; message?: string } = {};
    try {
      fehler = (await antwort.json()) as typeof fehler;
    } catch {
      // kein JSON
    }
    if (antwort.status === 401 || fehler.code === '28000') {
      throw new AbgleichFehler('Die Anmeldung ist abgelaufen. Bitte in den Einstellungen neu anmelden.', 'abgemeldet');
    }
    if (fehler.code === 'PGRST202' || fehler.code === '42883') {
      throw new AbgleichFehler('In der Cloud fehlen die Abgleich-Funktionen (supabase/abgleich.sql einspielen).', 'cloud');
    }
    if (fehler.code === '42501') throw new AbgleichFehler('Dieses Konto hat keinen Zugriff auf die Daten.', 'cloud');
    if (antwort.status >= 500) {
      throw new AbgleichFehler(`Die Cloud ist gerade nicht erreichbar (${antwort.status}).`, 'verbindung');
    }
    throw new AbgleichFehler(`Die Cloud hat die Anfrage abgelehnt: ${fehler.message ?? antwort.status}`, 'cloud');
  }

  betrieb(): Promise<{ betrieb: string; folge: number; anzahl: number }> {
    return this.rpc('abgleich_anmelden', {});
  }

  hochladen(betrieb: string, geraet: string, posten: Posten[]): Promise<{ ergebnisse: Ergebnis[] }> {
    return this.rpc('abgleich_hochladen', { p_betrieb: betrieb, p_geraet: geraet, p_posten: posten });
  }

  holen(betrieb: string, ab: number, anzahl: number): Promise<CloudSatz[]> {
    return this.rpc('abgleich_holen', { p_betrieb: betrieb, p_ab: ab, p_anzahl: anzahl });
  }

  stand(betrieb: string): Promise<CloudStand> {
    return this.rpc('abgleich_stand', { p_betrieb: betrieb });
  }
}
