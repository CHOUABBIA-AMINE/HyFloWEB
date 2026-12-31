import { Link } from 'react-router';
import { RegisterLayout } from '../../../components/register/RegisterLayout';
import { referenceLabel } from '../../../shared/presentation/registerPage';
import type { RegisterColumn } from '../../../components/register/RegisterTable';
import type { Filter } from '../../../components/register/RegisterToolbar';
import { facilityRegisterRow, registerLookup } from './facilityManagementApi';
type Row = ReturnType<typeof facilityRegisterRow>;
const filters: Filter[] = [

  {key:'facilityTypeId',label:'kind',kind:'id',lookup:registerLookup('facility-types')},
  {key:'statusId',label:'orgStatus',kind:'id',lookup:registerLookup('asset-statuses')},

];
const columns:RegisterColumn<Row>[]=[
  {key:'code',label:'netCode',value:r=>r.code,sort:'code'}, {key:'name',label:'netName',value:r=>r.name},
  {key:'type',label:'kind',value:r=>referenceLabel(r.facilityType),sort:'type'}, {key:'status',label:'orgStatus',value:r=>referenceLabel(r.assetStatus),sort:'status'},
  {key:'locality',label:'registerLocality',value:r=>r.locality}, ];
export function FacilitiesRegisterPage({ details, create }: { details:(id:string)=>string;create:(origin:string)=>string }) {
  return <RegisterLayout config={{ title:'navFacilities',permission:'facility.read',root:'/facilities',sort:['code', 'type', 'status'],filters,columns,decode:facilityRegisterRow,
    destination:(row,origin)=><Link to={details(row.id)} state={{registerOrigin:origin}}>{row.code}</Link>,
    create:(origin,label)=><Link aria-label={label} title={label} className="primary" to={create(origin)} state={{registerCreate:'facilities',registerOrigin:origin}}>+</Link> }}/>;
}
