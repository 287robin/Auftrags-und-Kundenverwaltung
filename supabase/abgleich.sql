-- Online-Abgleich der Auftragsverwaltung: Schema für Supabase (Postgres).
--
-- Einmal im SQL-Editor des Supabase-Projekts ausführen. Erneutes Ausführen
-- schadet nicht: Tabellen bleiben mit ihrem Inhalt, Funktionen werden ersetzt.
--
-- Aufbau
-- - Jeder Datensatz (Kunde, Auftrag, gemeinsame Einstellung) liegt als JSON-
--   Dokument in "datensaetze". Zahlen sind in jsonb exakte Dezimalzahlen
--   (numeric): 95.106 bleibt 95.106, es wird nichts gerundet.
-- - Jede Änderung bekommt eine neue Versionsnummer. Gespeichert wird nur, wenn
--   das Gerät die aktuelle Version kannte; sonst meldet die Funktion einen
--   Konflikt, und das Gerät führt die Änderungen zusammen oder fragt nach.
--   Es gibt also kein stilles Überschreiben.
-- - "folge" zählt alle Änderungen eines Betriebs der Reihe nach. Ein Gerät holt
--   alles mit einer höheren Folgenummer als der zuletzt gesehenen.
-- - "protokoll" hält jede Änderung mit altem und neuem Stand fest.
-- - An die Tabellen selbst kommt niemand heran (Row Level Security ohne
--   Freigaben). Alles läuft über die Funktionen unten, und die prüfen, ob der
--   angemeldete Benutzer zum Betrieb gehört.

create table if not exists public.betriebe (
  id          uuid primary key default gen_random_uuid(),
  erstellt_am timestamptz not null default now()
);

create table if not exists public.mitglieder (
  betrieb_id  uuid not null references public.betriebe (id) on delete cascade,
  benutzer_id uuid not null references auth.users (id) on delete cascade,
  primary key (betrieb_id, benutzer_id)
);
create index if not exists mitglieder_benutzer on public.mitglieder (benutzer_id);

create sequence if not exists public.abgleich_folge;

create table if not exists public.datensaetze (
  betrieb_id    uuid not null references public.betriebe (id) on delete cascade,
  uid           text not null,
  art           text not null check (art in ('kunde', 'auftrag', 'einstellung')),
  version       bigint not null check (version > 0),
  folge         bigint not null,
  daten         jsonb,
  geloescht     boolean not null default false,
  geaendert_am  timestamptz not null default now(),
  geaendert_von uuid,
  geraet        text not null default '',
  primary key (betrieb_id, uid),
  check (geloescht = (daten is null))
);
create index if not exists datensaetze_folge on public.datensaetze (betrieb_id, folge);
-- Ein Kundenname darf je Betrieb nur einmal vorkommen (wie im Programm).
create unique index if not exists datensaetze_kundenname
  on public.datensaetze (betrieb_id, (daten ->> 'nameSchluessel'))
  where art = 'kunde' and not geloescht;
create index if not exists datensaetze_kunde
  on public.datensaetze (betrieb_id, (daten ->> 'kunde'))
  where art = 'auftrag' and not geloescht;

create table if not exists public.protokoll (
  id          bigint generated always as identity primary key,
  betrieb_id  uuid not null references public.betriebe (id) on delete cascade,
  uid         text not null,
  art         text not null,
  version     bigint not null,
  -- Kennung der Änderung vom Gerät: kommt dieselbe Änderung nach einem
  -- Verbindungsabbruch noch einmal, wird sie erkannt und nicht doppelt gebucht.
  aenderung   uuid not null,
  vorher      jsonb,
  nachher     jsonb,
  benutzer_id uuid,
  geraet      text not null default '',
  zeit        timestamptz not null default now()
);
create unique index if not exists protokoll_aenderung on public.protokoll (betrieb_id, aenderung);
create index if not exists protokoll_uid on public.protokoll (betrieb_id, uid, version);

alter table public.betriebe enable row level security;
alter table public.mitglieder enable row level security;
alter table public.datensaetze enable row level security;
alter table public.protokoll enable row level security;
revoke all on public.betriebe, public.mitglieder, public.datensaetze, public.protokoll from public, anon, authenticated;
revoke all on sequence public.abgleich_folge from public, anon, authenticated;

-- ---------- Hilfsfunktionen ----------

create or replace function public.abgleich_pruefe_zugriff(p_betrieb uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Nicht angemeldet.' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.mitglieder m where m.betrieb_id = p_betrieb and m.benutzer_id = auth.uid()
  ) then
    raise exception 'Kein Zugriff auf diesen Betrieb.' using errcode = '42501';
  end if;
end;
$$;

-- Prüft ein Dokument, bevor es gespeichert wird. Vor allem: Mengen und Preise
-- müssen Zahlen sein (oder leer), nie Text.
create or replace function public.abgleich_pruefe_daten(p_art text, p_daten jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_feld text;
begin
  if jsonb_typeof(p_daten) <> 'object' then
    return 'Dokument ist kein Objekt';
  end if;
  if octet_length(p_daten::text) > 65536 then
    return 'Dokument ist zu groß';
  end if;
  if p_art = 'auftrag' then
    foreach v_feld in array array['stk', 'ekNetto', 'vkNetto', 'vkBrutto', 'vkGesamtManuell', 'position'] loop
      if coalesce(jsonb_typeof(p_daten -> v_feld), 'fehlt') not in ('number', 'null') then
        return format('Feld %s ist keine Zahl', v_feld);
      end if;
    end loop;
    if coalesce(jsonb_typeof(p_daten -> 'kunde'), 'fehlt') <> 'string' then
      return 'Auftrag ohne Kunde';
    end if;
    if coalesce(jsonb_typeof(p_daten -> 'eigene'), 'fehlt') <> 'object' then
      return 'Feld eigene ist kein Objekt';
    end if;
  elsif p_art = 'kunde' then
    if coalesce(jsonb_typeof(p_daten -> 'name'), 'fehlt') <> 'string' or coalesce(p_daten ->> 'name', '') = '' then
      return 'Kunde ohne Namen';
    end if;
    if coalesce(jsonb_typeof(p_daten -> 'nameSchluessel'), 'fehlt') <> 'string' then
      return 'Kunde ohne Namensschlüssel';
    end if;
  elsif p_art = 'einstellung' then
    if not (p_daten ? 'wert') then
      return 'Einstellung ohne Wert';
    end if;
  end if;
  return null;
end;
$$;

-- ---------- Funktionen für das Programm ----------

-- Liefert den Betrieb des angemeldeten Benutzers. Hat er noch keinen (erste
-- Anmeldung), wird einer angelegt.
create or replace function public.abgleich_anmelden()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_betrieb uuid;
begin
  if auth.uid() is null then
    raise exception 'Nicht angemeldet.' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('abgleich-anmelden:' || auth.uid()::text, 0));
  select m.betrieb_id into v_betrieb
    from public.mitglieder m
    where m.benutzer_id = auth.uid()
    order by m.betrieb_id
    limit 1;
  if v_betrieb is null then
    insert into public.betriebe default values returning id into v_betrieb;
    insert into public.mitglieder (betrieb_id, benutzer_id) values (v_betrieb, auth.uid());
  end if;
  return jsonb_build_object(
    'betrieb', v_betrieb,
    'folge', coalesce((select max(d.folge) from public.datensaetze d where d.betrieb_id = v_betrieb), 0),
    'anzahl', (select count(*) from public.datensaetze d where d.betrieb_id = v_betrieb and not d.geloescht)
  );
end;
$$;

-- Nimmt Änderungen eines Geräts entgegen, alle in einer Transaktion.
-- p_posten: [{ uid, art, basis, daten, aenderung }]
--   basis     Version, auf der die Änderung beruht (0 = neu)
--   daten     neues Dokument oder null zum Löschen
--   aenderung UUID der Änderung (für doppelt gesendete Änderungen)
-- Ergebnis je Posten: status ok (mit neuer version), konflikt (mit dem Stand in
-- der Cloud), kunde_fehlt, name_vergeben (mit dem anderen Kunden),
-- hat_auftraege oder unbekannt.
create or replace function public.abgleich_hochladen(p_betrieb uuid, p_geraet text, p_posten jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p            jsonb;
  v_uid        text;
  v_art        text;
  v_basis      bigint;
  v_daten      jsonb;
  v_aenderung  uuid;
  v_fehler     text;
  v_alt        public.datensaetze%rowtype;
  v_gefunden   boolean;
  v_version    bigint;
  v_folge      bigint;
  v_anderer    public.datensaetze%rowtype;
  v_ergebnisse jsonb := '[]'::jsonb;
begin
  perform public.abgleich_pruefe_zugriff(p_betrieb);
  if jsonb_typeof(p_posten) is distinct from 'array' or jsonb_array_length(p_posten) > 500 then
    raise exception 'Ungültige Liste von Änderungen.' using errcode = '22023';
  end if;
  -- Schreibvorgänge eines Betriebs nacheinander: So entspricht die Folgenummer
  -- der Reihenfolge, in der die Änderungen sichtbar werden.
  perform pg_advisory_xact_lock(hashtextextended('abgleich:' || p_betrieb::text, 0));

  for p in select value from jsonb_array_elements(p_posten) loop
    v_uid := p ->> 'uid';
    v_art := p ->> 'art';
    v_daten := case when jsonb_typeof(p -> 'daten') = 'object' then p -> 'daten' else null end;
    begin
      v_basis := (p ->> 'basis')::bigint;
      v_aenderung := (p ->> 'aenderung')::uuid;
    exception when others then
      raise exception 'Ungültige Änderung: %', left(p::text, 200) using errcode = '22023';
    end;
    if v_uid is null or v_uid !~ '^[0-9a-z][0-9a-z_-]{0,63}$'
       or v_art is null or v_art not in ('kunde', 'auftrag', 'einstellung')
       or v_basis is null or v_basis < 0 or v_aenderung is null
       -- "daten" muss da sein: Fehlt es, wäre das sonst ein Löschen.
       or not (p ? 'daten') or jsonb_typeof(p -> 'daten') not in ('object', 'null') then
      raise exception 'Ungültige Änderung: %', left(p::text, 200) using errcode = '22023';
    end if;
    if v_daten is not null then
      v_fehler := public.abgleich_pruefe_daten(v_art, v_daten);
      if v_fehler is not null then
        raise exception 'Ungültige Daten für %: %', v_uid, v_fehler using errcode = '22023';
      end if;
    end if;

    -- Schon einmal angekommen (Antwort ging unterwegs verloren)?
    select pr.version into v_version
      from public.protokoll pr
      where pr.betrieb_id = p_betrieb and pr.aenderung = v_aenderung;
    if found then
      v_ergebnisse := v_ergebnisse || jsonb_build_object('uid', v_uid, 'status', 'ok', 'version', v_version);
      continue;
    end if;

    select * into v_alt
      from public.datensaetze d
      where d.betrieb_id = p_betrieb and d.uid = v_uid
      for update;
    v_gefunden := found;

    if v_gefunden then
      if v_alt.art <> v_art then
        raise exception 'Datensatz % hat eine andere Art.', v_uid using errcode = '22023';
      end if;
      if v_alt.version <> v_basis then
        v_ergebnisse := v_ergebnisse || jsonb_build_object(
          'uid', v_uid, 'status', 'konflikt',
          'version', v_alt.version, 'daten', v_alt.daten, 'geloescht', v_alt.geloescht);
        continue;
      end if;
      -- Nichts geändert: keine neue Version.
      if (v_alt.geloescht and v_daten is null) or (not v_alt.geloescht and v_alt.daten = v_daten) then
        v_ergebnisse := v_ergebnisse || jsonb_build_object('uid', v_uid, 'status', 'ok', 'version', v_alt.version);
        continue;
      end if;
    else
      if v_basis <> 0 then
        v_ergebnisse := v_ergebnisse || jsonb_build_object('uid', v_uid, 'status', 'unbekannt');
        continue;
      end if;
      if v_daten is null then
        v_ergebnisse := v_ergebnisse || jsonb_build_object('uid', v_uid, 'status', 'ok', 'version', 0);
        continue;
      end if;
    end if;

    -- Zusammenhänge prüfen
    if v_daten is not null and v_art = 'auftrag' then
      if not exists (
        select 1 from public.datensaetze k
        where k.betrieb_id = p_betrieb and k.uid = v_daten ->> 'kunde' and k.art = 'kunde' and not k.geloescht
      ) then
        v_ergebnisse := v_ergebnisse || jsonb_build_object('uid', v_uid, 'status', 'kunde_fehlt');
        continue;
      end if;
    end if;
    if v_daten is not null and v_art = 'kunde' then
      select * into v_anderer
        from public.datensaetze k
        where k.betrieb_id = p_betrieb and k.art = 'kunde' and not k.geloescht
          and k.daten ->> 'nameSchluessel' = v_daten ->> 'nameSchluessel' and k.uid <> v_uid;
      if found then
        v_ergebnisse := v_ergebnisse || jsonb_build_object(
          'uid', v_uid, 'status', 'name_vergeben',
          'anderer', jsonb_build_object('uid', v_anderer.uid, 'version', v_anderer.version, 'daten', v_anderer.daten));
        continue;
      end if;
    end if;
    if v_daten is null and v_art = 'kunde' then
      if exists (
        select 1 from public.datensaetze a
        where a.betrieb_id = p_betrieb and a.art = 'auftrag' and not a.geloescht and a.daten ->> 'kunde' = v_uid
      ) then
        v_ergebnisse := v_ergebnisse || jsonb_build_object(
          'uid', v_uid, 'status', 'hat_auftraege', 'version', v_alt.version, 'daten', v_alt.daten);
        continue;
      end if;
    end if;

    -- Speichern
    v_version := case when v_gefunden then v_alt.version + 1 else 1 end;
    v_folge := nextval('public.abgleich_folge');
    insert into public.datensaetze as d
        (betrieb_id, uid, art, version, folge, daten, geloescht, geaendert_am, geaendert_von, geraet)
      values (p_betrieb, v_uid, v_art, v_version, v_folge, v_daten, v_daten is null, now(), auth.uid(), left(coalesce(p_geraet, ''), 100))
      on conflict (betrieb_id, uid) do update set
        version = excluded.version,
        folge = excluded.folge,
        daten = excluded.daten,
        geloescht = excluded.geloescht,
        geaendert_am = excluded.geaendert_am,
        geaendert_von = excluded.geaendert_von,
        geraet = excluded.geraet;
    insert into public.protokoll (betrieb_id, uid, art, version, aenderung, vorher, nachher, benutzer_id, geraet)
      values (p_betrieb, v_uid, v_art, v_version, v_aenderung,
              case when v_gefunden then v_alt.daten end, v_daten, auth.uid(), left(coalesce(p_geraet, ''), 100));
    v_ergebnisse := v_ergebnisse || jsonb_build_object('uid', v_uid, 'status', 'ok', 'version', v_version);
  end loop;

  return jsonb_build_object('ergebnisse', v_ergebnisse);
end;
$$;

-- Alle Datensätze mit einer höheren Folgenummer als p_ab, der Reihe nach.
create or replace function public.abgleich_holen(p_betrieb uuid, p_ab bigint, p_anzahl integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.abgleich_pruefe_zugriff(p_betrieb);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'uid', d.uid, 'art', d.art, 'version', d.version, 'folge', d.folge,
             'daten', d.daten, 'geloescht', d.geloescht) order by d.folge)
    from (
      select * from public.datensaetze x
      where x.betrieb_id = p_betrieb and x.folge > coalesce(p_ab, 0)
      order by x.folge
      limit least(greatest(coalesce(p_anzahl, 500), 1), 1000)
    ) d
  ), '[]'::jsonb);
end;
$$;

-- Kennzahlen zum Gegenprüfen: Anzahl und exakte Summen (als Text, damit auf
-- dem Weg nichts gerundet wird).
create or replace function public.abgleich_stand(p_betrieb uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  perform public.abgleich_pruefe_zugriff(p_betrieb);
  select jsonb_build_object(
      'folge', coalesce(max(d.folge), 0),
      'kunden', count(*) filter (where d.art = 'kunde' and not d.geloescht),
      'auftraege', count(*) filter (where d.art = 'auftrag' and not d.geloescht),
      'summen', jsonb_build_object(
        'stk', coalesce(sum((d.daten ->> 'stk')::numeric) filter (where d.art = 'auftrag' and not d.geloescht), 0)::text,
        'ekNetto', coalesce(sum((d.daten ->> 'ekNetto')::numeric) filter (where d.art = 'auftrag' and not d.geloescht), 0)::text,
        'vkNetto', coalesce(sum((d.daten ->> 'vkNetto')::numeric) filter (where d.art = 'auftrag' and not d.geloescht), 0)::text,
        'vkBrutto', coalesce(sum((d.daten ->> 'vkBrutto')::numeric) filter (where d.art = 'auftrag' and not d.geloescht), 0)::text,
        'vkGesamtManuell', coalesce(sum((d.daten ->> 'vkGesamtManuell')::numeric) filter (where d.art = 'auftrag' and not d.geloescht), 0)::text
      ))
    into v
    from public.datensaetze d
    where d.betrieb_id = p_betrieb;
  return v;
end;
$$;

-- Nur angemeldete Benutzer dürfen die Funktionen aufrufen; die Hilfsfunktionen
-- gar niemand von außen.
revoke all on function public.abgleich_pruefe_zugriff(uuid) from public, anon, authenticated;
revoke all on function public.abgleich_pruefe_daten(text, jsonb) from public, anon, authenticated;
revoke all on function public.abgleich_anmelden() from public, anon;
revoke all on function public.abgleich_hochladen(uuid, text, jsonb) from public, anon;
revoke all on function public.abgleich_holen(uuid, bigint, integer) from public, anon;
revoke all on function public.abgleich_stand(uuid) from public, anon;
grant execute on function public.abgleich_anmelden() to authenticated;
grant execute on function public.abgleich_hochladen(uuid, text, jsonb) to authenticated;
grant execute on function public.abgleich_holen(uuid, bigint, integer) to authenticated;
grant execute on function public.abgleich_stand(uuid) to authenticated;
