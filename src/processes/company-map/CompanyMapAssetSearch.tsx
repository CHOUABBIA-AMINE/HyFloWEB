import { useEffect, useId, useRef, useState } from 'react';
import Search from '@mui/icons-material/Search';
import FilterAltOff from '@mui/icons-material/FilterAltOff';

import type { Translate } from '../../shared/i18n/i18n';
import type { MapCandidate } from './useCompanyMapSelection';

export function CompanyMapAssetSearch({ candidates, overlap, dismiss, onOpen, onCenter, ready, expanded, onToggle, onClose, feedback, feedbackId, focusKey, pendingKey, focusMessage, focusError, onFilter, onClear, t }: {
  candidates: readonly MapCandidate[];
  overlap: readonly string[];
  dismiss: () => void;
  onOpen: (key: string) => void;
  onCenter: (key: string) => void;
  ready: boolean;
  expanded: boolean;
  onToggle: () => void;
  onClose: () => void;
  feedback?: string;
  feedbackId?: string;
  focusKey?: string;
  pendingKey?: string;
  focusMessage?: string;
  focusError: boolean;
  onFilter: (key: string) => void;
  onClear: () => void;
  t: Translate;
}) {
  const [query, setQuery] = useState('');
  const id = useId();
  const focusId = useId();
  const focusDescription = [feedbackId, focusMessage ? focusId : undefined].filter(Boolean).join(' ') || undefined;
  const canClear = !!focusKey || !!pendingKey;
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();
  const rank = (item: MapCandidate) => [item.code, item.label].some(value => value.toLowerCase() === needle) ? 0 : 1;
  const matches = needle ? candidates.filter(item => [item.code, item.label].some(value => value.toLowerCase().includes(needle)))
    .sort((a, b) => rank(a) - rank(b) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
      (a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) : [];
  const choices = overlap.map(key => candidates.find(item => item.key === key && !item.filtered && !item.zoomHidden && item.mapped))
    .filter((item): item is MapCandidate => item !== undefined);
  const choosing = choices.length > 0;
  useEffect(() => {
    if (choosing) chooser.current?.querySelector('button')?.focus();
  }, [overlap, choosing]);
  useEffect(() => { if (expanded && !choosing) input.current?.focus(); }, [expanded, choosing]);
  function close() {
    if (choosing) { onClose(); dismiss(); }
    else { onClose(); trigger.current?.focus(); }
  }
  const identity = (item: MapCandidate) => <span className="company-search-identity">
    <bdi>{item.label}</bdi><small>{t(item.kind === 'pipeline' ? 'gisPipeline' : 'sharedMapFacility')} · <bdi>{item.code}</bdi> · <bdi>{item.id}</bdi></small>
  </span>;
  return <div className="company-map-search" onKeyDown={event => {
    if (event.key === 'Escape' && (choosing || expanded)) { event.stopPropagation(); close(); }
  }}>
    <button type="button" ref={trigger} data-map-tool="search" aria-label={t('mapAssetSearch')} aria-describedby={focusDescription} aria-expanded={expanded || choosing}
      aria-controls={id} data-feedback={feedbackId || focusError ? "true" : undefined} onClick={onToggle}>
      <Search fontSize="small" aria-hidden="true" />
    </button>
    {canClear && !expanded && !choosing && <button type="button" className="company-map-clear-focus" aria-label={t('mapAssetClearFilter')}
      title={t('mapAssetClearFilter')} aria-describedby={focusMessage ? focusId : undefined} onClick={() => { onClear(); trigger.current?.focus(); }}>
      <FilterAltOff fontSize="small" aria-hidden="true" />
    </button>}
    {focusMessage && !expanded && !choosing && <p className="sr-only" role={focusError ? 'alert' : 'status'} id={focusId}>{focusMessage}</p>}
    <div id={id} hidden={!expanded && !choosing} className="company-search-panel" role="region"
      aria-label={t(choosing ? 'mapAssetChooser' : 'mapAssetSearch')}>
      {feedback && <p className="company-control-feedback">{feedback}</p>}
      {(expanded || choosing) && focusMessage && <p className="company-control-feedback" role={focusError ? 'alert' : 'status'} id={focusId}>{focusMessage}</p>}
      {canClear && (expanded || choosing) && <button type="button" onClick={() => { onClear(); (choosing ? trigger : input).current?.focus(); }}>{t('mapAssetClearFilter')}</button>}
      {choosing ? <div ref={chooser}>
        <strong>{t('mapAssetChooser')}</strong>
        <button type="button" onClick={close}>{t('mapAssetClose')}</button>
        <ul>{choices.map(item => <li key={item.key}><button type="button" onClick={() => { dismiss(); onOpen(item.key); }}>
          {identity(item)}
        </button></li>)}</ul>
      </div> : <>
        <label>{t('mapAssetQuery')}<input ref={input} type="search" value={query}
          onChange={event => setQuery(event.target.value)} /></label>
        {needle && matches.length === 0 && <p>{t('mapAssetNoMatches')}</p>}
        {matches.length > 50 && <p>{t('mapAssetRefine')}</p>}
        <ul>{matches.slice(0, 50).map(item => <li key={item.key} data-candidate-key={item.key}>
          {identity(item)}
          {item.filtered && <small>{t(focusKey ? 'mapAssetOutsideFocus' : 'mapAssetFiltered')}</small>}
          {!item.filtered && item.zoomHidden && item.mapped && <small>{t('mapAssetZoomHidden')}</small>}
          {!item.mapped && <small>{t(item.unlocated ? 'mapAssetUnlocated' : 'mapAssetNoGeometry')}</small>}
          <div className="company-search-actions">
            <button type="button" disabled={!ready || item.filtered || item.zoomHidden || !item.mapped} onClick={() => onCenter(item.key)}>{t('mapAssetCenter')}</button>
            <button type="button" disabled={item.filtered} onClick={() => onOpen(item.key)}>{t('mapAssetOpen')}</button>
            <button type="button" aria-pressed={focusKey === item.key} aria-busy={pendingKey === item.key}
              disabled={pendingKey === item.key} onClick={() => onFilter(item.key)}>{t('mapAssetFilter')}</button>
          </div>
        </li>)}</ul>
      </>}
    </div>
  </div>;
}
