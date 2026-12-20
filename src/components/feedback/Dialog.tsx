import Close from '@mui/icons-material/Close';
import { useEffect, useId, useRef, type ReactNode } from 'react';

import type { Translate } from '../../shared/i18n/i18n';

export function Dialog({ title, children, onClose, t, placement = 'end' }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  t: Translate;
  placement?: 'start' | 'end' | 'center';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const invoker = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    const focused = document.activeElement;
    invoker.current = focused instanceof HTMLElement ? focused : null;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const close = () => {
    ref.current?.close();
    invoker.current?.focus();
    onClose();
  };

  return (
    <dialog ref={ref} className={`dialog dialog-${placement}`} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="dialog-content">
        <div className="dialog-header">
          <h2 id={titleId}>{title}</h2>
          <button className="icon-button" type="button" aria-label={t('close')} onClick={close}><Close fontSize="small" /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
