// Modales Fenster auf Basis des <dialog>-Elements: Der Browser übernimmt
// Fokusfalle und Schließen mit Esc.

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { IconSchliessen } from './Icons.tsx';

interface Props {
  titel: string;
  untertitel?: string;
  breit?: boolean;
  /** Zusätzliche CSS-Klasse, etwa für eine eigene Breite */
  klasse?: string;
  onSchliessen: () => void;
  children: ReactNode;
}

export function Dialog({ titel, untertitel, breit, klasse, onSchliessen, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // showModal() setzt den Fokus selbst; das gewünschte Startfeld danach gezielt anwählen.
    dialog?.querySelector<HTMLElement>('[data-startfokus="true"]')?.focus();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={['dialog', breit && 'breit', klasse].filter(Boolean).join(' ')}
      onCancel={(e) => {
        e.preventDefault();
        // React reicht das Ereignis an umgebende Dialoge weiter; Esc soll nur den obersten schließen.
        e.stopPropagation();
        if (e.target === e.currentTarget) onSchliessen();
      }}
    >
      <header className="dialogkopf">
        <div>
          <h2>{titel}</h2>
          {untertitel && <p>{untertitel}</p>}
        </div>
        <button type="button" className="knopf nur-icon" onClick={onSchliessen} aria-label="Schließen">
          <IconSchliessen />
        </button>
      </header>
      {children}
    </dialog>
  );
}
