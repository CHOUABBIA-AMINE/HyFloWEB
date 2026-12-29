import { Link } from 'react-router';
import { RegisterLayout } from '../../../components/register/RegisterLayout';
import { referenceLabel } from '../../../shared/presentation/registerPage';
import type { RegisterColumn } from '../../../components/register/RegisterTable';
import type { Filter } from '../../../components/register/RegisterToolbar';
import { equipmentRegisterRow, registerLookup } from './equipmentManagementApi';
type Row = ReturnType<typeof equipmentRegisterRow>;
const filters:Filter[]=[
  {key:'ownerId',label:'facOwner',kind:'id',searchable:true,lookup:registerLookup('owners')},
  {key:'equipmentTypeId',label:'eqType',kind:'id',lookup:registerLookup('equipment-types')},
  {key:'modelId',label:'eqModel',kind:'id',searchable:true,lookup:registerLookup('models'),requires:'equipmentTypeId'},
  {key:'manufacturerId',label:'eqManufacturer',kind:'id',searchable:true,lookup:registerLookup('parties')},
  {key:'statusId',label:'orgStatus',kind:'id',lookup:registerLookup('asset-statuses')},
  {key:'facilityId',label:'asset',kind:'id',searchable:true,lookup:registerLookup('facilities'),placement:true},
  {key:'installationState',label:'registerInstallationState',kind:'installation',placement:true},
  {key:'asOf',label:'registerAsOf',kind:'date'},
];
const columns:RegisterColumn<Row>[]=[
  {key:'code',label:'netCode',value:r=>r.code,sort:'code'}, {key:'name',label:'netName',value:r=>r.name,sort:'name'},
  {key:'serial',label:'eqSerial',value:r=>r.serialNumber,sort:'serialNumber'}, {key:'type',label:'eqType',value:r=>referenceLabel(r.equipmentType)},
  {key:'model',label:'eqModel',value:r=>referenceLabel(r.model)}, {key:'number',label:'eqModelNumber',value:r=>r.modelNumber},
  {key:'manufacturer',label:'eqManufacturer',value:r=>referenceLabel(r.manufacturer)}, {key:'status',label:'orgStatus',value:r=>referenceLabel(r.assetStatus)},
  {key:'owner',label:'facOwner',value:r=>referenceLabel(r.ownerOrganizationUnit)}, {key:'facility',label:'registerInstallationFacility',value:r=>referenceLabel(r.installationFacility)},
  {key:'asOf',label:'registerAsOf',value:r=>r.asOf}, {key:'id',label:'orgId',value:r=>r.id,sort:'id'},
];
export function EquipmentRegisterPage({ details,create }: { details:(id:string)=>string; create:(origin:string)=>string }) {
  return <RegisterLayout config={{ title:'navEquipment',permission:'equipment.read',root:'/equipment',sort:['code','name','serialNumber','id'],filters,columns,decode:equipmentRegisterRow,
    destination:(row,origin)=><Link to={details(row.id)} state={{registerOrigin:origin}}>{row.code}</Link>,
    legacy:"/management/equipment",create:(origin,label)=><Link aria-label={label} title={label} className="primary" to={create(origin)} state={{registerCreate:'equipment',registerOrigin:origin}}>+</Link> }}/>;
}
