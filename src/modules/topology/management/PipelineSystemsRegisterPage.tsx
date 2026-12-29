import { Link } from 'react-router';
import { RegisterLayout } from '../../../components/register/RegisterLayout';
import { referenceLabel } from '../../../shared/presentation/registerPage';
import { systemRegisterRow, registerLookup } from './topologyManagementApi';
import type { RegisterColumn } from '../../../components/register/RegisterTable';
import type { Filter } from '../../../components/register/RegisterToolbar';
type Row = ReturnType<typeof systemRegisterRow>;
const filters: Filter[] = [
  { key:'ownerId',label:'netOwnerOrganizationUnitId',kind:'id',searchable:true,lookup:registerLookup('owners',true) },
  { key:'productId',label:'product',kind:'id',lookup:registerLookup('products') },
  { key:'systemTypeId',label:'registerSystemType',kind:'id',lookup:registerLookup('system-types') },
  { key:'statusId',label:'netOperationalStatusId',kind:'id',lookup:registerLookup('operational-statuses') },
];
const columns: RegisterColumn<Row>[] = [
  {key:'code',label:'netCode',value:r=>r.code,sort:'code'},{key:'name',label:'netName',value:r=>r.name},
  {key:'product',label:'product',value:r=>referenceLabel(r.product)},
  {key:'type',label:'registerSystemType',value:r=>referenceLabel(r.systemType)},
  {key:'status',label:'netOperationalStatusId',value:r=>referenceLabel(r.operationalStatus)},
  {key:'owner',label:'netOwnerOrganizationUnitId',value:r=>referenceLabel(r.ownerOrganizationUnit)},
  {key:'id',label:'orgId',value:r=>r.id,sort:'id'},
];
export function PipelineSystemsRegisterPage({ details, create }: { details: (id:string)=>string; create: (origin:string)=>string }) {
  return <RegisterLayout config={{ title:'navPipelineSystems',permission:'topology.read',root:'/topology/systems',sort:['code','id'],filters,columns,decode:systemRegisterRow,
    destination:(row,origin)=><Link to={details(row.id)} state={{ registerOrigin:origin }}>{row.code}</Link>,
    legacy:"/management/network",create:(origin,label)=><Link aria-label={label} title={label} className="primary" to={create(origin)} state={{ registerCreate:'systems',registerOrigin:origin }}>+</Link> }}/>;
}
