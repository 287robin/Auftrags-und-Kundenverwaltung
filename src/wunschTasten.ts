// Tastenbelegung im Eingabefeld des Wunsch-Chats: Enter sendet,
// Umschalt+Enter fügt eine neue Zeile ein. Der Hinweis unter dem Feld
// beschreibt genau dieses Verhalten.

export const TASTEN_HINWEIS = 'Enter sendet, Umschalt+Enter macht eine neue Zeile.';

interface Taste {
  key: string;
  shiftKey: boolean;
  /** Während einer Eingabehilfe (IME) gehört Enter zur Texteingabe. */
  isComposing: boolean;
}

/** true, wenn die Taste die Nachricht senden soll statt einen Zeilenumbruch einzufügen */
export function tasteSendet(t: Taste): boolean {
  return t.key === 'Enter' && !t.shiftKey && !t.isComposing;
}
