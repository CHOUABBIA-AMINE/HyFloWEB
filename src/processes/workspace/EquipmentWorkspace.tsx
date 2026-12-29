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
  const origin = registerReturn(location.state, 'equipment') ?? facilityOrigin ?? '/network/equipment';
  return <EquipmentManagement key={equipmentId} directId={equipmentId} onBack={() => { void navigate(origin); }} />;
}
