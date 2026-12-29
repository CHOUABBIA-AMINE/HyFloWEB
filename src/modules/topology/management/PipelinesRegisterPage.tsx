import { Link } from 'react-router';
import { RegisterLayout } from '../../../components/register/RegisterLayout';
import { referenceLabel } from '../../../shared/presentation/registerPage';
import type { RegisterColumn } from '../../../components/register/RegisterTable';
import type { Filter } from '../../../components/register/RegisterToolbar';
import { pipelineRegisterRow, registerLookup } from './topologyManagementApi';
type Row = ReturnType<typeof pipelineRegisterRow>;
const filters: Filter[] = [
  {key:'ownerId',label:'netOwnerOrganizationUnitId',kind:'id',searchable:true,lookup:registerLookup('owners',true)},
  {key:'systemId',label:'systemScope',kind:'id',pageMode:true,searchable:true,lookup:(company,cursor,_values,search)=>'/topology/systems?'+new URLSearchParams({companyId:company,page:cursor,size:'25',sort:'code,asc',...(search.trim()?{search:search.trim()}:{})})},
  {key:'productId',label:'product',kind:'id',lookup:registerLookup('products')},
  {key:'pipelineTypeId',label:'netPipelineTypeId',kind:'id',lookup:registerLookup('pipeline-types')},
  {key:'statusId',label:'netOperationalStatusId',kind:'id',lookup:registerLookup('operational-statuses')},
];
const columns: RegisterColumn<Row>[] = [
  {key:'code',label:'netCode',value:r=>r.code,sort:'code'}, {key:'name',label:'netName',value:r=>r.name,sort:'name'},
  {key:'system',label:'systemScope',value:r=>referenceLabel(r.pipelineSystem)}, {key:'product',label:'product',value:r=>referenceLabel(r.product)},
  {key:'type',label:'netPipelineTypeId',value:r=>referenceLabel(r.pipelineType)}, {key:'lengthKm',label:'assetLength',value:r=>r.lengthKm,sort:'lengthKm'},
  {key:'diameter',label:'assetDiameter',value:r=>r.nominalDiameter}, {key:'status',label:'netOperationalStatusId',value:r=>referenceLabel(r.operationalStatus)},
  {key:'owner',label:'netOwnerOrganizationUnitId',value:r=>referenceLabel(r.ownerOrganizationUnit)}, {key:'id',label:'orgId',value:r=>r.id,sort:'id'},
];
export function PipelinesRegisterPage({ details, create }: { details:(id:string)=>string;create:(origin:string)=>string }) {
  return <RegisterLayout config={{title:'navPipelines',permission:'topology.read',root:'/topology/pipelines',sort:['code','name','lengthKm','id'],filters,columns,decode:pipelineRegisterRow,
    destination:(row,origin)=><Link to={details(row.id)} state={{registerOrigin:origin}}>{row.code}</Link>,
    legacy:"/management/network",create:(origin,label)=><Link aria-label={label} title={label} className="primary" to={create(origin)} state={{registerCreate:'pipelines',registerOrigin:origin}}>+</Link> }}/>;
}
