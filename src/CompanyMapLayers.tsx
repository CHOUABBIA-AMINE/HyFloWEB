import { useId, useRef, type KeyboardEvent } from 'react';

import { facilitySymbol, facilityGroups, facilityTypeLabel, pipelineWidth, productColor, productLabel, typeLabel, statusPatterns, statusLabel, type LayerChoice, type GeographicLayers } from './companyMapLayerRules';
import type { Translate } from './i18n';

export function CompanyMapLayers({ choices, excluded, onToggle, onReset, geographic, onGeographic, open, onTogglePanel, onClose, t }: {
  choices: readonly LayerChoice[];
  excluded: ReadonlySet<string>;
  onToggle: (keys: readonly string[], selected: boolean) => void;
  geographic: GeographicLayers;
  onGeographic: (key: keyof GeographicLayers, selected: boolean) => void;
  onReset: () => void;
  open: boolean;
  onTogglePanel: () => void;
  onClose: () => void;
  t: Translate;
}) {
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const active = choices.filter(choice => excluded.has(choice.key)).length;
  function close(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
    trigger.current?.focus();
  }
  function choiceControl(choice: LayerChoice) {
    const { namespace, code } = choice;
    const label = namespace === 'product' ? productLabel(code, t) :
      t(namespace === 'pipeline' ? 'gisPipeline' : 'sharedMapFacility') + ': ' +
      (choice.facility ? facilityTypeLabel(choice.facility) : typeLabel(namespace, code, t));
    const symbol = namespace === 'facility' ? facilitySymbol(choice.facility?.markerKind ?? null) : null;
    return (
      <label className="company-layer-choice" key={choice.key}>
        <input type="checkbox" checked={!excluded.has(choice.key)}
          onChange={event => onToggle([choice.key], event.target.checked)} />
        {namespace === 'product' && <span className="company-layer-swatch" aria-hidden="true"
          style={{ backgroundColor: productColor(code) }} />}
        {namespace === 'pipeline' && <span className="company-layer-line" aria-hidden="true"
          style={{ borderTopWidth: pipelineWidth(code) }} />}
        {symbol && <span className="company-layer-type-symbol" data-symbol={symbol.kind} aria-hidden="true">{symbol.glyph}</span>}
        <bdi>{label}</bdi>
      </label>
    );
  }
  function parentControl(label: string, children: LayerChoice[]) {
    const keys = children.map(choice => choice.key);
    const selected = keys.filter(key => !excluded.has(key)).length;
    return <label className="company-layer-choice company-layer-parent">
      <input type="checkbox" checked={selected === keys.length}
        ref={node => { if (node) node.indeterminate = selected > 0 && selected < keys.length; }}
        onChange={event => onToggle(keys, event.target.checked)} />
      <bdi>{label}</bdi>
    </label>;
  }
  return (
    <div className="company-map-layers" onKeyDown={close}>
      <button ref={trigger} type="button" className="company-layer-trigger" aria-label={t('gisLayers')}
        aria-expanded={open} aria-controls={panelId} onClick={onTogglePanel}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m12 3 10 5-10 5L2 8l10-5Z M2 12l10 5 10-5 M2 16l10 5 10-5" />
        </svg>
      </button>
      <div id={panelId} className="company-layer-panel" role="region" aria-label={t('gisLayers')} hidden={!open}>
        <fieldset>
          <legend>{t('mapProducts')}</legend>
          {choices.filter(choice => choice.namespace === 'product').map(choiceControl)}
        </fieldset>
        <fieldset>
          <legend>{t('mapAssetTypes')}</legend>
          {choices.filter(choice => choice.namespace === 'pipeline').map(choiceControl)}
          {facilityGroups(choices).map(group => <div className="company-layer-group" key={JSON.stringify(group.code)}>
            {parentControl(group.label ?? t('mapUnclassified'), [...group.types, ...group.stations])}
            <div className="company-layer-descendants">
              {group.stations.length > 0 && <div className="company-layer-group">
                {parentControl(t('mapStationsGroup'), group.stations)}
                <div className="company-layer-descendants">{group.stations.map(choiceControl)}</div>
              </div>}
              {group.types.map(choiceControl)}
            </div>
          </div>)}
        </fieldset>
        <fieldset>
          <legend>{t('mapGeographicLayers')}</legend>
          <label className="company-layer-choice"><input type="checkbox" checked={geographic.cities}
            onChange={event => onGeographic('cities', event.target.checked)} />{t('mapCities')}</label>
          <label className="company-layer-choice"><input type="checkbox" checked={geographic.zones}
            onChange={event => onGeographic('zones', event.target.checked)} />{t('mapInterestZones')}</label>
        </fieldset>
        {active > 0 && <p>{t('mapActiveFilters')}: {active}</p>}
        <button type="button" onClick={onReset}>{t('mapResetFilters')}</button>
        <fieldset>
          <legend>{t('mapStatusLegend')}</legend>
          {statusPatterns.map(pattern => <div className="company-status-key" key={pattern.key} data-status-pattern={pattern.key}>
            <svg width="38" height="12" viewBox="0 0 38 12" aria-hidden="true">
              <line x1="2" y1="6" x2="36" y2="6" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                strokeDasharray={pattern.dash?.map(value => value * 2).join(' ')} />
            </svg>
            <span>{pattern.codes.length ? pattern.codes.map(code => statusLabel(code, t)).join(' / ') : t('mapStatusUnknown')}</span>
          </div>)}
        </fieldset>
      </div>
    </div>
  );
}
