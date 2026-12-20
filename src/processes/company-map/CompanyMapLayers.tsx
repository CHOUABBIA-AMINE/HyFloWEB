import { useId, useRef, useState, useMemo, type KeyboardEvent, type ReactNode } from 'react';
import FilterList from '@mui/icons-material/FilterList';
import InfoOutlined from '@mui/icons-material/InfoOutlined';

import { FacilitySymbol } from '../../features/facility-symbols/FacilitySymbol';
import { facilityGroups, geographicSymbol, facilityProductBorder, facilitySymbol, facilityTypeLabel, pipelineWidth, productColor, productLabel, typeLabel, statusPatterns, statusLabel, type LayerChoice, type GeographicLayers, type IndustrialBand } from '../../modules/topology/map/companyMapLayerRules';
import type { Translate } from '../../shared/i18n/i18n';

export function CompanyMapLayers({ choices, excluded, onToggle, onReset, geographic, onGeographic, open, legendOpen, onTogglePanel, onToggleLegend, onClose, available, feedback, feedbackId, band, focusActive, t }: {
  choices: readonly LayerChoice[];
  excluded: ReadonlySet<string>;
  onToggle: (keys: readonly string[], selected: boolean) => void;
  geographic: GeographicLayers;
  onGeographic: (key: keyof GeographicLayers, selected: boolean) => void;
  onReset: () => void;
  open: boolean;
  legendOpen: boolean;
  available: boolean;
  feedback?: ReactNode;
  feedbackId?: string;
  onTogglePanel: () => void;
  onToggleLegend: () => void;
  onClose: () => void;
  band: IndustrialBand;
  focusActive: boolean;
  t: Translate;
}) {
  const panelId = useId();
  const categories = useMemo(() => {
    const groups = facilityGroups(choices);
    const counts = new Map<string, number>();
    for (const group of groups) {
      const label = group.code === null ? t('mapUncategorized') : group.label;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return groups.map(group => ({
      ...group,
      name: group.code === null ? t('mapUncategorized') :
        counts.get(group.label) === 1 ? group.label : group.label + ' (' + group.code + ')',
    }));
  }, [choices, t]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string | null>>(new Set());
  function toggleCategory(code: string | null) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (!next.delete(code)) next.add(code);
      return next;
    });
  }
  const legendId = useId();
  const legendTrigger = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const groups = [{ namespace: 'product', label: 'mapProducts' }, { namespace: 'facility', label: 'mapFacilityTypes' },
    { namespace: 'pipeline', label: 'mapPipelineTypes' }] as const;
  const active = choices.filter(choice => excluded.has(choice.key)).length;
  function close(event: KeyboardEvent) {
    if (event.key !== 'Escape' || (!open && !legendOpen)) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
    (legendOpen ? legendTrigger : trigger).current?.focus();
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
        {symbol && <span className="company-layer-type-symbol" data-symbol={symbol.kind} aria-hidden="true"><FacilitySymbol reference={choice.facility?.graphicalSymbolRef} fallback={symbol.glyph} /></span>}
        <bdi>{label}</bdi>
      </label>
    );
  }
  function parentControl(label: string, children: LayerChoice[]) {
    const keys = children.map(choice => choice.key);
    const selected = keys.filter(key => !excluded.has(key)).length;
    return <label className="company-layer-choice company-layer-parent">
      <input type="checkbox" checked={keys.length > 0 && selected === keys.length} disabled={!keys.length}
        ref={node => { if (node) node.indeterminate = selected > 0 && selected < keys.length; }}
        onChange={event => onToggle(keys, event.target.checked)} />
      <bdi>{label}</bdi>
    </label>;
  }
  return (
    <div className="company-map-layers" onKeyDown={close}>
      <button ref={trigger} data-map-tool="filters" type="button" className="company-layer-trigger" aria-label={t('mapFilters')}
        aria-expanded={open} aria-controls={panelId} aria-describedby={feedbackId} data-feedback={feedbackId ? "true" : undefined} onClick={onTogglePanel}>
        <FilterList fontSize="small" aria-hidden="true" />
      </button>
      <button ref={legendTrigger} data-map-tool="legend" type="button" className="company-layer-trigger" aria-label={t('mapLegend')}
        aria-expanded={legendOpen} aria-controls={legendId} onClick={onToggleLegend}>
        <InfoOutlined fontSize="small" aria-hidden="true" />
      </button>
      <div id={panelId} className="company-layer-panel" role="region" aria-label={t('mapFilters')} hidden={!open}>
        {feedback}
        <fieldset className="company-filter-fields" disabled={!available}>
          <legend className="sr-only">{t('mapFilters')}</legend>
        {groups.map(group => {
          const entries = choices.filter(choice => choice.namespace === group.namespace);
          return <fieldset key={group.namespace}>
            <legend>{t(group.label)}</legend>
            {parentControl(t('mapSelectAll'), entries)}
            {group.namespace !== 'facility' ? entries.map(choiceControl) : categories.length > 0 && <>
              <div className="company-category-actions">
                <button type="button" onClick={() => setCollapsed(new Set())}>{t('mapExpandAll')}</button>
                <button type="button" onClick={() => setCollapsed(new Set(categories.map(item => item.code)))}>
                  {t('mapCollapseAll')}
                </button>
              </div>
              {categories.map(({ code, name, children }, index) => {
                const id = panelId + '-category-' + index;
                const expanded = !collapsed.has(code);
                const stations = children.filter(item => item.facility?.station);
                return <div className="company-category" key={JSON.stringify(code)}>
                  <div className="company-category-heading">
                    <button type="button" aria-expanded={expanded} aria-controls={id}
                      aria-label={t('mapToggleCategory') + ': ' + name} onClick={() => toggleCategory(code)}>
                      <span aria-hidden="true">{expanded ? '−' : '+'}</span>
                    </button>
                    {parentControl(name, children)}
                  </div>
                  <div id={id} role="group" aria-label={name} hidden={!expanded} className="company-category-children">
                    {code === 'TRANSPORT' && <>
                      {parentControl(t('mapStationsGroup'), stations)}
                      <div className="company-station-types">{stations.map(choiceControl)}</div>
                    </>}
                    {children.filter(item => !item.facility?.station).map(choiceControl)}
                  </div>
                </div>;
              })}
            </>}
          </fieldset>;
        })}
        <fieldset>
          <legend>{t('mapGeographicLayers')}</legend>
          <label className="company-layer-choice"><input type="checkbox" checked={geographic.cities}
            onChange={event => onGeographic('cities', event.target.checked)} />{t('mapCities')}</label>
          <label className="company-layer-choice"><input type="checkbox" checked={geographic.zones}
            onChange={event => onGeographic('zones', event.target.checked)} />{t('mapInterestZones')}</label>
        </fieldset>
        <p>{t('mapGeographicCoverage')}</p>
        {active > 0 && <p>{t('mapActiveFilters')}: {active}</p>}
        <button type="button" onClick={onReset}>{t('mapResetFilters')}</button>
        </fieldset>
      </div>
      <div id={legendId} className="company-layer-panel" role="region" aria-label={t('mapLegend')} hidden={!legendOpen}>
        <fieldset>
          <legend>{t('mapProducts')}</legend>
          {choices.filter(choice => choice.namespace === 'product').map(choice => <div className="company-layer-choice" key={choice.key}>
            <span className="company-layer-swatch" aria-hidden="true" style={{ backgroundColor: productColor(choice.code) }} />
            <bdi>{productLabel(choice.code, t)}</bdi>
          </div>)}
        </fieldset>
        <fieldset>
          <legend>{t('mapAssetTypes')}</legend>
          {choices.filter(choice => choice.namespace === 'pipeline').map(choice => <div className="company-layer-choice" key={choice.key}>
            <span className="company-layer-line" aria-hidden="true" style={{ borderTopWidth: pipelineWidth(choice.code) }} />
            <bdi>{t('gisPipeline')}: {typeLabel('pipeline', choice.code, t)}</bdi>
          </div>)}
          {choices.filter(choice => choice.namespace === 'facility' && choice.facility).map(choice => {
            const row = choice.facility!;
            const symbol = facilitySymbol(row.markerKind);
            return <div className="company-layer-choice" key={choice.key}>
              <span className="company-layer-type-symbol company-classified-symbol company-legend-facility" data-symbol={symbol.kind}
                aria-hidden="true" style={{ background: facilityProductBorder([]) }}><span><FacilitySymbol reference={row.graphicalSymbolRef} fallback={symbol.glyph} /></span></span>
              <bdi>{t('sharedMapFacility')}: {facilityTypeLabel(row)}</bdi>
            </div>;
          })}
          {choices.some(choice => choice.namespace === 'facility') && <p>{t('mapFacilityProductLegend')}</p>}
          <p>{t(focusActive ? 'mapBandFocus' : band === 1 ? 'mapBandOne' : band === 2 ? 'mapBandTwo' : 'mapBandThree')}</p>
        </fieldset>
        <fieldset>
          <legend>{t('mapGeographicLayers')}</legend>
          <p>{t('mapGeographicCoverage')}</p>
          <div className="company-layer-choice"><span className="company-legend-place" data-capital="true" aria-hidden="true">{geographicSymbol(true)}</span>{t('mapCapitals')}</div>
          <div className="company-layer-choice"><span className="company-legend-place" aria-hidden="true">{geographicSymbol(false, 'CITY')}</span>{t('mapCities')}</div>
          <div className="company-layer-choice"><span className="company-legend-place" data-place-kind="INTEREST_ZONE" aria-hidden="true">{geographicSymbol(false, 'INTEREST_ZONE')}</span>{t('mapInterestZones')}</div>
        </fieldset>
        <fieldset>
          <legend>{t('mapStatusLegend')}</legend>
          {statusPatterns.map(pattern => <div className="company-status-key" key={pattern.key} data-status-pattern={pattern.key}>
            <svg width="38" height="12" viewBox="0 0 38 12" aria-hidden="true">
              <line x1="2" y1="6" x2="36" y2="6" stroke="currentColor" strokeWidth={pipelineWidth(null)} strokeLinecap="round"
                strokeDasharray={pattern.dash?.map(value => value * pipelineWidth(null)).join(' ')} />
            </svg>
            <span>{pattern.codes.length ? pattern.codes.map(code => statusLabel(code, t)).join(' / ') : t('mapStatusUnknown')}</span>
          </div>)}
        </fieldset>
      </div>
    </div>
  );
}
