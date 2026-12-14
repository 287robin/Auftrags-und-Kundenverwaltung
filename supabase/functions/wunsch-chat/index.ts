// Edge Function "wunsch-chat": Das Programm schickt den Chatverlauf, Claude
// antwortet oder reicht den Wunsch ein. Die Logik steht in ../_shared/wunsch.ts.
// Bereitstellen: tools/wunsch-einrichten.ts (ohne JWT-Prüfung, die Funktion
// prüft den öffentlichen Schlüssel selbst).

import Anthropic from 'npm:@anthropic-ai/sdk@^1.20.0';
import { chatFunktion, rpcUeber, telegramUeber, werteAntwortAus } from '../_shared/wunsch.ts';
import type { ClaudeNachricht } from '../_shared/wunsch.ts';
import { geheimerSchluessel, oeffentlicheSchluessel, umgebung } from '../_shared/umgebung.ts';

// Edge Functions laufen höchstens 150 Sekunden.
const anthropic = new Anthropic({ apiKey: umgebung('ANTHROPIC_API_KEY'), timeout: 100_000, maxRetries: 1 });

Deno.serve(
  chatFunktion({
    oeffentlicheSchluessel: oeffentlicheSchluessel(),
    rpc: rpcUeber(umgebung('SUPABASE_URL'), geheimerSchluessel()),
    claude: async (anfrage) => {
      const nachricht = await anthropic.beta.messages.create(anfrage);
      return werteAntwortAus(nachricht as ClaudeNachricht);
    },
    telegram: telegramUeber(umgebung('TELEGRAM_TOKEN'), Number(umgebung('TELEGRAM_CHAT_ID'))),
  }),
);
