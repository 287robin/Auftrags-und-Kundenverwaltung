// Nachbau von Supabase für die Tests: ein echter Postgres (PGlite, läuft im
// Prozess) mit dem Schema aus supabase/abgleich.sql, dazu ein kleiner HTTP-Server,
// der Anmeldung (/auth/v1) und Funktionsaufrufe (/rest/v1/rpc) so beantwortet
// wie Supabase. So laufen die Tests durch denselben Code wie im Betrieb,
// einschließlich Netzwerk, Anmeldung und Erneuerung der Sitzung.

import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { Transaction } from '@electric-sql/pglite';

const SCHLUESSEL = 'sb_publishable_testschluessel';

const SUPABASE_GRUNDLAGE = `
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key, email text unique not null);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
`;

interface Token {
  benutzer: string;
  email: string;
  gueltigBis: number;
}

export interface CloudAttrappe {
  url: string;
  schluessel: string;
  pg: PGlite;
  /** Legt ein Konto an und gibt seine id zurück */
  konto(email: string, passwort: string): Promise<string>;
  /** Ruft eine Funktion als angemeldeter Benutzer auf (ohne HTTP) */
  rpc(benutzer: string | null, name: string, argumente: Record<string, unknown>): Promise<unknown>;
  /** Keine Verbindung mehr: Anfragen brechen ab */
  offline: boolean;
  /** Die nächste Funktionsantwort geht nach dem Ausführen verloren */
  verliereNaechsteAntwort: boolean;
  /** Alle Zugangsschlüssel laufen sofort ab */
  laufeAb(): void;
  /** Alle Sitzungen ungültig (z. B. Passwort geändert) */
  beendeSitzungen(): void;
  anfragen: number;
  schliesse(): Promise<void>;
}

export async function starteCloudAttrappe(): Promise<CloudAttrappe> {
  const pg = await PGlite.create();
  await pg.exec(SUPABASE_GRUNDLAGE);
  await pg.exec(readFileSync(join(import.meta.dirname, '..', '..', 'supabase', 'abgleich.sql'), 'utf8'));

  const konten = new Map<string, { id: string; passwort: string }>();
  // Jede Anmeldung ist eine Sitzung; Zugang und Erneuerung gehören zu ihr.
  const zugaenge = new Map<string, Token & { sitzung: string }>();
  const erneuerungen = new Map<string, { benutzer: string; email: string; sitzung: string }>();

  async function rpc(benutzer: string | null, name: string, argumente: Record<string, unknown>): Promise<unknown> {
    if (!/^[a-z_]+$/.test(name)) throw Object.assign(new Error('Funktion unbekannt'), { code: '42883' });
    return pg.transaction(async (tx: Transaction) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [benutzer ?? '']);
      await tx.query(benutzer ? 'set local role authenticated' : 'set local role anon');
      const namen = Object.keys(argumente);
      const werte = Object.values(argumente).map((w) => (w !== null && typeof w === 'object' ? JSON.stringify(w) : w));
      const r = await tx.query<{ r: unknown }>(
        `select public.${name}(${namen.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`,
        werte,
      );
      return r.rows[0].r;
    });
  }

  function neueSitzung(benutzer: string, email: string, sitzung: string = randomUUID()) {
    const access = randomBytes(16).toString('hex');
    const refresh = randomBytes(16).toString('hex');
    zugaenge.set(access, { benutzer, email, sitzung, gueltigBis: Date.now() + 3600_000 });
    erneuerungen.set(refresh, { benutzer, email, sitzung });
    return {
      access_token: access,
      refresh_token: refresh,
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: benutzer, email },
    };
  }

  const a: CloudAttrappe = {
    url: '',
    schluessel: SCHLUESSEL,
    pg,
    offline: false,
    verliereNaechsteAntwort: false,
    anfragen: 0,
    async konto(email, passwort) {
      const id = randomUUID();
      await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
      konten.set(email, { id, passwort });
      return id;
    },
    rpc,
    laufeAb() {
      for (const t of zugaenge.values()) t.gueltigBis = 0;
    },
    beendeSitzungen() {
      zugaenge.clear();
      erneuerungen.clear();
    },
    async schliesse() {
      server.closeAllConnections();
      await new Promise((fertig) => server.close(fertig));
      await pg.close();
    },
  };

  const server = createServer((req, res) => {
    a.anfragen += 1;
    if (a.offline) {
      req.socket.destroy();
      return;
    }
    const teile: Buffer[] = [];
    req.on('data', (t: Buffer) => teile.push(t));
    req.on('end', () => {
      void (async () => {
        const antworte = (status: number, inhalt: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(inhalt));
        };
        if (req.headers.apikey !== SCHLUESSEL) return antworte(401, { message: 'Invalid API key' });
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const koerper = teile.length ? JSON.parse(Buffer.concat(teile).toString('utf8')) : {};

        if (url.pathname === '/auth/v1/token') {
          const art = url.searchParams.get('grant_type');
          if (art === 'password') {
            const k = konten.get(koerper.email);
            if (!k || k.passwort !== koerper.password) {
              return antworte(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
            }
            return antworte(200, neueSitzung(k.id, koerper.email));
          }
          if (art === 'refresh_token') {
            const r = erneuerungen.get(koerper.refresh_token);
            if (!r) return antworte(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
            erneuerungen.delete(koerper.refresh_token); // nur einmal verwendbar, wie bei Supabase
            return antworte(200, neueSitzung(r.benutzer, r.email, r.sitzung));
          }
          return antworte(400, { error: 'unsupported_grant_type' });
        }

        const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
        if (url.pathname === '/auth/v1/logout') {
          // Wie Supabase: ohne scope ("global") endet jede Sitzung des Kontos,
          // mit scope=local nur die eigene.
          const t = bearer ? zugaenge.get(bearer) : undefined;
          if (t) {
            const betroffen = (x: { benutzer: string; sitzung: string }) =>
              url.searchParams.get('scope') === 'local' ? x.sitzung === t.sitzung : x.benutzer === t.benutzer;
            for (const [k, x] of zugaenge) if (betroffen(x)) zugaenge.delete(k);
            for (const [k, x] of erneuerungen) if (betroffen(x)) erneuerungen.delete(k);
          }
          res.writeHead(204).end();
          return;
        }

        const funktion = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url.pathname)?.[1];
        if (!funktion) return antworte(404, { message: 'Not found' });
        let benutzer: string | null = null;
        if (bearer) {
          const t = zugaenge.get(bearer);
          if (!t || t.gueltigBis < Date.now()) return antworte(401, { code: 'PGRST301', message: 'JWT expired' });
          benutzer = t.benutzer;
        }
        try {
          const ergebnis = await rpc(benutzer, funktion, koerper);
          if (a.verliereNaechsteAntwort) {
            a.verliereNaechsteAntwort = false;
            req.socket.destroy();
            return;
          }
          antworte(200, ergebnis);
        } catch (fehler) {
          const f = fehler as { code?: string; message?: string };
          if (f.code === '42883') return antworte(404, { code: 'PGRST202', message: f.message });
          antworte(f.code === '42501' ? 403 : 400, { code: f.code, message: f.message });
        }
      })();
    });
  });
  await new Promise<void>((fertig) => server.listen(0, '127.0.0.1', fertig));
  a.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return a;
}

/** Ablage für die Sitzung im Speicher */
export function speicherTresor() {
  let inhalt: string | null = null;
  return {
    lies: () => inhalt,
    schreibe: (neu: string | null) => {
      inhalt = neu;
    },
  };
}
