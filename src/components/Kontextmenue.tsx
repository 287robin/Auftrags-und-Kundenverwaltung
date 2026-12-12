// Kontextmenü an der Mausposition (Rechtsklick). Es bleibt im Fenster, schließt
// bei einem Klick daneben, beim Scrollen und mit Esc und lässt sich mit den
// Pfeiltasten bedienen.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function Eintrag({
  icon,
  taste,
  gewaehlt,
  children,
  ...rest
}: {
  icon?: ReactNode;
  /** Tastenkürzel, rechts angezeigt */
  taste?: string;
  /** Eintrag einer Auswahl (z. B. Ausrichtung): true oder false zeigt, ob er gilt. */
  gewaehlt?: boolean;
} & ComponentProps<'button'>) {
  return (
    <button
      type="button"
      role={gewaehlt === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={gewaehlt}
      tabIndex={-1}
      {...rest}
    >
      <span className="menuesymbol">{icon}</span>
      <span>{children}</span>
      {taste && <kbd className="menuetaste">{taste}</kbd>}
      {gewaehlt && <span className="menuehaken">✓</span>}
    </button>
  );
}

interface Props {
  /** Mausposition beim Rechtsklick */
  x: number;
  y: number;
  titel: string;
  onSchliessen: () => void;
  children: ReactNode;
}

export function Kontextmenue({ x, y, titel, onSchliessen, children }: Props) {
  const menue = useRef<HTMLDivElement>(null);
  const [ort, setOrt] = useState({ x, y });

  // Im Fenster halten, auch wenn rechts oder unten wenig Platz ist. Nach jedem
  // Zeichnen, weil sich der Inhalt ändern kann (Umbenennen im Spaltenmenü).
  useLayoutEffect(() => {
    const el = menue.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const neu = {
      x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    };
    setOrt((alt) => (alt.x === neu.x && alt.y === neu.y ? alt : neu));
  });

  useEffect(() => {
    menue.current?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus();
  }, []);

  // Klick daneben, Scrollen oder Fensterwechsel schließt das Menü.
  useEffect(() => {
    const daneben = (e: Event) => {
      if (!menue.current?.contains(e.target as Node)) onSchliessen();
    };
    document.addEventListener('pointerdown', daneben, true);
    document.addEventListener('scroll', daneben, true);
    window.addEventListener('resize', onSchliessen);
    window.addEventListener('blur', onSchliessen);
    return () => {
      document.removeEventListener('pointerdown', daneben, true);
      document.removeEventListener('scroll', daneben, true);
      window.removeEventListener('resize', onSchliessen);
      window.removeEventListener('blur', onSchliessen);
    };
  }, [onSchliessen]);

  function taste(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onSchliessen();
      return;
    }
    // In einem Eingabefeld im Menü gehören die Pfeiltasten dem Feld.
    if ((e.target as HTMLElement).closest('form') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const eintraege = [...(menue.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    const jetzt = eintraege.indexOf(document.activeElement as HTMLElement);
    const ziel =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? eintraege.length - 1
          : (jetzt + (e.key === 'ArrowDown' ? 1 : -1) + eintraege.length) % eintraege.length;
    eintraege[ziel]?.focus();
  }

  return createPortal(
    <div
      ref={menue}
      className="kontextmenue"
      role="menu"
      aria-label={titel}
      style={{ left: ort.x, top: ort.y }}
      onKeyDown={taste}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}
