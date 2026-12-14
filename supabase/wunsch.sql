-- Wunsch-Chat: Wünsche aus dem Programm, freigegeben über Telegram.
--
-- Einmal im SQL-Editor des Supabase-Projekts ausführen (wie abgleich.sql).
-- Erneutes Ausführen schadet nicht: Tabellen bleiben mit ihrem Inhalt,
-- Funktionen werden ersetzt.
--
-- Ablauf
-- - Im Programm beschreibt ein Benutzer einen Wunsch im Chat. Die Edge Function
--   "wunsch-chat" fragt Claude; ist der Wunsch abgestimmt, legt sie ihn hier an
--   und schickt ihn dem Inhaber über Telegram.
-- - Jeder Klick in Telegram ist ein Statuswechsel. "wunsch_wechsel" führt ihn
--   nur aus, wenn der Wunsch noch im erwarteten Status ist: Ein doppelter Klick
--   oder eine wiederholte Nachricht löst also nichts zweimal aus.
-- - Zähler begrenzen Nachrichten und Einreichungen je Installation und
--   insgesamt (gleitend über 24 Stunden), damit die Kosten gedeckelt sind.
-- - An Tabellen und Funktionen kommt nur der geheime Schlüssel der Edge
--   Functions (Rolle service_role); Programm und Browser nicht.

create table if not exists public.wuensche (
  id                 uuid primary key default gen_random_uuid(),
  erstellt_am        timestamptz not null default now(),
  geaendert_am       timestamptz not null default now(),
  installation       text not null,
  betrieb            text not null default '',
  programmversion    text not null default '',
  titel              text not null,
  zusammenfassung    text not null,
  plan               jsonb not null default '[]',
  risiko             text not null check (risiko in ('gering', 'mittel', 'hoch')),
  risiko_grund       text not null default '',
  verlauf            jsonb not null default '[]',
  status             text not null default 'eingereicht' check (status in (
                       'eingereicht', 'abgelehnt', 'in_arbeit', 'fertig', 'fehler',
                       'veroeffentlichung', 'veroeffentlicht', 'verworfen')),
  telegram_nachricht bigint,
  pr_nummer          integer,
  pr_url             text,
  neue_version       text,
  hinweis            text not null default ''
);
create index if not exists wuensche_zeit on public.wuensche (erstellt_am);

create table if not exists public.wunsch_anfragen (
  id           bigint generated always as identity primary key,
  erstellt_am  timestamptz not null default now(),
  installation text not null
);
create index if not exists wunsch_anfragen_zeit on public.wunsch_anfragen (erstellt_am);

alter table public.wuensche enable row level security;
alter table public.wunsch_anfragen enable row level security;
revoke all on public.wuensche, public.wunsch_anfragen from public, anon, authenticated;

-- Zählt eine Chat-Nachricht, wenn die Grenzen es erlauben.
create or replace function public.wunsch_anfrage(p_installation text, p_je_installation integer, p_gesamt integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Gleichzeitige Anfragen nacheinander, damit keine Grenze überschritten wird.
  perform pg_advisory_xact_lock(hashtext('wunsch_anfrage'));
  delete from public.wunsch_anfragen where erstellt_am < now() - interval '7 days';
  if (select count(*) from public.wunsch_anfragen where erstellt_am > now() - interval '1 day') >= p_gesamt then
    return false;
  end if;
  if (select count(*) from public.wunsch_anfragen
      where erstellt_am > now() - interval '1 day' and installation = p_installation) >= p_je_installation then
    return false;
  end if;
  insert into public.wunsch_anfragen (installation) values (p_installation);
  return true;
end;
$$;

-- Legt einen abgestimmten Wunsch an. null: Grenze für heute erreicht.
create or replace function public.wunsch_einreichen(
  p_installation text,
  p_betrieb text,
  p_programmversion text,
  p_titel text,
  p_zusammenfassung text,
  p_plan jsonb,
  p_risiko text,
  p_risiko_grund text,
  p_verlauf jsonb,
  p_je_installation integer,
  p_gesamt integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('wunsch_einreichen'));
  if (select count(*) from public.wuensche where erstellt_am > now() - interval '1 day') >= p_gesamt then
    return null;
  end if;
  if (select count(*) from public.wuensche
      where erstellt_am > now() - interval '1 day' and installation = p_installation) >= p_je_installation then
    return null;
  end if;
  insert into public.wuensche (installation, betrieb, programmversion, titel, zusammenfassung, plan,
                               risiko, risiko_grund, verlauf)
  values (p_installation, p_betrieb, p_programmversion, p_titel, p_zusammenfassung, p_plan,
          p_risiko, p_risiko_grund, p_verlauf)
  returning id into v_id;
  return v_id;
end;
$$;

-- Wechselt den Status, aber nur aus einem der erwarteten Status (p_von; null:
-- aus jedem). p_nach null lässt den Status, wie er ist. Gibt den Wunsch ohne
-- Chatverlauf zurück, oder null, wenn er nicht (mehr) im erwarteten Status war.
create or replace function public.wunsch_wechsel(p_id uuid, p_von text[], p_nach text, p_daten jsonb default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  update public.wuensche w
     set status             = coalesce(p_nach, w.status),
         geaendert_am       = now(),
         telegram_nachricht = coalesce((p_daten ->> 'telegram_nachricht')::bigint, w.telegram_nachricht),
         pr_nummer          = coalesce((p_daten ->> 'pr_nummer')::integer, w.pr_nummer),
         pr_url             = coalesce(p_daten ->> 'pr_url', w.pr_url),
         neue_version       = coalesce(p_daten ->> 'neue_version', w.neue_version),
         hinweis            = coalesce(p_daten ->> 'hinweis', w.hinweis)
   where w.id = p_id
     and (p_von is null or w.status = any (p_von))
  returning to_jsonb(w) - 'verlauf' into v;
  return v;
end;
$$;

revoke all on function public.wunsch_anfrage(text, integer, integer) from public, anon, authenticated;
revoke all on function public.wunsch_einreichen(text, text, text, text, text, jsonb, text, text, jsonb, integer, integer)
  from public, anon, authenticated;
revoke all on function public.wunsch_wechsel(uuid, text[], text, jsonb) from public, anon, authenticated;
grant execute on function public.wunsch_anfrage(text, integer, integer) to service_role;
grant execute on function public.wunsch_einreichen(text, text, text, text, text, jsonb, text, text, jsonb, integer, integer)
  to service_role;
grant execute on function public.wunsch_wechsel(uuid, text[], text, jsonb) to service_role;
