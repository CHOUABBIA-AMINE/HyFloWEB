import { useLocation, useNavigate, useParams, useOutletContext } from 'react-router';
import { EquipmentManagement } from '../../modules/assets/equipment/EquipmentManagement';
import { registerId } from '../../shared/presentation/registerPage';
import type { WorkspaceContext } from '../../shell/Shell';
import { assetWorkspaceRoute, registerReturn } from './assetWorkspaceRoutes';
export function EquipmentWorkspace() {
  const { id } = useParams(), location = useLocation(), navigate = useNavigate();
  const { t } = useOutletContext<WorkspaceContext>();
  let equipmentId: string;
  try { equipmentId = registerId(id); } catch { return <p role="alert">{t('workspaceReadDenied')}</p>; }
  let facilityOrigin:string|undefined;
  try { facilityOrigin=assetWorkspaceRoute('facilities',registerId(location.state?.facilityOrigin))+'/composition'; } catch { /* untrusted navigation state */ }
  const registerOrigin = registerReturn(location.state, 'equipment');
  const origin = registerOrigin ?? facilityOrigin ?? '/network/equipment';
  // Forward only a presentation hint to the fixed facility route; the facility
  // workspace rechecks register origin and admitted system membership.
  const returnState = !registerOrigin && facilityOrigin ? location.state?.facilityReturnState : undefined;
  return <EquipmentManagement key={equipmentId} directId={equipmentId} onBack={() => { void navigate(origin, {state:returnState}); }} />;
}
