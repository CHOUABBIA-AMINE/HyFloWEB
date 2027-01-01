import { Link } from 'react-router';
import { RegisterLayout } from '../../../components/register/RegisterLayout';
import { referenceLabel } from '../../../shared/presentation/registerPage';
import { systemRegisterRow, registerLookup } from './topologyManagementApi';
import type { RegisterColumn } from '../../../components/register/RegisterTable';
import type { Filter } from '../../../components/register/RegisterToolbar';
type Row = ReturnType<typeof systemRegisterRow>;
const filters: Filter[] = [
  { key:'ownerId',selectionOnly:true,label:'netOwnerOrganizationUnitId',kind:'id',searchable:true,lookup:registerLookup('owners',true) },
  { key:'productId',label:'product',kind:'id',lookup:registerLookup('products') },

  { key:'statusId',label:'netOperationalStatusId',kind:'id',lookup:registerLookup('operational-statuses') },
];
const columns: RegisterColumn<Row>[] = [
  {key:'code',label:'netCode',value:r=>r.code,sort:'code'},{key:'name',label:'netName',value:r=>r.name},
  {key:'product',label:'product',value:r=>referenceLabel(r.product),sort:'product'},
  {key:'status',label:'netOperationalStatusId',value:r=>referenceLabel(r.operationalStatus),sort:'status'},
  {key:'owner',label:'netOwnerOrganizationUnitId',value:r=>referenceLabel(r.ownerOrganizationUnit)},
  ];
export function PipelineSystemsRegisterPage({ details, create }: { details: (id:string)=>string; create: (origin:string)=>string }) {
  return <RegisterLayout config={{ title:'navPipelineSystems',permission:'topology.read',root:'/topology/systems',sort:['code', 'product', 'status'],filters,columns,decode:systemRegisterRow,
    destination:(row,origin)=><Link to={details(row.id)} state={{ registerOrigin:origin }}>{row.code}</Link>,
    create:(origin,label)=><Link aria-label={label} title={label} className="primary" to={create(origin)} state={{ registerCreate:'systems',registerOrigin:origin }}>+</Link> }}/>;
}
