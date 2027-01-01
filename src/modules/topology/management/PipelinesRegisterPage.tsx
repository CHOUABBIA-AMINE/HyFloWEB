import { Link } from 'react-router';
import { RegisterLayout } from '../../../components/register/RegisterLayout';
import { referenceLabel } from '../../../shared/presentation/registerPage';
import type { RegisterColumn } from '../../../components/register/RegisterTable';
import type { Filter } from '../../../components/register/RegisterToolbar';
import { pipelineRegisterRow, registerLookup } from './topologyManagementApi';
type Row = ReturnType<typeof pipelineRegisterRow>;
const filters: Filter[] = [
  {key:'ownerId',selectionOnly:true,label:'netOwnerOrganizationUnitId',kind:'id',searchable:true,lookup:registerLookup('owners',true)},
  {key:'systemId',label:'systemScope',kind:'id',pageMode:true,searchable:true,lookup:(company,cursor,_values,search)=>'/topology/systems?'+new URLSearchParams({companyId:company,page:cursor,size:'25',sort:'code,asc',...(search.trim()?{search:search.trim()}:{})})},
  {key:'productId',label:'product',kind:'id',lookup:registerLookup('products')},

  {key:'statusId',label:'netOperationalStatusId',kind:'id',lookup:registerLookup('operational-statuses')},
];
const columns: RegisterColumn<Row>[] = [
  {key:'code',label:'netCode',value:r=>r.code,sort:'code'}, {key:'name',label:'netName',value:r=>r.name},
  {key:'system',label:'systemScope',value:r=>referenceLabel(r.pipelineSystem),sort:'pipelineSystem'}, {key:'product',label:'product',value:r=>referenceLabel(r.product),sort:'product'},
  {key:'lengthKm',label:'assetLength',value:r=>r.lengthKm},
  {key:'diameter',label:'assetDiameter',value:r=>r.nominalDiameter}, {key:'status',label:'netOperationalStatusId',value:r=>referenceLabel(r.operationalStatus),sort:'status'},
  ];
export function PipelinesRegisterPage({ details, create }: { details:(id:string)=>string;create:(origin:string)=>string }) {
  return <RegisterLayout config={{title:'navPipelines',permission:'topology.read',root:'/topology/pipelines',sort:['code', 'pipelineSystem', 'product', 'status'],filters,columns,decode:pipelineRegisterRow,
    destination:(row,origin)=><Link to={details(row.id)} state={{registerOrigin:origin}}>{row.code}</Link>,
    create:(origin,label)=><Link aria-label={label} title={label} className="primary" to={create(origin)} state={{registerCreate:'pipelines',registerOrigin:origin}}>+</Link> }}/>;
}
