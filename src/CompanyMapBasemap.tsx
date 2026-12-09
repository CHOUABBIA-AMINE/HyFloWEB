import { useId, useRef, useState } from 'react';
import MapOutlined from '@mui/icons-material/MapOutlined';

import type { Translate } from './i18n';

const choices = [
  { mode: 'standard', label: 'gisStandard' },
  { mode: 'online', label: 'gisSatelliteOnline' },
  { mode: 'local', label: 'gisSatelliteLocal' },
] as const;

type Mode = typeof choices[number]['mode'];

export function CompanyMapBasemap({ active, pending, disabled, onChoose, t }: {
  active: Mode;
  pending?: Mode;
  disabled: boolean;
  onChoose: (mode: Mode) => void;
  t: Translate;
}) {
  const panelId = useId();
  const noticeId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <div className="company-map-basemap" onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }}>
      <button ref={trigger} type="button" aria-label={t('gisBasemap')} title={t('gisBasemap')}
        aria-expanded={open} aria-controls={panelId} disabled={disabled} onClick={() => setOpen(value => !value)}>
        <MapOutlined fontSize="small" aria-hidden="true" />
      </button>
      <fieldset id={panelId} className="company-basemap-panel" hidden={!open} disabled={disabled}>
        <legend className="sr-only">{t('gisBasemap')}</legend>
        {choices.map(({ mode, label }) => (
          <button key={mode} type="button" aria-pressed={mode === active}
            aria-describedby={mode === 'online' ? noticeId : undefined}
            onClick={() => {
              if (mode !== pending && (mode !== active || pending)) onChoose(mode);
            }}>{t(label)}</button>
        ))}
        <p id={noticeId}>{t('gisOnlineNotice')}</p>
      </fieldset>
    </div>
  );
}
