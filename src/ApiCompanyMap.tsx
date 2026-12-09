import { useMemo } from 'react';
import { useOutletContext } from 'react-router';

import type { AccountProfile } from './identityApi';
import { NetworkGisMap, type RouteLines } from './NetworkGisMap';
import type { WorkspaceContext } from './Shell';
import { useCompanyMap } from './useCompanyMap';

export const companyMapPath = '/network/map';

export function ApiCompanyMap({ profile }: { profile: AccountProfile }) {
  const { readWorkspace, t } = useOutletContext<WorkspaceContext>();
  const { data, retry } = useCompanyMap(readWorkspace, profile);
  const route = useMemo<RouteLines>(() => ({ type: 'FeatureCollection', features: data?.features ?? [] }), [data]);
  const hasFeatures = !!(data && (data.features.length || data.facilities.length));
  const status = !data ? t('sharedMapLoading')
    : data.unavailable ? t('sharedMapUnavailable')
    : [
      data.partial ? t('sharedMapPartial') : '',
      data.limited ? t('sharedMapLimited') : '',
      data.missing ? t('sharedMapMissing') : '',
      !hasFeatures && !data.missing && !data.partial && !data.limited ? t('sharedMapEmpty') : '',
      route.features.some(feature => feature.properties.approximate) ? t('gisApproximateVisible') : '',
    ].filter(Boolean).join(' ');
  return (
    <section className="company-map-landing" aria-label={t('sharedMapTitle')}>
      <h1 className="sr-only">{t('sharedMapTitle')}</h1>
      <NetworkGisMap route={route} facilities={data?.facilities} landing t={t}>
        {status && <div className="company-map-status" role="status">
          {status}
          {(data?.unavailable || data?.partial) && <button type="button" onClick={retry}>{t('gisRetry')}</button>}
        </div>}
      </NetworkGisMap>
    </section>
  );
}
