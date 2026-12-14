// Edge Function "wunsch-steuerung": Webhook für die Knöpfe in Telegram und
// Rückmeldungen des GitHub-Workflows. Die Logik steht in ../_shared/wunsch.ts.
// Bereitstellen: tools/wunsch-einrichten.ts (ohne JWT-Prüfung; Telegram und
// der Workflow weisen sich mit je einem eigenen Geheimnis aus).

import { githubUeber, rpcUeber, steuerungFunktion, telegramUeber } from '../_shared/wunsch.ts';
import { geheimerSchluessel, umgebung } from '../_shared/umgebung.ts';

const inhaber = Number(umgebung('TELEGRAM_CHAT_ID'));

Deno.serve(
  steuerungFunktion({
    telegramGeheimnis: umgebung('TELEGRAM_GEHEIMNIS'),
    rueckmeldungGeheimnis: umgebung('WUNSCH_RUECKMELDUNG'),
    inhaber,
    rpc: rpcUeber(umgebung('SUPABASE_URL'), geheimerSchluessel()),
    telegram: telegramUeber(umgebung('TELEGRAM_TOKEN'), inhaber),
    github: githubUeber(umgebung('GITHUB_REPO'), umgebung('GITHUB_SCHLUESSEL')),
  }),
);
