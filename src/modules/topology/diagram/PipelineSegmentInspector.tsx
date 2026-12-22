import { engineeringDisplay } from '../../../shared/presentation/engineeringDisplay';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { FacilitySymbol } from '../../../features/facility-symbols/FacilitySymbol';
import type { Language, Message, Translate } from '../../../shared/i18n/i18n';
import { scaledChainage, type WorkspaceRouteGeometry, type WorkspaceSegmentDetail } from '../../../processes/workspace/workspaceApi';

/** Supply one complete decoded read. Selection is local to that read and language. */
export interface PipelineSegmentInspectorProps {
  route: Pick<WorkspaceRouteGeometry, 'segments' | 'segmentDetails'>;
  language: Language;
  t: Translate;
  assetLink: (id: string) => string;
  compact?: boolean;
  engineeringLink?: (id: string, tab: 'segments' | 'coordinates') => ReactNode;
  selectedSegmentId?: string;
  onSelect?: (id: string) => void;
}

export function intervals({ segments, segmentDetails }: PipelineSegmentInspectorProps['route']) {
  const sorted = segmentDetails.map((detail, index) => ({
    detail, segment: segments[index], start: scaledChainage(detail.startChainageKm), end: scaledChainage(detail.endChainageKm),
  })).sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  const first = sorted[0]?.start ?? 0n;
  let frontier = first;
  let overlap = false;
  const gaps = new Map<string, [string, string]>();
  let previousEnd = '';
  const lanes: (bigint | null)[] = [];
  const rows = sorted.map(row => {
    const { detail, start, end } = row;
    if (start > frontier) gaps.set(detail.segmentId, [previousEnd, detail.startChainageKm]);
    if (end > start && start < frontier) overlap = true;
    if (end >= frontier) {
      frontier = end;
      previousEnd = detail.endChainageKm;
    }
    // Point markers get their own track so coincident markers remain selectable.
    const available = end === start ? -1 : lanes.findIndex(limit => limit !== null && limit <= start);
    const lane = available < 0 ? lanes.length : available;
    lanes[lane] = end === start ? null : end;
    return { ...row, lane };
  });
  const span = frontier - first;
  const ratio = (delta: bigint) => span ? Number(delta * 1000000000n / span) / 1000000000 : 0;
  return { rows, lanes: lanes.length, gaps, overlap, first, span, ratio };
}

export function pkRange([start, end]: [string, string], language: Language, t: Translate) {
  return engineeringDisplay(start, language, t) + ' – ' + engineeringDisplay(end, language, t, 'km');
}

export function PipelineSegmentInspector({ route, language, t, assetLink, selectedSegmentId, onSelect, compact, engineeringLink }: PipelineSegmentInspectorProps) {
  const layout = useMemo(() => intervals(route), [route]);
  const { rows, lanes, gaps, overlap, first, span, ratio } = layout;
  const [selection, setSelection] = useState<{ route: typeof route; language: Language; id: string }>();
  const current = onSelect ? selectedSegmentId
    : selection?.route === route && selection.language === language ? selection.id : undefined;
  // An explicit contextual selection must not silently resolve to another segment.
  const active = current === undefined ? rows[0] : rows.find(row => row.detail.segmentId === current);
  const [paging, setPaging] = useState({ route, language, page: 0, size: 10 });
  const { page, size } = paging.route === route && paging.language === language ? paging : { page: 0, size: 10 };
  const selectedIndex = rows.findIndex(row => row.detail.segmentId === current);
  useLayoutEffect(() => {
    if (selectedIndex >= 0) setPaging(previous => ({ route, language,
      page: Math.floor(selectedIndex / (previous.route === route && previous.language === language ? previous.size : 10)),
      size: previous.route === route && previous.language === language ? previous.size : 10 }));
  }, [route, language, selectedIndex]);
  const offset = page * size;
  const pages = Math.ceil(rows.length / size);
  const showPage = (page: number, nextSize = size) => setPaging({ route, language, page, size: nextSize });
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!track.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(track.current);
    return () => observer.disconnect();
  }, [route]);
  const discrete = !width || !span || lanes > 8 || rows.some(({ start, end }) =>
    end > start && ratio(end - start) * width < 36);
  const count = new Intl.NumberFormat(language);
  const select = (id: string, index: number) => ({
    'aria-pressed': id === active?.detail.segmentId,
    onClick: () => {
      showPage(Math.floor(index / size));
      if (onSelect) onSelect(id);
      else setSelection({ route, language, id });
    },
  });
  const endpoint = (ref: WorkspaceSegmentDetail['arrivalFacility']) => ref
    ? <Link to={assetLink(ref.assetId)}><FacilitySymbol reference={ref.graphicalSymbolRef} /><bdi>{ref.label}</bdi></Link> : t('segmentUnknown');
  const d = active?.detail;
  const measure = (value: string | null, unit: string) => engineeringDisplay(value, language, t, unit);
  const facts: [Message, ReactNode][] = d ? [
    ['assetLength', measure(d.lengthKm, 'km')], ['segmentStart', measure(d.startChainageKm, 'km')],
    ['segmentEnd', measure(d.endChainageKm, 'km')], ['segmentOutside', measure(d.outsideDiameterMm, 'mm')],
    ['segmentWall', measure(d.wallThicknessMm, 'mm')], ['segmentRoughness', measure(d.roughnessMm, 'mm')],
    ['assetStatus', d.operationalStatus.label], ['segmentTerrain', d.terrainType === 'PLAIN' ? t('physicalPlain') : d.terrainType],
    ['assetInstalled', d.installationDate], ['assetCommissioned', d.commissioningDate],
    ['segmentDeparture', endpoint(d.departureFacility)], ['segmentArrival', endpoint(d.arrivalFacility)],
  ] : [];
  const inspector = d && active && <section aria-label={t('segmentSelected')} data-segment-id={d.segmentId}>
          <h3 aria-live="polite"><bdi>{active.segment.label}</bdi></h3>
          {engineeringLink && <div className="org-actions">{engineeringLink(d.segmentId, 'segments')}{engineeringLink(d.segmentId, 'coordinates')}</div>}
          {!active.segment.points.length && <p>{t('segmentNoPoints')}</p>}
          <dl className="record-fields">{facts.map(([key, value]) => <div key={key}>
            <dt>{t(key)}</dt><dd><bdi>{value ?? t('assetNotRecorded')}</bdi></dd>
          </div>)}</dl>
        </section>;
  if (compact) return <div className="physical-facts">{inspector ?? <p>{t('segmentEmpty')}</p>}</div>;
  return <section className="panel segment-inspector" aria-label={t('assetComposition')}>
    <h2>{t('assetComposition')}</h2>
    <p>{t('segmentCount')} · {count.format(rows.length)}</p>
    {!rows.length ? <p>{t('segmentEmpty')}</p> : <>
      {!active && <p role="status">{t('segmentUnknown')}</p>}
      <p><bdi dir="ltr">{t('segmentAxis')}</bdi>{discrete && <> · {t('segmentDiscrete')}</>}
        {overlap && <> · {t('segmentOverlap')}</>}</p>
      <div className="segment-axis" dir="ltr" ref={track} role="group" aria-label={t('segmentSelect')}>
        <div className={discrete ? 'segment-tiles' : 'segment-scale'} style={discrete ? undefined : { height: lanes * 44 }}>
          {rows.map(({ detail, segment, lane, start, end }, index) =>
            <button key={detail.segmentId} type="button" {...select(detail.segmentId, index)}
              aria-label={t('segmentSelect') + ' ' + (index + 1) + ' · ' + segment.label}
              title={segment.label}
              className={start === end ? 'segment-point' : undefined}
              style={discrete ? undefined : { left: ratio(start - first) * 100 + '%', top: lane * 44,
                width: start === end ? 36 : ratio(end - start) * 100 + '%' }}>{index + 1}</button>)}
        </div>
      </div>
      {rows.length > 5 && <nav className="segment-pages" aria-label={t('mapSegments')}>
        <label>{t('segmentPageSize')} <select value={size} onChange={event => showPage(0, Number(event.target.value))}>
          {[5, 10, 20].map(n => <option key={n} value={n}>{count.format(n)}</option>)}
        </select></label>
        <button type="button" className="secondary" disabled={!page} onClick={() => showPage(page - 1)}>{t('segmentPrevious')}</button>
        <span aria-live="polite">{t('segmentPage')} <bdi>{count.format(page + 1)} / {count.format(pages)}</bdi></span>
        <button type="button" className="secondary" disabled={page + 1 >= pages} onClick={() => showPage(page + 1)}>{t('segmentNext')}</button>
      </nav>}
      <div className="segment-body">
        <ul aria-label={t('mapSegments')}>
          {rows.slice(offset, offset + size).map(({ detail, segment }, index) => <li key={detail.segmentId}>
            {gaps.has(detail.segmentId) && <p>{t('segmentGap')} · <bdi dir="ltr">{pkRange(gaps.get(detail.segmentId)!, language, t)}</bdi></p>}
            <button type="button" {...select(detail.segmentId, offset + index)}>
              <strong>{count.format(offset + index + 1)} · <bdi>{segment.label}</bdi></strong>
              <span className="segment-pk"><span>{t('segmentPkPair')}</span> <bdi dir="ltr">{pkRange([detail.startChainageKm, detail.endChainageKm], language, t)}</bdi></span>
              <span className="segment-localities"><span>{t('segmentLocalityPair')}</span> <bdi>{detail.departureFacility?.localityLabel ?? t('assetNotRecorded')}</bdi> – <bdi>{detail.arrivalFacility?.localityLabel ?? t('assetNotRecorded')}</bdi></span>
              <span>{segment.points.some(point => point.latitudeDeg !== segment.points[0].latitudeDeg ||
                (point.longitudeDeg - segment.points[0].longitudeDeg) % 360 !== 0) ? t('mapDrawn') : t('mapGap')}</span>
            </button>
          </li>)}
        </ul>
        {inspector}
      </div>
    </>}
  </section>;
}
