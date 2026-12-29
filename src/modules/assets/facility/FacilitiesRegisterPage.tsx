import { Link } from 'react-router';
import { RegisterLayout } from '../../../components/register/RegisterLayout';
import { referenceLabel } from '../../../shared/presentation/registerPage';
import type { RegisterColumn } from '../../../components/register/RegisterTable';
import type { Filter } from '../../../components/register/RegisterToolbar';
import { facilityRegisterRow, registerLookup } from './facilityManagementApi';
type Row = ReturnType<typeof facilityRegisterRow>;
const filters: Filter[] = [
  {key:'ownerId',label:'facOwner',kind:'id',searchable:true,lookup:registerLookup('owners',true)},
  {key:'managerId',label:'facManager',kind:'id',searchable:true,lookup:registerLookup('owners',true)},
  {key:'facilityTypeId',label:'kind',kind:'id',lookup:registerLookup('facility-types')},
  {key:'statusId',label:'orgStatus',kind:'id',lookup:registerLookup('asset-statuses')},
  {key:'localityId',label:'facLocalityIdentifier',kind:'id',lookup:registerLookup('localities')},
];
const columns:RegisterColumn<Row>[]=[
  {key:'code',label:'netCode',value:r=>r.code,sort:'code'}, {key:'name',label:'netName',value:r=>r.name,sort:'name'},
  {key:'type',label:'kind',value:r=>referenceLabel(r.facilityType)}, {key:'status',label:'orgStatus',value:r=>referenceLabel(r.assetStatus)},
  {key:'owner',label:'facOwner',value:r=>referenceLabel(r.ownerOrganizationUnit)}, {key:'manager',label:'facManager',value:r=>referenceLabel(r.managerOrganizationUnit)},
  {key:'locality',label:'registerLocality',value:r=>r.locality}, {key:'id',label:'orgId',value:r=>r.id,sort:'id'},
];
export function FacilitiesRegisterPage({ details, create }: { details:(id:string)=>string;create:(origin:string)=>string }) {
  return <RegisterLayout config={{ title:'navFacilities',permission:'facility.read',root:'/facilities',sort:['code','name','id'],filters,columns,decode:facilityRegisterRow,
    destination:(row,origin)=><Link to={details(row.id)} state={{registerOrigin:origin}}>{row.code}</Link>,
    legacy:"/management/facilities",create:(origin,label)=><Link aria-label={label} title={label} className="primary" to={create(origin)} state={{registerCreate:'facilities',registerOrigin:origin}}>+</Link> }}/>;
}
